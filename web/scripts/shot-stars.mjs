/**
 * 截几帧大屏星空背景，用来看「流星够不够密、够不够随机」（人工看图用）。
 *
 * 用法：node web/scripts/shot-stars.mjs [帧数=6] [间隔ms=700]
 * 需要 8899 + 3000。输出到 .logs/star-<i>.png。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9500);
const FPS = Number(process.argv[2] || 6);
const GAP = Number(process.argv[3] || 700);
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

// 确保背景是 stars（照片墙停掉，免得照片挡住背景）
const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: process.env.ADMIN_PWD || 'test-admin-pwd' }),
})).json();
const token = login?.data?.token;
const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
const pub = await (await fetch(`${API}/config/public`)).json();
if (pub?.data?.screen?.background !== 'stars') {
  await fetch(`${API}/admin/api/setting/public`, {
    method: 'POST', headers: auth, body: JSON.stringify({ screen: { background: 'stars' } }),
  });
  console.log('background → stars');
}
await fetch(`${API}/admin/api/screen/photo-ctrl?action=hide`, { method: 'POST', headers: auth });

const profile = mkdtempSync(path.join(tmpdir(), 'edge-stars-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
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
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    id += 1; pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });

  const W = Number(process.env.SCREEN_W || 1600);
  const H = Number(process.env.SCREEN_H || 900);
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await send('Page.navigate', { url: `${WEB}/screen` });
  await sleep(6000);

  for (let i = 0; i < FPS; i += 1) {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    const p = path.join(OUT, `star-${i}.png`);
    writeFileSync(p, Buffer.from(s.data, 'base64'));
    console.log('截图:', p);
    await sleep(GAP);
  }
} finally {
  try { ws?.close(); } catch { /* noop */ }
  kill();
  // 收摊：照片墙恢复显示
  await fetch(`${API}/admin/api/screen/photo-ctrl?action=show`, { method: 'POST', headers: auth }).catch(() => undefined);
}
