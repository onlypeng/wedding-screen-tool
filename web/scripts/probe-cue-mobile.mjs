/**
 * 量「环节编排 · 互动」合并卡在手机 / 桌面两种视口下的真实高度。
 * 用法：node web/scripts/probe-cue-mobile.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9360);
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LAN_IP = (() => {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) if (item.family === 'IPv4' && !item.internal) return item.address;
  }
  return '127.0.0.1';
})();
const WEB = process.env.SCREEN_WEB || `http://${LAN_IP}:3000`;

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) { console.log('SKIP 无 token'); process.exit(2); }

const profile = mkdtempSync(path.join(tmpdir(), 'edge-cue-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
process.on('exit', () => killTree(edge.pid));

async function target() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const p = list.find((t) => t.type === 'page');
      if (p) return p.webSocketDebuggerUrl;
    } catch { /* noop */ }
    await sleep(200);
  }
  throw new Error('no target');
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
const evalJs = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.value;

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: `${WEB}/invitation` });
await sleep(1200);
await evalJs(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); 'ok'`);
await send('Page.navigate', { url: `${WEB}/admin` });
for (let i = 0; i < 60; i += 1) {
  if (await evalJs(`(() => { const b = document.querySelector('[data-tab="screen"]'); if (!b) return false; b.click(); return true; })()`)) break;
  await sleep(500);
}
await sleep(3500);

const MEASURE = `(() => {
  const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height), top: Math.round(b.top) }; };
  const split = document.querySelector('[data-testid="cue-interact-split"]');
  const card = split ? split.closest('.console-split-card') : null;
  const slot = card ? card.closest('[data-slot]') || card.parentElement : null;
  const halves = split ? [...split.querySelectorAll('[data-split-half]')] : [];
  const cue = document.querySelector('[data-card="cue"], [data-testid="cue-deck"]');
  return {
    vw: innerWidth,
    slot: r(slot),
    card: r(card),
    split: r(split),
    splitStyle: split ? { display: getComputedStyle(split).display, rows: getComputedStyle(split).gridTemplateRows, flex: getComputedStyle(split).flex } : null,
    halves: halves.map((h) => ({
      h: r(h)?.h,
      minH: getComputedStyle(h).minHeight,
      overflow: getComputedStyle(h).overflowY,
      firstCardH: r(h.querySelector('.card'))?.h,
      scrollH: h.scrollHeight,
      clientH: h.clientHeight,
    })),
    cueVisible: cue ? r(cue) : null,
    gridCols: (() => {
      const g = document.querySelector('[data-testid="screen-console-grid"]');
      return g ? getComputedStyle(g).gridTemplateColumns : null;
    })(),
  };
})()`;

mkdirSync(path.resolve(process.cwd(), '.logs'), { recursive: true });
for (const [tag, w, h, mobile] of [['mobile', 390, 844, true], ['desktop', 1600, 1000, false]]) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile, screenWidth: w, screenHeight: h });
  await sleep(1500);
  console.log(tag, JSON.stringify(await evalJs(MEASURE), null, 2));
  const rect = await evalJs(`(() => {
    const split = document.querySelector('[data-testid="cue-interact-split"]');
    if (!split) return null;
    const card = split.closest('.console-split-card');
    card.scrollIntoView({ block: 'center' });
    const b = card.getBoundingClientRect();
    return { x: Math.max(0, b.left), y: Math.max(0, b.top), width: b.width, height: Math.max(40, b.height) };
  })()`);
  await sleep(600);
  const b2 = await evalJs(`(() => {
    const split = document.querySelector('[data-testid="cue-interact-split"]');
    const card = split.closest('.console-split-card');
    const b = card.getBoundingClientRect();
    // captureScreenshot 的 clip 用的是**文档坐标**（captureBeyondViewport 默认开），
    // 所以要把滚动偏移加回去，否则截到的是页面上另一块空白
    return { x: b.left, y: b.top + window.scrollY, width: b.width, height: Math.max(40, b.height) };
  })()`);
  try {
    const s = await send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: Math.max(0, b2.x), y: Math.max(0, b2.y), width: b2.width, height: Math.min(b2.height, 2400), scale: 2 },
    });
    const p = path.resolve(process.cwd(), `.logs/cue-${tag}.png`);
    writeFileSync(p, Buffer.from(s.data, 'base64'));
    console.log('截图:', p, JSON.stringify(rect));
  } catch (e) {
    console.log('截图失败', e.message.slice(0, 60));
  }
}
ws.close();
killTree(edge.pid);
process.exit(0);
