/**
 * 探针：回归脚本 verify-console-tools 的两处红灯到底是不是真的回归。
 *
 *   ④ 四枚徽标压成 2 行 —— 量徽标实宽合计 vs 行可用宽，看是差多少；
 *   ③ 推送后大屏公告有值 —— 直接走 API 推一次，看后端有没有，再走 UI 走一次。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB = 'http://127.0.0.1:3000';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9272;
const PWD = 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
const auth = { Authorization: `Bearer ${token}` };
const st = async () => (await fetch(`${API}/admin/api/screen/status`, { headers: auth }).then((r) => r.json())).data;
const postJson = (p, body) =>
  fetch(`${API}${p}`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }).then((r) => r.json());

// ---- 纯 API：推公告
await postJson('/admin/api/screen/announce', { text: '探针测试公告' });
await sleep(600);
console.log('API 推公告后 status.announce =', JSON.stringify((await st()).announce));
await postJson('/admin/api/screen/announce', { text: '' });

const profile = mkdtempSync(path.join(tmpdir(), 'edge-reg-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
setTimeout(() => { console.log('!! watchdog'); killTree(edge.pid); process.exit(3); }, 150000).unref();

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page').webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const send = (method, params = {}, sid) => new Promise((resolve, reject) => {
    const mid = ++id; pending.set(mid, { resolve, reject });
    const p = { id: mid, method, params }; if (sid) p.sessionId = sid; ws.send(JSON.stringify(p));
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false }, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  const waitFor = async (expr, t = 30000) => { const end = Date.now() + t; for (;;) { if (await ev(expr)) return true; if (Date.now() > end) return false; await sleep(300); } };

  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await waitFor(`!![...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制')`);
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return 1; })()`);
  await waitFor(`!!document.querySelector('[data-testid="bullet-switch"]')`);

  // ---- ④ 状态带：量宽度
  const band = await ev(`(() => {
    const b = document.querySelector('[data-testid="screen-status-band"]');
    const row = document.querySelector('[data-testid="screen-status-chips"]');
    const chips = [...b.querySelectorAll('[data-status]')];
    const rb = row.getBoundingClientRect();
    return {
      bandW: Math.round(b.getBoundingClientRect().width),
      rowW: Math.round(rb.width),
      gap: row ? getComputedStyle(row).gap : 'n/a',
      chips: chips.map((c) => ({ n: c.dataset.status, w: Math.round(c.getBoundingClientRect().width), t: Math.round(c.getBoundingClientRect().top) })),
      sum: Math.round(chips.reduce((s, c) => s + c.getBoundingClientRect().width, 0)),
      noteLineW: Math.round((document.querySelector('[data-testid="screen-band-note-line"]') || document.body).getBoundingClientRect().width),
      previewCardW: Math.round((b.closest('[data-card]') || document.body).getBoundingClientRect().width),
    };
  })()`);
  console.log('\n④ 状态带实测：', JSON.stringify(band, null, 2));
  const need = band.sum + (band.chips.length - 1) * 2;
  console.log(`   四枚徽标实宽合计 ${band.sum}px + 间距 6px = ${need}px，行可用宽 ${band.rowW}px → ${need <= band.rowW ? '放得下' : `差 ${need - band.rowW}px`}`);

  // ---- ③ UI 推公告
  await ev(`(() => {
    const input = document.querySelector('[data-testid="announce-input"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'UI 推送测试');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return 1;
  })()`);
  await sleep(300);
  await ev(`(() => { const b = document.querySelector('[data-testid="announce-push"]'); if (b) b.click(); return 1; })()`);
  for (let i = 0; i < 6; i += 1) {
    await sleep(600);
    console.log(`   +${(i + 1) * 600}ms 后端 announce =`, JSON.stringify((await st()).announce));
  }
  await postJson('/admin/api/screen/announce', { text: '' });
  console.log('   已清掉公告');
} finally {
  await postJson('/admin/api/screen/announce', { text: '' }).catch(() => {});
  killTree(edge.pid);
}
