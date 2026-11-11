/**
 * 探针：小图 → 大图 切换时，上一张到底残留多久/多亮。
 *
 * 做法：固定视口 → 打开 /screen → 暂停轮播 → 跳到最窄的一张 → 跳到最宽的一张，
 * 在 0/120/240/400/560/720ms 各采样一次「两张 slide 的 opacity + 绘制矩形 + fx 类名」，
 * 并各截一张图，用来判断「重影」是构图问题还是透明度曲线问题。
 *
 * 用法：node web/scripts/probe-photo-switch-ghost.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://192.168.10.13:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const W = Number(process.env.SCREEN_W || 1600);
const H = Number(process.env.SCREEN_H || 900);
const PORT = Number(process.env.CDP_PORT || 9700);
const OUT = path.resolve(process.cwd(), '.logs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: 'test-admin-pwd' }),
})).json();
const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${login.data.token}` };
const post = (p) => fetch(`${API}/admin/api/screen/${p}`, { method: 'POST', headers: auth });
/** 强制某个切场特效（不指定就用现场的 random）；原值会在收尾时写回 */
const FORCE_FX = process.env.FORCE_FX || '';
const setEffect = (effect) => fetch(`${API}/admin/api/setting/public`, {
  method: 'POST', headers: auth, body: JSON.stringify({ screen: { effect } }),
});
const pubBefore = await (await fetch(`${API}/config/public`)).json();
const effectBefore = pubBefore?.data?.screen?.effect ?? 'random';
if (FORCE_FX) {
  await setEffect(FORCE_FX);
  console.log(`已把切场特效临时设为 ${FORCE_FX}（原值 ${effectBefore}）`);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-ghost-'));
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
  if (r.exceptionDetails) return { __err: r.exceptionDetails.text };
  return r.result?.value;
};
const shot = async (name) => {
  const s = await send('Page.captureScreenshot', { format: 'png' });
  const p = path.join(OUT, name);
  writeFileSync(p, Buffer.from(s.data, 'base64'));
  return p;
};

const SAMPLE = `(() => {
  const root = document.querySelector('.screen-carousel');
  if (!root) return null;
  const slides = [...root.querySelectorAll('.carousel-slide')];
  const pick = (el) => {
    if (!el) return null;
    const cs = getComputedStyle(el);
    const img = el.querySelector('.carousel-img');
    const b = img ? img.getBoundingClientRect() : null;
    return {
      cls: el.className,
      op: Number(cs.opacity).toFixed(2),
      z: cs.zIndex,
      anim: cs.animationName,
      dur: cs.animationDuration,
      delay: cs.animationDelay,
      rect: b ? [Math.round(b.width), Math.round(b.height)] : null,
    };
  };
  return {
    vars: {
      out: root.style.getPropertyValue('--xf-out-ms'),
      inMs: root.style.getPropertyValue('--xf-in-ms'),
      inDelay: root.style.getPropertyValue('--xf-in-delay'),
      jump: root.getAttribute('data-fx-jump'),
      fx: root.getAttribute('data-fx'),
    },
    active: pick(slides.find((s) => s.classList.contains('active'))),
    leaving: pick(slides.find((s) => s.classList.contains('leaving'))),
  };
})()`;

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${WEB}/screen` });
  await sleep(7000);

  // 每张照片的宽高比（都在 DOM 里，虽然不可见但已布局）
  // 等首屏照片解码（刚编译完时可能还没出图）
  let aspects = [];
  for (let i = 0; i < 30; i += 1) {
    aspects = (await ev(`(() => {
      const slides = [...document.querySelectorAll('.screen-carousel .carousel-slide')];
      return slides.map((s, i) => {
        const img = s.querySelector('.carousel-img');
        return { i, ar: img && img.naturalWidth ? img.naturalWidth / img.naturalHeight : 0 };
      }).filter((x) => x.ar > 0);
    })()`)) || [];
    if (aspects.length >= 2) break;
    await sleep(1000);
  }
  if (aspects.length < 2) {
    console.log('照片还没加载出来，放弃');
    process.exit(1);
  }
  const sorted = [...aspects].sort((a, b) => a.ar - b.ar);
  const narrow = sorted[0];
  const wide = sorted[sorted.length - 1];
  console.log(`最窄 #${narrow.i}（宽高比 ${narrow.ar.toFixed(2)}）→ 最宽 #${wide.i}（${wide.ar.toFixed(2)}）`);

  await post('photo-ctrl?action=pause');
  await sleep(600);

  const jump = async (i) => {
    await post(`photo-jump?index=${i}`);
    await sleep(2600);
  };

  await jump(narrow.i);
  await shot('ghost-before.png');

  await post(`photo-jump?index=${wide.i}`);
  const t0 = Date.now();
  const marks = [0, 120, 240, 400, 560, 720, 900];
  for (const m of marks) {
    const wait = m - (Date.now() - t0);
    if (wait > 0) await sleep(wait);
    const s = await ev(SAMPLE);
    const at = Date.now() - t0;
    console.log(
      `t=${String(at).padStart(4)}ms jump=${s?.vars?.jump} fx=${s?.vars?.fx} `
      + `out=${s?.vars?.out} in=${s?.vars?.inMs}+${s?.vars?.inDelay}\n`
      + `        active op=${s?.active?.op} anim=${s?.active?.anim}/${s?.active?.dur}/${s?.active?.delay} rect=${JSON.stringify(s?.active?.rect)}\n`
      + `        leaving op=${s?.leaving?.op} anim=${s?.leaving?.anim}/${s?.leaving?.dur}/${s?.leaving?.delay} rect=${JSON.stringify(s?.leaving?.rect)}`,
    );
  }
  // 第二次同一跳转，专门截图（截图本身要几百毫秒，混在采样循环里会把时间点拖偏）
  await jump(narrow.i);
  await post(`photo-jump?index=${wide.i}`);
  for (const [name, wait] of [['ghost-120', 120], ['ghost-260', 140], ['ghost-420', 160]]) {
    await sleep(wait);
    console.log('截图:', await shot(`${name}.png`));
  }
} finally {
  await post('photo-ctrl?action=resume').catch(() => undefined);
  if (FORCE_FX) await setEffect(effectBefore).catch(() => undefined);
  ws.close();
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}
