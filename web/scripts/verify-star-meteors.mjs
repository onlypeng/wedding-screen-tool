/**
 * 验收：星空背景的流星节奏（2026-11-07 用户三条要求）。
 *
 *   1. 不要出现太勤 —— 间隔 4~9s、同屏最多 4 颗；
 *   2. 不要有从右侧飘向左侧的流星 —— 只有 25°~62°（vx 恒为正）；
 *   3. 多条流星出现时，时间与位置要错开 —— 不再同帧两颗，横向间距有下限。
 *
 * 做法：流星画在 canvas 上、没有 DOM 可查，所以组件内置了一份**只在
 * `window.__STAR_DEBUG__` 为真时**才写的出生记录（生产零成本）。
 * 这里在加载前注入该开关，然后采集约 80 秒，对记录做统计。
 *
 * 用法：node web/scripts/verify-star-meteors.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://192.168.10.13:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9800);
const W = Number(process.env.SCREEN_W || 1600);
const H = Number(process.env.SCREEN_H || 900);
/** 采样时长（秒）；默认 80s ⇒ 间隔 4~9s 时约 9~18 颗，足够看频率与间距 */
const SAMPLE_SEC = Number(process.env.SAMPLE_SEC || 80);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  ✓ ${name}${detail ? `  （${detail}）` : ''}`); }
  else { fail += 1; console.log(`  ✗ ${name}${detail ? `  （${detail}）` : ''}`); }
}

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: 'test-admin-pwd' }),
})).json();
const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${login.data.token}` };
const saveCfg = (patch) => fetch(`${API}/admin/api/setting/public`, {
  method: 'POST', headers: auth, body: JSON.stringify({ screen: patch }),
});

const pubBefore = await (await fetch(`${API}/config/public`)).json();
const bgBefore = pubBefore?.data?.screen?.background;

const profile = mkdtempSync(path.join(tmpdir(), 'edge-star-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
let wsUrl = null;
for (let i = 0; i < 80 && !wsUrl; i += 1) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl ?? null;
  } catch { /* 等启动 */ }
  if (!wsUrl) await sleep(250);
}
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  const q = pending.get(m.id);
  if (!q) return;
  pending.delete(m.id);
  m.error ? q.j(new Error(JSON.stringify(m.error))) : q.r(m.result);
};
const send = (method, params = {}) => new Promise((r, j) => {
  seq += 1;
  pending.set(seq, { r, j });
  ws.send(JSON.stringify({ id: seq, method, params }));
});
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) return { __err: r.exceptionDetails.text };
  return r.result?.value;
};

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  // 每次导航都会执行 —— 只导航一次，别在采样中途跳转（会把记录清空）
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.__STAR_DEBUG__ = true; window.__STAR_SPAWNS__ = [];',
  });

  // 背景必须是 stars（其余 9 种不画流星）
  if (bgBefore !== 'stars') {
    await saveCfg({ background: 'stars' });
    await sleep(1200);
  }

  await send('Page.navigate', { url: `${WEB}/screen` });
  await sleep(9000);

  const ready = await ev(`Boolean(document.querySelector('canvas.stars-canvas'))`);
  check('S0 星光背景已渲染（canvas.stars-canvas 存在）', ready === true, String(ready));

  console.log(`  采样 ${SAMPLE_SEC}s …`);
  await sleep(SAMPLE_SEC * 1000);

  const spawns = await ev(`(window.__STAR_SPAWNS__ || []).slice()`);
  check('S1 采集到流星出生记录', Array.isArray(spawns) && spawns.length >= 3,
    `${Array.isArray(spawns) ? spawns.length : 0} 颗 / ${SAMPLE_SEC}s`);

  if (Array.isArray(spawns) && spawns.length) {
    // ---- 方向：只允许右上 → 左下
    const minVx = Math.min(...spawns.map((s) => s.vx));
    const minDeg = Math.min(...spawns.map((s) => s.deg));
    const maxDeg = Math.max(...spawns.map((s) => s.deg));
    check('S2 没有「从右往左」的流星（vx 全为正）', minVx > 0,
      `min vx=${minVx.toFixed(1)}`);
    check('S3 角度落在 25°~62°（左上→右下）', minDeg >= 24.5 && maxDeg <= 62.5,
      `${minDeg.toFixed(1)}° ~ ${maxDeg.toFixed(1)}°`);

    // ---- 频率：按真实跨度算每分钟
    const span = (spawns[spawns.length - 1].t - spawns[0].t) / 1000;
    const perMin = span > 0 ? (spawns.length - 1) / span * 60 : 0;
    check('S4 不要出现太勤（≤ 12 颗/分钟，即平均间隔 ≥ 5s）', perMin <= 12,
      `${spawns.length} 颗 / ${span.toFixed(0)}s ⇒ ${perMin.toFixed(1)} 颗/分钟`);

    // ---- 时间错开：任意两颗出生间隔不得 < 0.3s（不再有同帧连发）
    const times = spawns.map((s) => s.t).sort((a, b) => a - b);
    let minDt = Infinity;
    for (let i = 1; i < times.length; i += 1) minDt = Math.min(minDt, times[i] - times[i - 1]);
    check('S5 不会同一瞬间冒出两颗（最小间隔 ≥ 0.3s）', minDt >= 300,
      `min Δt=${Math.round(minDt)}ms`);

    // ---- 位置错开：出生时间相差 < 1.2s 的两颗，横向要拉开 ≥ 15% 屏宽
    const near = spawns
      .map((a, i) => spawns.slice(i + 1).map((b) => ({ a, b })))
      .flat()
      .filter(({ a, b }) => Math.abs(a.t - b.t) < 1200);
    const tooClose = near.filter(({ a, b }) => Math.abs(a.x - b.x) < W * 0.15);
    check('S6 挨着出现时横向位置错开（≥ 15% 屏宽）', tooClose.length === 0,
      near.length ? `同期 ${near.length} 对，过近 ${tooClose.length} 对` : '本段没有挨着出现的两颗');

    // ---- 同屏并发 ≤ 4（按 [t, t+life] 区间求最大重叠）
    const marks = [];
    for (const s of spawns) {
      marks.push({ t: s.t, d: 1 });
      marks.push({ t: s.t + s.life * 1000, d: -1 });
    }
    marks.sort((a, b) => a.t - b.t || a.d - b.d);
    let cur = 0;
    let peak = 0;
    for (const m of marks) { cur += m.d; peak = Math.max(peak, cur); }
    check('S7 同屏流星不超过 4 颗', peak <= 4, `峰值 ${peak} 颗`);

    const sample = spawns.slice(0, 5)
      .map((s) => `${Math.round(s.t / 1000)}s@${Math.round(s.x)}px/${s.deg.toFixed(0)}°`);
    console.log(`  样例：${sample.join(' · ')}`);
  }
} finally {
  if (bgBefore && bgBefore !== 'stars') await saveCfg({ background: bgBefore }).catch(() => undefined);
  ws.close();
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}
