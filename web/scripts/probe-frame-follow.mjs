/**
 * 探针：确认「相框是否跟随照片做切换动画」。
 *
 * 与 diagnose-photo-switch 同一套 harness：headless Edge + 页面内 hook rAF。
 * 一次切换触发后，逐帧记录这 5 层的 transform / animationName：
 *   .carousel-slide.active  → .carousel-card → .carousel-frame → .carousel-img, .carousel-card-bg
 *
 * 判据（本探针只输出事实，不下结论）：
 *   · slide 层 transform 是否在变化（= 切换动画有没有跑起来）
 *   · img 与 bg 的 transform 是否同源同幅（= 相框跟不跟照片一起动）
 *
 * 用法：node web/scripts/probe-frame-follow.mjs
 *      TEMPLATE=film EFFECT=zoom MASK=blur TRANSITION_MS=1400
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.PROBE_PORT || 9271);
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const TEMPLATE = process.env.TEMPLATE || 'film';
const EFFECT = process.env.EFFECT || 'zoom';
const MASK = process.env.MASK || 'blur';
const TRANSITION_MS = Number(process.env.TRANSITION_MS || 1400);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token');
  process.exit(2);
}
const auth = { Authorization: `Bearer ${token}` };
const setCfg = (patch) =>
  fetch(`${API}/admin/api/setting/public`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ screen: patch }),
  });

const pub0 = await (await fetch(`${API}/config/public`)).json().catch(() => null);
const screen0 = pub0?.data?.screen ?? {};
async function restore() {
  await setCfg({
    template: screen0.template || 'full',
    effect: screen0.effect || 'fade',
    fit: screen0.fit || 'contain',
    mask: screen0.mask || 'blur',
    maskOpacity: typeof screen0.maskOpacity === 'number' ? screen0.maskOpacity : 60,
    maskColor: screen0.maskColor || '#101018',
    transitionMs: typeof screen0.transitionMs === 'number' ? screen0.transitionMs : 1000,
  }).catch(() => undefined);
}

// 先切到目标模板/动画
await setCfg({ template: TEMPLATE, effect: EFFECT, mask: MASK, transitionMs: TRANSITION_MS });

const profile = mkdtempSync(path.join(tmpdir(), 'edge-probefollow-'));
const edge = spawn(EDGE, [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--disable-gpu',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=1920,1080', 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
const watchdog = setTimeout(() => { killTree(edge.pid); process.exit(3); }, 100000);

let ws;
const cleanup = async () => {
  clearTimeout(watchdog);
  try {
    await fetch(`${API}/admin/api/screen/photo-ctrl?action=resume`, { method: 'POST', headers: auth });
  } catch { /* ignore */ }
  try { await restore(); } catch { /* ignore */ }
  try { ws?.close(); } catch { /* ignore */ }
  try { killTree(edge.pid); } catch { /* ignore */ }
};

try {
  let target = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, {
        signal: AbortSignal.timeout(1500),
      })).json();
      target = list.find((t) => t.type === 'page');
      if (target) break;
    } catch { /* retry */ }
    await sleep(300);
  }
  if (!target) throw new Error('DevTools 未就绪');

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let msgId = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    const id = ++msgId; pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expr, awaitPromise = false) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise, returnByValue: true });
    const ex = r.result?.exceptionDetails;
    if (ex) throw new Error(ex.text + ' :: ' + (ex.exception?.description || ''));
    return r.result?.result?.value;
  };

  await send('Runtime.enable');
  await send('Page.enable');
  // ★ 先暂停自动轮播：服务端 tick 会在采样期间自己推进 photo.seq，
  //   两次操作之间被 tick 插一脚，采样到的就是「别人的切换」。
  await fetch(`${API}/admin/api/screen/photo-ctrl?action=pause`, { method: 'POST', headers: auth })
    .catch(() => undefined);
  // 配置要先落库，页面再加载 —— 否则大屏拿的是旧快照（上一轮踩过）
  await sleep(800);
  await send('Page.navigate', { url: `${WEB}/screen` });
  await sleep(5000);
  // 确认页面确实吃到了目标 effect
  const applied = await evaluate(`(() => {
    const el = document.querySelector('.carousel-slide.active');
    return { cls: el ? el.className : null, root: document.querySelector('.screen-carousel')?.className || null };
  })()`, true);
  console.log('页面生效的类:', JSON.stringify(applied));

  // 注入逐帧记录器（注释里绝不写反引号）
  const recorder = await evaluate(`(() => {
    const SEL = {
      slide: '.carousel-slide.active',
      card: '.carousel-slide.active .carousel-card',
      frame: '.carousel-slide.active .carousel-frame',
      img: '.carousel-slide.active .carousel-img',
      bg: '.carousel-slide.active .carousel-card-bg',
    };
    const q = (s) => document.querySelector(s);
    const sample = (el) => {
      if (!el) return null;
      const st = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const an = el.getAnimations().map((a) => {
        const kf = a.effect && a.effect.getKeyframes ? a.effect.getKeyframes() : [];
        const props = new Set();
        for (const k of kf) for (const p of Object.keys(k)) {
          if (p !== 'offset' && p !== 'computedOffset' && p !== 'easing' && p !== 'composite') props.add(p);
        }
        return (a.animationName || '?') + '[' + [...props].join('+') + ']';
      });
      return { tf: st.transform, op: st.opacity, cls: el.className, x: r.x, y: r.y, w: r.width, h: r.height, an: an };
    };
    const frames = [];
    window.__frameRec = frames;
    let stop = false;
    window.__stopFrameRec = () => { stop = true; };
    const tick = () => {
      if (stop) return;
      const row = { t: performance.now() };
      for (const k of Object.keys(SEL)) row[k] = sample(q(SEL[k]));
      frames.push(row);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return { started: true, hasSlides: document.querySelectorAll('.carousel-slide').length };
  })()`, true);
  console.log('注入记录器:', JSON.stringify(recorder));

  // 触发一次切换 —— 用 photo-jump（action=next 后端不支持）。
  // ★ 必须带 token（页面里没有）；且 photo-jump 不受 pause 限制。
  await sleep(500);
  const curIdx = await evaluate(`(() => {
    const el = document.querySelector('.carousel-slide.active');
    const all = [...document.querySelectorAll('.carousel-slide')];
    return { idx: all.indexOf(el), total: all.length };
  })()`, true);
  const jumpTo = (curIdx.idx + 1) % Math.max(curIdx.total, 1);
  const nextRes = await fetch(`${API}/admin/api/screen/photo-jump?index=${jumpTo}`, {
    method: 'POST', headers: auth,
  }).then((r) => r.json()).catch((e) => ({ err: String(e) }));
  console.log(`切换请求: jump ${curIdx.idx} -> ${jumpTo}`, JSON.stringify(nextRes));
  // 记录覆盖整段过渡 + 余量
  await sleep(TRANSITION_MS + 1500);
  await evaluate('window.__stopFrameRec()');

  const frames = await evaluate('window.__frameRec');
  console.log(`\n=== template=${TEMPLATE} effect=${EFFECT} mask=${MASK} transitionMs=${TRANSITION_MS} ===`);
  console.log(`记录帧数: ${frames.length}`);

  const keys = ['slide', 'card', 'frame', 'img', 'bg'];
  for (const k of keys) {
    const vals = new Set();
    let changed = 0;
    let firstNonNone = null;
    for (let i = 0; i < frames.length; i++) {
      const tf = frames[i][k]?.tf;
      if (tf && tf !== 'none') { firstNonNone = tf; }
      vals.add(tf);
      if (i > 0 && frames[i - 1][k]?.tf !== tf) changed++;
    }
    const xs = frames.map((f) => f[k]?.x).filter((v) => v != null);
    const ws_ = frames.map((f) => f[k]?.w).filter((v) => v != null);
    const anSet = new Set();
    for (const f of frames) for (const a of (f[k]?.an || [])) anSet.add(a);
    console.log(`--- ${k} ---`);
    console.log(`  transform 变化帧数: ${changed}/${frames.length}`);
    console.log(`  transform 取值数: ${vals.size} | 前几个: ${[...vals].slice(0, 5).join(' | ')}`);
    console.log(`  x 范围: ${xs.length ? Math.min(...xs).toFixed(0) + ' ~ ' + Math.max(...xs).toFixed(0) : 'n/a'} | w 范围: ${ws_.length ? Math.min(...ws_).toFixed(0) + ' ~ ' + Math.max(...ws_).toFixed(0) : 'n/a'}`);
    console.log(`  动画: ${anSet.size ? [...anSet].join(', ') : '(无)'}`);
  }

  // ★ 关键判据：相框相对照片的**位移**是否逐帧跟随。
  //   两边都量「几何中心」，且用同一套投影后矩形 —— 相框若与照片同进同退，
  //   两者的中心偏移在整个过渡期间应保持稳定（只差一个静态量：2×环厚的一半）。
  console.log('\n=== 相框 vs 照片：中心相对偏移（每 4 帧抽一条）===');
  const offs = [];
  for (let i = 0; i < frames.length; i += 4) {
    const f = frames[i];
    if (!f.img || !f.bg) continue;
    const icx = f.img.x + f.img.w / 2;
    const icx2 = f.bg.x + f.bg.w / 2;
    const icy = f.img.y + f.img.h / 2;
    const icy2 = f.bg.y + f.bg.h / 2;
    offs.push({ i, dx: +(icx2 - icx).toFixed(1), dy: +(icy2 - icy).toFixed(1), dw: +(f.bg.w - f.img.w).toFixed(1) });
  }
  for (const o of offs) console.log(`  帧${String(o.i).padStart(3)}  Δcx=${String(o.dx).padStart(7)}  Δcy=${String(o.dy).padStart(7)}  Δw=${String(o.dw).padStart(7)}`);
  const dxs = offs.map((o) => o.dx);
  if (dxs.length > 1) {
    const spread = Math.max(...dxs) - Math.min(...dxs);
    console.log(`  Δcx 波动幅度: ${spread.toFixed(1)}px  ${spread > 2 ? '❌ 相框未跟随照片' : '✅ 相框与照片同步'}`);
  }
} catch (e) {
  console.error('探针失败:', e.message);
} finally {
  await cleanup();
}
