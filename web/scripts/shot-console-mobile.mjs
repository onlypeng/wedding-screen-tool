/**
 * 截「大屏控制」页在手机 / 桌面两种视口下的样子（图片控制台为主）。
 * 用法：node web/scripts/shot-console-mobile.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9334);
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) { console.log('SKIP 无 token'); process.exit(2); }

const profile = mkdtempSync(path.join(tmpdir(), 'edge-cm-'));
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
  if (p) { pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
};
const send = (method, params = {}) => new Promise((res, rej) => {
  seq += 1; pending.set(seq, { res, rej });
  ws.send(JSON.stringify({ id: seq, method, params }));
});
const evalJs = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: `${WEB}/invitation` });
await sleep(1500);
await evalJs(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); 'ok'`);
await send('Page.navigate', { url: `${WEB}/admin` });
await sleep(3000);
// 点大屏控制 Tab
for (let i = 0; i < 40; i += 1) {
  const ok = await evalJs(`(() => { const b = document.querySelector('[data-tab="screen"]'); if (!b) return false; b.click(); return true; })()`);
  if (ok) break;
  await sleep(500);
}
await sleep(2500);

mkdirSync(path.resolve(process.cwd(), '.logs'), { recursive: true });
const VIEWPORTS = [
  ['mobile', 390, 844, true],
  ['mobile-tall', 390, 2600, true],
  ['tablet', 820, 1180, true],
  ['desktop', 1600, 1000, false],
];
for (const [tag, w, h, mobile] of VIEWPORTS) {
  await send('Emulation.setDeviceMetricsOverride', {
    width: w, height: h, deviceScaleFactor: 1, mobile,
    screenWidth: w, screenHeight: h,
  });
  await sleep(1200);
  if (tag === 'mobile') {
    // 等预览窗里的照片真正解码出来再看一眼（首帧常常还是背景）
    await sleep(6000);
  }
  const s = await send('Page.captureScreenshot', { format: 'png' });
  const p = path.resolve(process.cwd(), `.logs/console-${tag}.png`);
  writeFileSync(p, Buffer.from(s.data, 'base64'));
  console.log('截图:', p);

  const info = await evalJs(`(() => {
    const card = document.querySelector('[data-card="image"]');
    if (!card) return { error: 'no image card' };
    const list = card.querySelector('[data-testid="photo-wall-list"]');
    const cells = list ? [...list.children] : [];
    const cs = list ? getComputedStyle(list) : null;
    const first = cells[0];
    const bar = first ? first.querySelector('.absolute.inset-x-0.bottom-0') : null;
    const btns = bar ? [...bar.querySelectorAll('button')] : [];
    const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { w: Math.round(b.width), h: Math.round(b.height) }; };
    return {
      cardW: r(card)?.w,
      listCols: cs ? cs.gridTemplateColumns : null,
      cellCount: cells.length,
      cell: r(first),
      bar: r(bar),
      btns: btns.map((b) => ({ t: b.textContent.trim(), ...r(b) })),
      barOverflowX: bar ? bar.scrollWidth - bar.clientWidth : null,
      listScroll: list ? { sh: list.scrollHeight, ch: list.clientHeight } : null,
    };
  })()`);
  console.log(tag, JSON.stringify(info));

  if (tag === 'mobile-tall') {
    const rect = await evalJs(`(() => {
      const c = document.querySelector('[data-card="image"]');
      if (!c) return null;
      c.scrollIntoView({ block: 'start' });
      const b = c.getBoundingClientRect();
      return { x: Math.max(0, b.left), y: Math.max(0, b.top), width: b.width, height: Math.min(b.height, 2600 - Math.max(0, b.top)) };
    })()`);
    await sleep(700);
    const b2 = await evalJs(`(() => {
      const c = document.querySelector('[data-card="image"]');
      const b = c.getBoundingClientRect();
      return { x: b.left, y: b.top, width: b.width, height: b.height };
    })()`);
    const s2 = await send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: b2.x, y: Math.max(0, b2.y), width: b2.width, height: b2.height, scale: 2 },
    });
    const p2 = path.resolve(process.cwd(), '.logs/console-image-card.png');
    writeFileSync(p2, Buffer.from(s2.data, 'base64'));
    console.log('图片控制台局部:', p2, JSON.stringify(rect));
  }
}
ws.close();
killTree(edge.pid);
process.exit(0);
