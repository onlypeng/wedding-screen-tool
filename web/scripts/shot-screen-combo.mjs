/**
 * 组合截图：把「背景 × 模板 × 填充 × 动画」的搭配真实渲染出来，用于肉眼对比。
 *
 * 用法：
 *   node web/scripts/shot-screen-combo.mjs [输出目录]
 *
 * 依赖：8899 后端 + 3000 前端在跑。每个组合会先把样式配置下发，再重载 /screen 截图。
 * 间隔设成 60s、动画设成 fade，保证截到的是**静止的第一张**，不受过渡帧干扰。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeFileSync } from 'node:fs';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9255;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const OUT = process.argv[2] || path.join(process.cwd(), 'shots');

const COMBOS = [
  ['base-full-blur', { template: 'full', fit: 'auto', effect: 'fade', background: 'stars' }],
  ['film-bg', { template: 'film', fit: 'auto', effect: 'fade', background: 'hearts' }],
  ['magazine-bg', { template: 'magazine', fit: 'auto', effect: 'fade', background: 'bubbles' }],
  ['gold-aurora', { template: 'gold', fit: 'auto', effect: 'fade', background: 'aurora' }],
  ['heart-contain', { template: 'heart', fit: 'contain', effect: 'fade', background: 'stars' }],
  ['frame-crop', { template: 'frame', fit: 'crop', effect: 'fade', background: 'stars' }],
  ['neon-blur', { template: 'neon', fit: 'auto', effect: 'fade', background: 'confetti' }],
  ['shadow-tiled', { template: 'shadow', fit: 'tiled', effect: 'fade', background: 'bokeh' }],
  ['vintage-gradient', { template: 'vintage', fit: 'gradient', effect: 'fade', background: 'stars' }],
  ['polaroid-contain', { template: 'polaroid', fit: 'contain', effect: 'fade', background: 'petals' }],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP 拿不到管理员 token');
  process.exit(2);
}
const pub0 = await (await fetch(`${API}/config/public`)).json().catch(() => null);
const screen0 = pub0?.data?.screen ?? {};

async function setCfg(patch) {
  await fetch(`${API}/admin/api/setting/public`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ screen: patch }),
  });
}

mkdirSync(OUT, { recursive: true });
const profile = mkdtempSync(path.join(tmpdir(), 'edge-shot-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

try {
  let wsReady = false;
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) { wsReady = true; break; } } catch { /* wait */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  if (!wsReady) throw new Error('DevTools 未就绪');
  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
    .find((t) => t.type === 'page').webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const send = (method, params = {}, sid) => {
    const mid = ++id;
    return new Promise((resolve, reject) => {
      pending.set(mid, { resolve, reject });
      const p = { id: mid, method, params };
      if (sid) p.sessionId = sid;
      ws.send(JSON.stringify(p));
    });
  };
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);

  for (const [name, cfg] of COMBOS) {
    await setCfg({ ...cfg, intervalSeconds: 60, transitionMs: 900 });
    await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
    let ok = false;
    for (let i = 0; i < 40 && !ok; i += 1) {
      await sleep(500);
      ok = await ev(`(() => {
        const img = document.querySelector('.screen-carousel .carousel-slide.active .carousel-img');
        return Boolean(img && img.complete && img.naturalWidth > 0);
      })()`);
    }
    await sleep(1200);
    const shot = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
    const file = path.join(OUT, `${name}.png`);
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    console.log(`OK  ${name}  ${file}`);
  }

  await setCfg({
    template: screen0.template || 'full',
    effect: screen0.effect || 'fade',
    fit: screen0.fit || 'auto',
    background: screen0.background || 'stars',
    transitionMs: screen0.transitionMs || 1000,
    intervalSeconds: screen0.intervalSeconds || 5,
  });
  console.log(`\n截图输出目录：${OUT}（已还原配置）`);
} finally {
  killTree(edge.pid);
}
