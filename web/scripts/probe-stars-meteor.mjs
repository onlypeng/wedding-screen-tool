/**
 * 诊断：星空背景下「流星到底画没画」。
 *
 * 思路：这层 canvas 里只有流星用 `stroke()` 画尾迹（星点走 fill/drawImage），
 * 所以给 `CanvasRenderingContext2D.prototype.stroke` 打一次计数钩子，
 * 数 9 秒内被调用了多少帧 —— 0 就说明流星没在生成/没在画。
 *
 * 用法：node web/scripts/probe-stars-meteor.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9510);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LAN_IP = (() => {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) if (item.family === 'IPv4' && !item.internal) return item.address;
  }
  return '127.0.0.1';
})();
const WEB = process.env.SCREEN_WEB || `http://${LAN_IP}:3000`;

const profile = mkdtempSync(path.join(tmpdir(), 'edge-starprobe-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const kill = () => spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });

const HOOK = `(() => {
  window.__ms = 0;
  window.__frames = 0;
  const P = CanvasRenderingContext2D.prototype;
  const orig = P.stroke;
  P.stroke = function (...a) {
    try { if (this.canvas && this.canvas.classList.contains('stars-canvas')) window.__ms += 1; } catch (e) { /* noop */ }
    return orig.apply(this, a);
  };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) => raf((t) => { window.__frames += 1; return cb(t); });
  return 'hooked';
})()`;

let ws;
try {
  let url = null;
  for (let i = 0; i < 80 && !url; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      url = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl ?? null;
    } catch { /* wait */ }
    if (!url) await sleep(250);
  }
  ws = new WebSocket(url);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.error ? p.j(new Error(JSON.stringify(m.error))) : p.r(m.result);
  };
  const send = (method, params = {}) => new Promise((r, j) => {
    id += 1; pending.set(id, { r, j });
    ws.send(JSON.stringify({ id, method, params }));
  });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${WEB}/screen` });
  await sleep(7000);

  const h = await send('Runtime.evaluate', { expression: HOOK, returnByValue: true });
  console.log('hook:', h.result?.value);
  await sleep(9000);
  const s = await send('Runtime.evaluate', {
    expression: '({ meteorStrokeCalls: window.__ms, rafFrames: window.__frames })',
    returnByValue: true,
  });
  const v = s.result?.value ?? {};
  console.log(`9 秒内：rAF ${v.rafFrames} 帧 · 流星描边 ${v.meteorStrokeCalls} 次`);
  console.log(v.meteorStrokeCalls > 0 ? 'PASS 流星在画' : 'FAIL 流星没有画出来');
} finally {
  try { ws?.close(); } catch { /* noop */ }
  kill();
}
