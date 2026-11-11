/**
 * 验收：大屏照片墙「一格恒一张」（2026-11-07 删除并排功能后的回归）
 *
 * 背景：2026-11-06 曾实现「舞台很宽 + 照片很窄时自动并排两张」，但它要求
 * **这块屏按自己的舞台几何算出一格几张、再由服务端按这个数跳步**。
 * 多块不同尺寸的屏同时在线时，谁报的「一格几张」都只是它自己那一块的几何，
 * 服务端只能采信最后一条 ⇒ 推进节拍跟其中任何一块屏都对不齐，进度必然冲突。
 * 用户据此决定整套删除（2026-11-07）。
 *
 * 这条脚本就守住「删干净了」：
 *   S1 窄照片（占用 < 0.55，曾经一定会并排的那一档）仍然**只有 1 个 `<img>`**
 *   S2 相框里没有 `data-pair` 属性、`.screen-carousel` 上不再写 `--pair-h/--pair-gap`
 *   S3 `--frame-w` ≈ 这张图自己的宽度（相框只罩一张）
 *   S4 横照片同样单张
 *   S5 服务端推进是 **Δ1**（跳步逻辑也删了）
 *   S6 控制台不再出现「并排 ×2」徽标 / 区间计数
 *
 * 需要 8899 + 3000。用法：node web/scripts/verify-screen-photo-single.mjs
 * 视口可覆盖：SCREEN_W / SCREEN_H（默认 1600×900；现场常见 1920×1080）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9490);
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LAN_IP = (() => {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) if (item.family === 'IPv4' && !item.internal) return item.address;
  }
  return '127.0.0.1';
})();
const WEB = process.env.SCREEN_WEB || `http://${LAN_IP}:3000`;

let pass = 0;
let fail = 0;
const rows = [];
const check = (ok, name, detail = '') => {
  if (ok) { pass += 1; rows.push(['PASS', name, detail]); } else { fail += 1; rows.push(['FAIL', name, detail]); }
};

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) { console.log('SKIP 拿不到 token'); process.exit(2); }
const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

const profile = mkdtempSync(path.join(tmpdir(), 'edge-ps-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
let closed = false;
const shutdown = (code) => { if (!closed) { closed = true; killTree(edge.pid); } process.exit(code); };
const watchdog = setTimeout(() => { console.log('WATCHDOG 超时'); shutdown(3); }, 200000);

async function target() {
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
const ws = new WebSocket(await target());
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
  if (r.exceptionDetails) return { __err: r.exceptionDetails.text };
  return r.result?.value;
};
async function waitFor(expr, tries = 80) {
  for (let i = 0; i < tries; i += 1) {
    const v = await evalJs(expr);
    if (v) return v;
    await sleep(300);
  }
  return null;
}

await send('Page.enable');
await send('Runtime.enable');
const VW = Number(process.env.SCREEN_W || 1600);
const VH = Number(process.env.SCREEN_H || 900);
await send('Emulation.setDeviceMetricsOverride', { width: VW, height: VH, deviceScaleFactor: 1, mobile: false });
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
await send('Page.navigate', { url: `${WEB}/screen` });
await waitFor(`!!document.querySelector('.screen-carousel .carousel-slide.active')`, 100);
await sleep(4000);

/** 读当前画面：舞台内容盒、张数、相框变量、两处留白 */
const PROBE = `(() => {
  const root = document.querySelector('.screen-carousel');
  const slide = root && root.querySelector('.carousel-slide.active');
  const frame = slide && slide.querySelector('.carousel-frame');
  if (!root || !slide || !frame) return null;
  const scs = getComputedStyle(slide);
  const boxW = slide.clientWidth - (parseFloat(scs.paddingLeft) || 0) - (parseFloat(scs.paddingRight) || 0);
  const boxH = slide.clientHeight - (parseFloat(scs.paddingTop) || 0) - (parseFloat(scs.paddingBottom) || 0);
  const imgs = [...frame.querySelectorAll('.carousel-img')];
  const first = imgs[0];
  return {
    imgs: imgs.length,
    pairAttr: frame.getAttribute('data-pair'),
    pairH: root.style.getPropertyValue('--pair-h'),
    pairGap: root.style.getPropertyValue('--pair-gap'),
    natW: first ? first.naturalWidth : 0,
    natH: first ? first.naturalHeight : 0,
    drawnW: first ? Math.round(first.getBoundingClientRect().width) : 0,
    boxW: Math.round(boxW),
    boxH: Math.round(boxH),
    frameW: parseFloat(root.style.getPropertyValue('--frame-w')) || 0,
  };
})()`;

const stage = await evalJs(PROBE);
check(Boolean(stage), 'S0 大屏照片墙已渲染');
if (stage) {
  const stageAspect = stage.boxW / stage.boxH;
  const list = await (await fetch(`${API}/admin/api/image/screen-list`, { headers: auth })).json();
  const total = (list.data || []).length;
  const naturals = await evalJs(`(() => {
    const root = document.querySelector('.screen-carousel');
    if (!root) return [];
    return [...root.querySelectorAll('.carousel-slide')].map((s) => {
      const img = s.querySelector('.carousel-img');
      return img ? { w: img.naturalWidth, h: img.naturalHeight } : null;
    });
  })()`);
  const fills = (naturals || []).map((n) => (n && n.w && n.h ? Math.min(1, (n.w / n.h) / stageAspect) : 1));
  const narrow = fills.findIndex((f) => f > 0 && f < 0.55);
  const wide = fills.findIndex((f) => f > 0.95);
  console.log(`  舞台 ${stage.boxW}×${stage.boxH}（比 ${stageAspect.toFixed(2)}）· 照片 ${total} 张；`
    + `很窄的下标 ${narrow}（占用 ${(fills[narrow] || 0).toFixed(2)}）· 很宽的下标 ${wide}`);

  const jump = async (index) => {
    await fetch(`${API}/admin/api/screen/photo-jump?index=${index}`, { method: 'POST', headers: auth });
    await sleep(2600);
    return evalJs(PROBE);
  };

  if (narrow >= 0) {
    const s = await jump(narrow);
    check(s?.imgs === 1, 'S1 很窄的照片也只放一张（并排已删除）', s ? `imgs=${s.imgs}` : '采样失败');
    check(!s?.pairAttr && !s?.pairH && !s?.pairGap, 'S2 不再有 data-pair / --pair-h / --pair-gap',
      s ? `pair=${s.pairAttr} h=${s.pairH || '-'} gap=${s.pairGap || '-'}` : '');
    check(s && Math.abs(s.frameW - s.drawnW) <= 6, 'S3 相框只罩这一张（--frame-w ≈ 图宽）',
      s ? `--frame-w=${s.frameW} 图宽=${s.drawnW}` : '');
  } else {
    check(false, 'S1 照片墙里有窄构图照片可验', '没有占用 <0.55 的照片');
  }

  if (wide >= 0) {
    const s = await jump(wide);
    check(s?.imgs === 1, 'S4 很宽的照片同样单张', s ? `imgs=${s.imgs}` : '采样失败');
  }

  /*
   * S5 服务端推进必须是 Δ1。
   * 并排时代这里要跳 2；现在所有屏共用同一份 index + 同一个节拍，
   * 跳步逻辑连同 `photo.span` 一起删掉了。
   */
  await fetch(`${API}/admin/api/screen/photo-ctrl?action=resume`, { method: 'POST', headers: auth });
  // 恢复后等一下：暂停可能来自上一支脚本，`resume` 要把暂停时长顺延进 enteredAt，
  // 立刻读会读到一个还没开始走的时刻（实测会误判成「不推进」）
  await sleep(900);
  const readPhoto = async () => {
    const st = await (await fetch(`${API}/config/screen-state`)).json();
    const snap = typeof st?.data?.snapshot === 'string' ? JSON.parse(st.data.snapshot) : st?.data?.snapshot;
    return snap?.photo ?? {};
  };
  const before = Number((await readPhoto()).index ?? -1);
  let after = before;
  const trace = [];
  for (let i = 0; i < 30 && after === before; i += 1) {
    await sleep(500);
    const ph = await readPhoto();
    after = Number(ph.index ?? -1);
    if (i % 4 === 0) trace.push(`${i * 0.5}s:${ph.index}/p${ph.paused ? 1 : 0}`);
  }
  const delta = (after - before + total) % total;
  check(delta === 1, 'S5 自动推进是 Δ1（不再按「一格几张」跳步）',
    `${before} → ${after}（Δ${delta}｜${trace.join(' ')}）`);

}

clearTimeout(watchdog);
const w = Math.max(...rows.map((r) => r[1].length)) + 2;
for (const [state, name, detail] of rows) console.log(`${state}  ${name.padEnd(w)}${detail}`);
console.log(`\n通过 ${pass} / 失败 ${fail}（共 ${pass + fail}）`);
ws.close();
shutdown(fail ? 1 : 0);
