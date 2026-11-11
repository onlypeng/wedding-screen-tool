/**
 * 抓「有流星的那一帧」（人工看方向/长度/颜色用）。
 *
 * 流星只活 1 秒左右，随机截图撞上它的概率不到 20%。这里利用组件内置的调试记录
 * （`window.__STAR_DEBUG__` → `__STAR_SPAWNS__`）：一有新流星出生就等一小会儿再截，
 * 保证抓在它飞到画面中间的时候。
 *
 * 用法：node web/scripts/shot-meteor.mjs [要抓几张=3]
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9820);
const WANT = Number(process.argv[2] || 3);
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
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: 'test-admin-pwd' }),
})).json();
const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${login.data.token}` };
const pub = await (await fetch(`${API}/config/public`)).json();
const bgBefore = pub?.data?.screen?.background;
if (bgBefore !== 'stars') {
  await fetch(`${API}/admin/api/setting/public`, {
    method: 'POST', headers: auth, body: JSON.stringify({ screen: { background: 'stars' } }),
  });
  await sleep(1200);
}

// 照片墙会让画面只剩一张照片，流星在背景里被挡住 —— 先收起照片层
await fetch(`${API}/admin/api/screen/photo-ctrl?action=hide`, { method: 'POST', headers: auth });

const profile = mkdtempSync(path.join(tmpdir(), 'edge-meteor-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
let wsUrl = null;
for (let i = 0; i < 80 && !wsUrl; i += 1) {
  try {
    const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    wsUrl = l.find((t) => t.type === 'page')?.webSocketDebuggerUrl ?? null;
  } catch { /* 等启动 */ }
  if (!wsUrl) await sleep(250);
}
const ws = new WebSocket(wsUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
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
const ev = async (expression) => (await send('Runtime.evaluate', {
  expression, returnByValue: true, awaitPromise: true,
})).result?.value;

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.__STAR_DEBUG__ = true; window.__STAR_SPAWNS__ = [];',
  });
  await send('Page.navigate', { url: `${WEB}/screen` });
  await sleep(8000);

  let got = 0;
  let seen = await ev('(window.__STAR_SPAWNS__ || []).length');
  const t0 = Date.now();
  while (got < WANT && Date.now() - t0 < 120000) {
    await sleep(120);
    const n = await ev('(window.__STAR_SPAWNS__ || []).length');
    if (n > seen) {
      seen = n;
      // 让流星飞一小段再截：此时尾迹长、头部还在画面里
      await sleep(320);
      const s = await send('Page.captureScreenshot', { format: 'png' });
      got += 1;
      const p = path.join(OUT, `meteor-${got}.png`);
      writeFileSync(p, Buffer.from(s.data, 'base64'));
      const info = await ev('(window.__STAR_SPAWNS__ || []).slice(-1)[0]');
      console.log(`截图 ${got}: ${p}  ·  起点 x=${Math.round(info?.x ?? 0)} 角度 ${info?.deg?.toFixed(0)}°`);
    }
  }
  if (got === 0) console.log('两分钟内没抓到流星（间隔 4~9s，理论上不该发生）');
} finally {
  // 收摊：照片墙恢复显示
  await fetch(`${API}/admin/api/screen/photo-ctrl?action=show`, { method: 'POST', headers: auth })
    .catch(() => undefined);
  if (bgBefore && bgBefore !== 'stars') {
    await fetch(`${API}/admin/api/setting/public`, {
      method: 'POST', headers: auth, body: JSON.stringify({ screen: { background: bgBefore } }),
    }).catch(() => undefined);
  }
  ws.close();
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}
