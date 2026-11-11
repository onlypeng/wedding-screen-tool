/**
 * 验收：邀请函「每个模板各用各的照片」
 *
 * 目标（2026-11-05 用户：各自模板有各自的照片设置，数量大小等，不用统一）：
 *   S1 切模板时**不丢照片**：A→B→A 回来后，每个槽位的照片与出发时逐张相同
 *      （旧实现按顺序循环重铺，回来必然错位）
 *   S2 槽位数跟着模板走：film 12 槽 / forest 8 槽（同一份 photos 铺不同数量的槽）
 *   S3 「切过去看一眼再切回来」**不算改动**（不会亮「有未保存改动」）
 *   S4 `invite.photoSets` 真的下发到公开配置（DTO → yaml 覆盖 → /config/public）
 *
 * 只读：不点保存、不改任何配置。
 * 用法：node web/scripts/verify-invite-photo-sets.mjs   （需 8899 + 3000）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9341);
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 与 InviteEditor.LAYOUT_SLOTS 对齐（少一个号 = 预览空框，见该文件注释） */
const SLOTS = {
  classic: 17, modern: 10, chinese: 11, ins: 11, forest: 8, night: 8, cream: 11, film: 12, garden: 10,
};

let pass = 0;
let fail = 0;
const rows = [];
const check = (cond, name, detail = '') => {
  if (cond) { pass += 1; rows.push(['PASS', name, detail]); } else { fail += 1; rows.push(['FAIL', name, detail]); }
};

const profile = mkdtempSync(path.join(tmpdir(), 'edge-vps-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
let closed = false;
const shutdown = (code) => { if (!closed) { closed = true; killTree(edge.pid); } process.exit(code); };
const watchdog = setTimeout(() => { console.log('WATCHDOG 超时'); shutdown(3); }, 180000);

async function targetUrl() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const p = list.find((t) => t.type === 'page');
      if (p) return p.webSocketDebuggerUrl;
    } catch { /* noop */ }
    await sleep(200);
  }
  throw new Error('拿不到 CDP 目标');
}
const ws = new WebSocket(await targetUrl());
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
};
const send = (method, params = {}) => new Promise((res, rej) => {
  seq += 1; pending.set(seq, { res, rej });
  ws.send(JSON.stringify({ id: seq, method, params }));
});
const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'evaluate failed');
  return r.result?.value;
};
async function waitFor(expression, tries = 80) {
  for (let i = 0; i < tries; i += 1) {
    const v = await evalJs(expression);
    if (v) return v;
    await sleep(300);
  }
  return null;
}

/** 读当前模板 + 预览 iframe 里 `__draft`（= 每个槽位实际用的照片地址） */
const READ = `(() => {
  const sel = document.querySelector('[data-testid="tpl-select"]');
  const frame = document.querySelector('iframe');
  if (!sel || !frame) return null;
  let draft = [];
  try {
    const u = new URL(frame.getAttribute('src') || '', location.origin);
    const raw = u.searchParams.get('__draft');
    draft = raw ? JSON.parse(raw) : [];
  } catch { draft = []; }
  const dirty = !!document.body.innerText.match(/有未保存改动/);
  return { layout: sel.value, draft, dirty };
})()`;

// ---------- 准备 ----------
const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) { console.log('SKIP 拿不到管理员 token'); shutdown(2); }

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `${WEB}/invitation` });
await sleep(1200);
await evalJs(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); 'ok'`);
await send('Page.navigate', { url: `${WEB}/admin` });
await waitFor(`!!document.querySelector('[data-tab="invite"]')`);
await evalJs(`document.querySelector('[data-tab="invite"]').click(); 'ok'`);
await waitFor(`!!document.querySelector('[data-testid="tpl-select"]')`, 100);
await waitFor(`!!document.querySelector('iframe')`, 100);
await sleep(2500);

const L0 = await evalJs(READ);
check(Boolean(L0), 'S0 邀请函编辑器已就绪', L0 ? `模板 ${L0.layout} / 槽位 ${L0.draft.length}` : '超时');
if (!L0) { clearTimeout(watchdog); shutdown(1); }

/** 切模板：改 select 的值并派发 change（React 受控组件只改 value 不会触发） */
async function switchTo(layout) {
  await evalJs(`(() => {
    const sel = document.querySelector('[data-testid="tpl-select"]');
    sel.value = ${JSON.stringify(layout)};
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return 'ok';
  })()`);
  // 等到预览 iframe 真的换成新模板（不是等固定时长）
  return waitFor(`(() => {
    const sel = document.querySelector('[data-testid="tpl-select"]');
    const frame = document.querySelector('iframe');
    if (!sel || sel.value !== ${JSON.stringify(layout)} || !frame) return false;
    const src = frame.getAttribute('src') || '';
    const want = ${JSON.stringify(layout)} === 'classic' ? '/invitation' : '/invite/' + ${JSON.stringify(layout)} + '/';
    return src.indexOf(want) === 0;
  })()`, 60);
}

// ---------- S2 槽位数跟着模板走 ----------
const OTHER = L0.layout === 'film' ? 'forest' : 'film';
await switchTo(OTHER);
await sleep(1200);
const atOther = await evalJs(READ);
check(Boolean(atOther), `S2a 切到 ${OTHER}`, atOther?.layout);
if (atOther) {
  check(atOther.draft.length === SLOTS[OTHER], `${OTHER} 槽位数 = ${SLOTS[OTHER]}`,
    `${atOther.draft.length}（实际填 ${atOther.draft.length} 个槽）`);
  check(atOther.dirty, 'S2b 换模板后确实有待保存改动');
}

// ---------- S1 切回来必须逐张还原 ----------
await switchTo(L0.layout);
await sleep(1600);
const back = await evalJs(READ);
check(Boolean(back), `S1a 切回 ${L0.layout}`);
if (back) {
  check(back.layout === L0.layout, 'S1b 回到原模板', back.layout);
  const same = JSON.stringify(back.draft) === JSON.stringify(L0.draft);
  check(same, 'S1c 每张照片都回到原位（无错位）',
    same ? `${back.draft.length} 个槽一致` : `去:${L0.draft.slice(0, 3).map((d) => d.n + '=' + d.url).join(' ')} 回:${back.draft.slice(0, 3).map((d) => d.n + '=' + d.url).join(' ')}`);
  // ---------- S3 来回切不算改动 ----------
  check(!back.dirty, 'S3 切过去再切回来不算改动（不该亮「有未保存改动」）');
}

// ---------- S4 photoSets 已下发 ----------
const pub = await (await fetch(`${API}/config/public`)).json();
const sets = pub?.data?.invite?.photoSets;
check(sets !== undefined && sets !== null && typeof sets === 'object', 'S4 /config/public 带 invite.photoSets',
  sets === undefined ? '缺失（DTO 没序列化出来）' : JSON.stringify(sets).slice(0, 60));

clearTimeout(watchdog);
const w = Math.max(...rows.map((r) => r[1].length)) + 2;
for (const [state, name, detail] of rows) console.log(`${state}  ${name.padEnd(w)}${detail}`);
console.log(`\n通过 ${pass} / 失败 ${fail}（共 ${pass + fail}）`);
ws.close();
shutdown(fail ? 1 : 0);
