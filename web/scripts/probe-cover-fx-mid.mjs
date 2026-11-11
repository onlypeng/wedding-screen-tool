/**
 * 探针：把四款「擦除类」特效（reveal / iris / blinds / curtain）**写死在过渡中点**，
 * 然后拍一张「大图 → 小图」的中间态。
 *
 * 为什么要写死而不是用 `animation-delay: -Xms + paused`：实测那条路只改了
 * `getComputedStyle` 的值，**画面上并没有跟着冻住**（100ms 定格里新图已经整块可见，
 * 与 `--blinds-half: 6.17%` 完全不符）。写死状态没有任何动画参与，截出来就是真状态。
 *
 * 判据（看图 + 看数）：
 *   · 新图卡以外的前一张图，必须已经「让开」（透明/条带收窄），不能整块亮着；
 *   · 新图一侧的中途状态与旧图一侧严格互补。
 *
 * 用法：节点直接跑；`PROBE_EFFECTS=blinds,reveal` 可只跑其中几款。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9866);
const MS = 2000;
const EFFECTS = (process.env.PROBE_EFFECTS || 'blinds,reveal,iris,curtain').split(',').map((s) => s.trim());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 每种特效的「50% 进度」写死值：入场一侧 + 出场一侧（互补） */
const MID = {
  blinds: {
    active: '--blinds-half: 3.5% !important;',
    leaving: '--blinds-half: 3.5% !important;',
    got: '--blinds-half',
  },
  reveal: {
    active: 'clip-path: inset(0 50% 0 0) !important;',
    leaving: '--reveal-x: 50% !important;',
    got: '--reveal-x',
  },
  iris: {
    active: 'clip-path: circle(39% at 50% 50%) !important;',
    leaving: '--iris-r: 55% !important;',
    got: '--iris-r',
  },
  curtain: {
    active: 'clip-path: inset(0 25% 0 25%) !important;',
    leaving: '--curtain-x: 25% !important;',
    got: '--curtain-x',
  },
};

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
const before = { effect: pub?.data?.screen?.effect, transitionMs: pub?.data?.screen?.transitionMs };
const saveCfg = (patch) => fetch(`${API}/admin/api/setting/public`, {
  method: 'POST', headers: auth, body: JSON.stringify({ screen: patch }),
});
const post = (p) => fetch(`${API}/admin/api/screen/${p}`, { method: 'POST', headers: auth });

await saveCfg({ effect: EFFECTS[0], transitionMs: MS });
await sleep(1200);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-fxmid-'));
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

const waitIdle = async () => {
  for (let i = 0; i < 120; i += 1) {
    if (!(await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide.leaving'))`))) {
      await sleep(400);
      if (!(await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide.leaving'))`))) return true;
    }
    await sleep(100);
  }
  return false;
};

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${WEB}/screen` });
  await sleep(9000);
  await post('photo-ctrl?action=pause');
  await sleep(400);

  let aspects = [];
  for (let i = 0; i < 30; i += 1) {
    const list = await ev(`(() => [...document.querySelectorAll('.screen-carousel .carousel-slide')]
      .map((s, i) => { const im = s.querySelector('.carousel-img');
        return { i, ar: im && im.naturalWidth ? im.naturalWidth / im.naturalHeight : 0 }; })
      .filter((x) => x.ar > 0))()`);
    if (Array.isArray(list) && list.length >= 2) { aspects = list; break; }
    await sleep(1000);
  }
  if (aspects.length < 2) throw new Error('照片还没加载出来');
  const sorted = [...aspects].sort((a, b) => a.ar - b.ar);
  const narrow = sorted[0];
  const wide = sorted[sorted.length - 1];

  for (const fx of EFFECTS) {
    const mid = MID[fx];
    if (!mid) continue;
    await saveCfg({ effect: fx, transitionMs: MS });
    await sleep(1000);

    // 先停到宽图（大卡），并把「中点状态」预先注入：等 `.leaving` 一出现就生效
    await post(`photo-jump?index=${wide.i}`);
    await waitIdle();
    await ev(`(() => {
      document.getElementById('__mid')?.remove();
      const st = document.createElement('style');
      st.id = '__mid';
      st.textContent = ''
        + '.screen-carousel .carousel-slide.active.fx-${fx} { animation: none !important; ${mid.active} }'
        + '.screen-carousel .carousel-slide.leaving.lv-${fx} { animation: none !important; ${mid.leaving} }';
      document.head.appendChild(st);
      return true;
    })()`);

    await post(`photo-jump?index=${narrow.i}`);
    for (let i = 0; i < 120; i += 1) {
      if (await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide.leaving'))`)) break;
      await sleep(25);
    }
    await sleep(250);

    const info = await ev(`(() => {
      const a = document.querySelector('.screen-carousel .carousel-slide.active');
      const l = document.querySelector('.screen-carousel .carousel-slide.leaving');
      const read = (el) => {
        if (!el) return null;
        const cs = getComputedStyle(el);
        const card = el.querySelector('.carousel-card');
        const r = card ? card.getBoundingClientRect() : null;
        return {
          cls: el.className,
          v: cs.getPropertyValue('${mid.got}').trim(),
          opacity: cs.opacity,
          clip: cs.clipPath,
          mask: String(cs.maskImage || 'none').replace(/\\s+/g, ' ').slice(0, 90),
          card: r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : null,
        };
      };
      return { act: read(a), lv: read(l) };
    })()`);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(OUT, `fxmid-${fx}.png`);
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    console.log(`\n== ${fx} 中点 ==`);
    console.log(' 新图', JSON.stringify(info?.act));
    console.log(' 旧图', JSON.stringify(info?.lv));
    console.log(' 截图', file);

    await ev(`document.getElementById('__mid')?.remove()`);
    await waitIdle();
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
