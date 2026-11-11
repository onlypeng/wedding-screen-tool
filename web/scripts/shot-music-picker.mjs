/**
 * 截图：音乐控制台挑歌弹窗（验证「已导入」角标与禁选观感）。
 * 用法：node web/scripts/shot-music-picker.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://192.168.10.13:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9640);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(path.join(tmpdir(), 'edge-shotpick-'));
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
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
  }
};
const send = (method, params = {}) => new Promise((res, rej) => {
  seq += 1;
  pending.set(seq, { res, rej });
  ws.send(JSON.stringify({ id: seq, method, params }));
});
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  return r.result?.value;
};

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 2, mobile: false });
  const login = await (await fetch(`${API}/manage/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: 'test-admin-pwd' }),
  })).json();
  await send('Page.navigate', { url: `${WEB}/admin` });
  await sleep(1500);
  await ev(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(login.data.token)}), 1`);
  await send('Page.navigate', { url: `${WEB}/admin` });
  await sleep(3500);
  await ev(`(() => { const b = document.querySelector('aside button[data-tab=screen]'); if (b) b.click(); return 1; })()`);
  await sleep(4500);
  await ev(`(() => {
    const card = document.querySelector('[data-card="music"]');
    const b = [...(card ? card.querySelectorAll('button') : [])].find((x) => (x.textContent || '').includes('导入歌曲'));
    if (b) b.click();
    return Boolean(b);
  })()`);
  await sleep(2200);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  const { writeFileSync } = await import('node:fs');
  const p = path.resolve(process.cwd(), '.logs/music-picker-imported.png');
  writeFileSync(p, Buffer.from(shot.data, 'base64'));
  console.log('截图:', p);
} finally {
  ws.close();
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}
