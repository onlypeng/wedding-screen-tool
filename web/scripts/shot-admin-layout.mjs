/**
 * 截图探针：管理台「邀请函」「小程序」两页的当前布局（改造前后对比用）。
 *
 * 用法：node web/scripts/shot-admin-layout.mjs [前缀]
 * 产出：web/.logs/<前缀>-invite.png / -invite-tab2.png / -mini.png / -rsvp.png
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9886);
const PREFIX = process.argv[2] || 'admin-layout';
const W = Number(process.env.SHOT_W || 1600);
const H = Number(process.env.SHOT_H || 1000);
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
const token = login?.data?.token;

const profile = mkdtempSync(path.join(tmpdir(), 'edge-shotadmin-'));
const edge = spawn(EDGE, [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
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
const click = async (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.scrollIntoView({block:'center'}); el.click(); return true; })()`);
const shot = async (name) => {
  const s = await send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(OUT, `${PREFIX}-${name}.png`);
  writeFileSync(file, Buffer.from(s.data, 'base64'));
  console.log('→', file);
};
const waitFor = async (expr, ms = 20000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await ev(expr)) return true;
    await sleep(200);
  }
  return false;
};

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${WEB}/admin` });
  await sleep(1200);
  await ev(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)})`);
  await send('Page.navigate', { url: `${WEB}/admin` });
  await sleep(4000);

  await waitFor(`Boolean(document.querySelector('[data-tab="invite"]'))`);
  await click('[data-tab="invite"]');
  await waitFor(`Boolean(document.querySelector('[data-testid="invite-preview-frame"]'))`);
  await sleep(1500);
  await shot('invite');

  // 滚到编辑表单中段，看左列表单与右列预览的配合
  await ev(`window.scrollTo(0, 420)`);
  await sleep(600);
  await shot('invite-scrolled');

  // 地图页签（表单里最高的一屏）
  await click('[data-invite-tab="map"]');
  await sleep(2500);
  await shot('invite-map');

  // 小程序页 + 回执页（改造后会变）
  await ev(`window.scrollTo(0, 0)`);
  await click('[data-tab="mini"]');
  await waitFor(`Boolean(document.querySelector('[data-testid="mini-subnav"]'))`);
  await sleep(1200);
  await shot('mini');

  if (await ev(`Boolean(document.querySelector('[data-tab="rsvp"]'))`)) {
    await click('[data-tab="rsvp"]');
    await waitFor(`Boolean(document.querySelector('[data-testid="rsvp-panel"]'))`);
    await sleep(1200);
    await shot('rsvp');
  } else {
    // 改造后：回执在邀请函里
    await click('[data-tab="invite"]');
    await waitFor(`Boolean(document.querySelector('[data-testid="invite-page-tabs"]'))`);
    await ev(`(() => { const b = document.querySelector('[data-invite-page="rsvp"]'); if (b) b.click(); return true; })()`);
    await waitFor(`Boolean(document.querySelector('[data-testid="rsvp-panel"]'))`);
    await sleep(1500);
    await shot('rsvp');
  }
} finally {
  ws.close();
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}
