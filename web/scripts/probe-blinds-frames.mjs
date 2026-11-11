/**
 * 抓「百叶窗」切换过程中的若干帧（人工判断顺不顺、乱不乱）。
 *
 * 用法：node web/scripts/probe-blinds-frames.mjs [帧数=6]
 * 会临时把 effect 设成 blinds、transitionMs 拉长到 1600ms（便于逐帧看），跑完还原。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9840);
const FRAMES = Number(process.argv[2] || 6);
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
const before = {
  effect: pub?.data?.screen?.effect,
  transitionMs: pub?.data?.screen?.transitionMs,
};
const saveCfg = (patch) => fetch(`${API}/admin/api/setting/public`, {
  method: 'POST', headers: auth, body: JSON.stringify({ screen: patch }),
});
const post = (p) => fetch(`${API}/admin/api/screen/${p}`, { method: 'POST', headers: auth });

await saveCfg({ effect: 'blinds', transitionMs: 2500 });
await sleep(1200);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-blinds-'));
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
  await send('Page.navigate', { url: `${WEB}/screen` });
  await sleep(9000);
  await post('photo-ctrl?action=pause');
  await sleep(400);

  const aspects = [];
  for (let i = 0; i < 30; i += 1) {
    const list = await ev(`(() => [...document.querySelectorAll('.screen-carousel .carousel-slide')]
      .map((s, i) => { const im = s.querySelector('.carousel-img');
        return { i, ar: im && im.naturalWidth ? im.naturalWidth / im.naturalHeight : 0 }; })
      .filter((x) => x.ar > 0))()`);
    if (Array.isArray(list) && list.length >= 2) { aspects.push(...list); break; }
    await sleep(1000);
  }
  const sorted = aspects.sort((a, b) => a.ar - b.ar);
  const narrow = sorted[0];
  const wide = sorted[sorted.length - 1];

  console.log('carousel-ms =', await ev(`getComputedStyle(document.querySelector('.screen-carousel')).getPropertyValue('--carousel-ms')`));

  /** 等到「没有任何过渡在跑」——上一跳的 2s 过渡没结束就拍，会拍到尾段 */
  const waitIdle = async () => {
    for (let i = 0; i < 120; i += 1) {
      const busy = await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide.leaving'))`);
      if (!busy) {
        await sleep(400);
        const still = await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide.leaving'))`);
        if (!still) return true;
      }
      await sleep(100);
    }
    return false;
  };

  await post(`photo-jump?index=${narrow.i}`);
  await waitIdle();
  console.log('已停在窄图，准备切换');

  // 不要靠「等固定毫秒数」——跳张指令到画面生效有一段不确定的延迟。
  // 这里先盯着 DOM：`.carousel-slide.leaving` 一出现就说明过渡真的开始了，立刻开拍。
  await post(`photo-jump?index=${wide.i}`);
  const t0 = Date.now();
  let started = 0;
  for (let i = 0; i < 120; i += 1) {
    if (await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide.leaving'))`)) {
      started = Date.now() - t0;
      break;
    }
    await sleep(30);
  }
  console.log(`过渡已开始：+${started}ms`);

  /*
   * 采样必须在页面内逐帧做：CDP 每问一次要几十毫秒、截一张图要两三百毫秒，
   * 隔着协议采样会把 1~2 秒的过渡拍成「第一帧就已经过半」。
   */
  await ev(`(() => {
    window.__blinds = [];
    const t0 = performance.now();
    const tick = () => {
      const root = document.querySelector('.screen-carousel');
      const act = root && root.querySelector('.carousel-slide.active');
      const lv = root && root.querySelector('.carousel-slide.leaving');
      if (act) {
        const cs = getComputedStyle(act);
        window.__blinds.push({
          t: Math.round(performance.now() - t0),
          size: cs.maskSize || cs.webkitMaskSize,
          half: cs.getPropertyValue('--blinds-half').trim(),
          mask: (cs.maskImage || '').includes('repeating-linear') ? 'repeating' : String(cs.maskImage).slice(0, 24),
          name: cs.animationName,
          dur: cs.animationDuration,
          delay: cs.animationDelay,
          op: Number(cs.opacity).toFixed(2),
          lv: lv ? Number(getComputedStyle(lv).opacity).toFixed(2) : null,
        });
      }
      if (performance.now() - t0 < 2600) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return true;
  })()`);

  // 采样期间同时按节奏截图（截图慢，但不影响上面那份时间线）
  const shots = [];
  for (let n = 0; n < FRAMES; n += 1) {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(OUT, `blinds-${n + 1}.png`);
    writeFileSync(file, Buffer.from(s.data, 'base64'));
    shots.push(file);
    await sleep(120);
  }

  const line = await ev(`(window.__blinds || []).filter((f, i) => i % 6 === 0)
    .map((f) => f.t + 'ms:half=' + f.half + '/op' + f.op).join(' | ')`);
  console.log('时间线：', line);
  const head = await ev(`(window.__blinds || [])[0]`);
  console.log('首帧：', JSON.stringify(head));

  /*
   * 定格截图：截一张图要两三百毫秒，等于永远拍不到过渡中间。
   * 用「animation-delay 取负值 + paused」把动画直接快进到指定时刻并冻住，再慢慢拍。
   */
  for (const offset of [400, 1000, 1600]) {
    await post(`photo-jump?index=${narrow.i}`);
    await waitIdle();
    await post(`photo-jump?index=${wide.i}`);
    for (let i = 0; i < 120; i += 1) {
      if (await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide.leaving'))`)) break;
      await sleep(30);
    }
    await ev(`(() => {
      const st = document.createElement('style');
      st.id = '__freeze';
      st.textContent = '.screen-carousel .carousel-slide.active,'
        + '.screen-carousel .carousel-slide.leaving { animation-play-state: paused !important;'
        + ' animation-delay: ${-offset}ms !important; }';
      document.head.appendChild(st);
      return true;
    })()`);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(OUT, `blinds-at-${offset}.png`);
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    console.log(`定格 ${offset}ms: ${file}`);
    await ev(`document.getElementById('__freeze')?.remove()`);
  }
} finally {
  await post('photo-ctrl?action=resume').catch(() => undefined);
  await saveCfg({
    effect: before.effect ?? 'random',
    transitionMs: before.transitionMs ?? 800,
  }).catch(() => undefined);
  ws.close();
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}
