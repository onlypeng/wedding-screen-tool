/**
 * 探针：film 模板稳态下，相框到底有没有包住照片？
 * 直接量 box 的 left/right 与 img 的 left/right，以及 --ring / --frame-w 的值。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.PROBE_PORT || 9277);
const TEMPLATE = process.env.TEMPLATE || 'film';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: 'test-admin-pwd' }) })).json();
const auth = { Authorization: `Bearer ${login.data.token}` };
const setCfg = (p) => fetch(`${API}/admin/api/setting/public`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...auth },
  body: JSON.stringify({ screen: p }),
});

const pub0 = await (await fetch(`${API}/config/public`)).json();
const s0 = pub0.data.screen;
await setCfg({ template: TEMPLATE, effect: 'fade', mask: 'off', transitionMs: 900 });
await sleep(600);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-ring-'));
const edge = spawn(EDGE, ['--headless=new', '--no-first-run', '--disable-gpu',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--window-size=1920,1080',
  'about:blank'], { stdio: 'ignore' });
const killTree = (p) => spawnSync('taskkill', ['/pid', String(p), '/T', '/F'], { stdio: 'ignore' });
const wd = setTimeout(() => { killTree(edge.pid); process.exit(3); }, 70000);
let ws;
try {
  let t = null;
  for (let i = 0; i < 40; i++) {
    try {
      const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(1500) })).json();
      t = l.find((x) => x.type === 'page'); if (t) break;
    } catch { /* retry */ }
    await sleep(300);
  }
  ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pend = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr, ap = false) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: ap, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text);
    return r.result?.result?.value;
  };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url: `${WEB}/screen` });
  await sleep(6000);
  // 等到配置真正生效 + --frame-w 写入完成（模板切换触发 ResizeObserver，需要时间落定）
  for (let i = 0; i < 30; i++) {
    const ready = await ev(`(() => {
      const root = document.querySelector('.screen-carousel');
      const slide = document.querySelector('.carousel-slide.active');
      if (!root || !slide) return 0;
      if (!slide.className.includes('tpl-${TEMPLATE}') && !root.className.includes('tpl-${TEMPLATE}')) return 0;
      const fw = root.style.getPropertyValue('--frame-w');
      return fw ? 1 : 0;
    })()`);
    if (ready) break;
    await sleep(400);
  }
  await sleep(800);

  const r = await ev(`(() => {
    const root = document.querySelector('.screen-carousel');
    const img = document.querySelector('.carousel-slide.active .carousel-img');
    const bg = document.querySelector('.carousel-slide.active .carousel-card-bg');
    const cs = getComputedStyle(root);
    const i = img.getBoundingClientRect();
    const b = bg.getBoundingClientRect();
    const csImg = getComputedStyle(img);
    return {
      ring: cs.getPropertyValue('--ring').trim(),
      frameW: cs.getPropertyValue('--frame-w').trim(),
      frameH: cs.getPropertyValue('--frame-h').trim(),
      imgOffsetW: img.offsetWidth, imgOffsetH: img.offsetHeight,
      imgBorder: csImg.borderWidth,
      imgBoxShadow: csImg.boxShadow.slice(0, 90),
      imgRect: { l: +i.left.toFixed(1), r: +i.right.toFixed(1), w: +i.width.toFixed(1) },
      bgRect: { l: +b.left.toFixed(1), r: +b.right.toFixed(1), w: +b.width.toFixed(1) },
      bgOffsetW: bg.offsetWidth,
      coverL: +(b.left - i.left).toFixed(1),
      coverR: +(i.right - b.right).toFixed(1),
    };
  })()`, true);
  console.log('template =', TEMPLATE);
  console.log(JSON.stringify(r, null, 2));
} catch (e) {
  console.error('失败:', e.message);
} finally {
  clearTimeout(wd);
  await setCfg({ template: s0.template || 'full', effect: s0.effect || 'fade', mask: s0.mask || 'blur', transitionMs: s0.transitionMs ?? 1000 });
  try { ws?.close(); } catch { /* ignore */ }
  killTree(edge.pid);
}
