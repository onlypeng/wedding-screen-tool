/**
 * 截图「编辑环节」弹窗：默认态 + 资源挑选弹窗展开态（人工看版式用）。
 *
 * 用法：node web/scripts/shot-cue-editor.mjs
 * 输出：.logs/cue-editor.png / .logs/cue-picker.png
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9530);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const LAN_IP = (() => {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) if (item.family === 'IPv4' && !item.internal) return item.address;
  }
  return '127.0.0.1';
})();
const WEB = process.env.SCREEN_WEB || `http://${LAN_IP}:3000`;
const OUT = path.resolve(process.cwd(), '.logs');
mkdirSync(OUT, { recursive: true });

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: process.env.ADMIN_PWD || 'test-admin-pwd' }),
})).json();
const token = login?.data?.token;

const profile = mkdtempSync(path.join(tmpdir(), 'edge-cueshot-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const kill = () => spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });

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
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    return r.result?.value;
  };
  const shot = async (name) => {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    const p = path.join(OUT, name);
    writeFileSync(p, Buffer.from(s.data, 'base64'));
    console.log('截图:', p);
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${WEB}/admin` });
  await sleep(1500);
  await ev(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); 1`);
  await send('Page.navigate', { url: `${WEB}/admin` });
  await sleep(3500);
  await ev(`(() => { const b = document.querySelector('aside button[data-tab="screen"]'); if (b) b.click(); return 1; })()`);
  await sleep(4500);
  await ev(`(() => {
    const card = document.querySelector('[data-card="cue"]');
    const b = [...(card ? card.querySelectorAll('button') : [])].find((x) => (x.textContent || '').includes('编辑环节'));
    if (b) b.click();
    return Boolean(b);
  })()`);
  await sleep(1800);
  await shot('cue-editor.png');

  // 展开「音乐 · 选择资源」面板 → 打开挑选弹窗
  await ev(`(() => {
    const s = document.querySelector('[data-cue-start="music"]');
    if (!s) return 0;
    s.value = 'resource';
    s.dispatchEvent(new Event('change', { bubbles: true }));
    return 1;
  })()`);
  await sleep(900);
  await ev(`(() => { const b = document.querySelector('[data-cue-pick="music"]'); if (b) b.click(); return Boolean(b); })()`);
  await sleep(1500);
  await shot('cue-picker.png');
} finally {
  try { ws?.close(); } catch { /* noop */ }
  kill();
}
