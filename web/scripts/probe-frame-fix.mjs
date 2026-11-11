/**
 * candidate-fix 实验：把 `.carousel-card-bg` 的居中原语从 `transform: translate(-50%,-50%)`
 * 换成「不占 transform」的写法（left/top 用 calc 手动偏移 + margin），
 * 看 cube 过渡期间相框的中心是否与照片同进同退。
 *
 * 在真实页面里注入 <style> 覆盖，不改源码。跑完自动移除。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.PROBE_PORT || 9273);
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const EFFECT = process.env.EFFECT || 'cube';
const TRANSITION_MS = Number(process.env.TRANSITION_MS || 1400);
// FIX=1 → 注入候选修复；FIX=0 → 对照组
const FIX = process.env.FIX === '1';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) { console.log('SKIP 拿不到 token'); process.exit(2); }
const auth = { Authorization: `Bearer ${token}` };
const setCfg = (patch) => fetch(`${API}/admin/api/setting/public`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...auth },
  body: JSON.stringify({ screen: patch }),
});
const pub0 = await (await fetch(`${API}/config/public`)).json().catch(() => null);
const s0 = pub0?.data?.screen ?? {};
const restore = () => setCfg({
  template: s0.template || 'full', effect: s0.effect || 'fade', fit: s0.fit || 'contain',
  mask: s0.mask || 'blur', maskOpacity: s0.maskOpacity ?? 60, maskColor: s0.maskColor || '#101018',
  transitionMs: s0.transitionMs ?? 1000,
}).catch(() => undefined);

await setCfg({ template: 'film', effect: EFFECT, transitionMs: TRANSITION_MS, mask: 'off' });

const profile = mkdtempSync(path.join(tmpdir(), 'edge-fix-'));
const edge = spawn(EDGE, ['--headless=new', '--no-first-run', '--no-default-browser-check',
  '--disable-gpu', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=1920,1080', 'about:blank'], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
const watchdog = setTimeout(() => { killTree(edge.pid); process.exit(3); }, 100000);
let ws;
const cleanup = async () => {
  clearTimeout(watchdog);
  await fetch(`${API}/admin/api/screen/photo-ctrl?action=resume`, { method: 'POST', headers: auth }).catch(() => undefined);
  await restore();
  try { ws?.close(); } catch { /* ignore */ }
  try { killTree(edge.pid); } catch { /* ignore */ }
};

// 关键假设：`--frame-w/h` 目前是从 img.getBoundingClientRect() 量的，
// 而 rect **含 transform 投影** —— 过渡期间照片被 3D 旋转，量到的是扭曲值，
// 写进相框尺寸后又被父层同一个 3D 变换二次作用 ⇒ 相框飞出去。
// 候选修复：改量「不含 transform 的布局尺寸」offsetWidth/offsetHeight。
const FIX_CSS = ''; // 本实验只跑 JS 侧验证，不注入 CSS

const APPLY_JS_FIX = process.env.JSFIX === '1';
const JS_FIX_CODE = `(() => {
  const root = document.querySelector('.screen-carousel');
  if (!root) return { ok: false };
  const orig = root.style.setProperty.bind(root.style);
  root.__origSetProp = orig;
  root.style.setProperty = function (k, v) {
    if (k === '--frame-w' || k === '--frame-h') {
      const img = root.querySelector('.carousel-slide.active .carousel-img');
      if (img) {
        const px = k === '--frame-w' ? img.offsetWidth : img.offsetHeight;
        if (px > 0) return orig(k, px + 'px');
      }
    }
    return orig(k, v);
  };
  return { ok: true };
})()`;

try {
  let target = null;
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(1500) })).json();
      target = list.find((t) => t.type === 'page');
      if (target) break;
    } catch { /* retry */ }
    await sleep(300);
  }
  if (!target) throw new Error('DevTools 未就绪');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let msgId = 0; const pending = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise((resolve) => { const id = ++msgId; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })); });
  const evaluate = async (expr, awaitPromise = false) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise, returnByValue: true });
    const ex = r.result?.exceptionDetails;
    if (ex) throw new Error(ex.text + ' :: ' + (ex.exception?.description || ''));
    return r.result?.result?.value;
  };

  await send('Runtime.enable'); await send('Page.enable');
  await fetch(`${API}/admin/api/screen/photo-ctrl?action=pause`, { method: 'POST', headers: auth }).catch(() => undefined);
  await sleep(800);
  await send('Page.navigate', { url: `${WEB}/screen` });
  await sleep(5000);

  if (APPLY_JS_FIX) {
    const applied = await evaluate(JS_FIX_CODE, true);
    console.log('注入 JS 修复（--frame-w/h 改量 offsetWidth/Height）:', JSON.stringify(applied));
  } else {
    console.log('对照组（不注入修复）');
  }
  if (FIX_CSS) {
    const applied = await evaluate(`(() => {
      const s = document.createElement('style');
      s.id = 'candidate-fix';
      s.textContent = ${JSON.stringify(FIX_CSS)};
      document.head.appendChild(s);
      const bg = document.querySelector('.carousel-slide.active .carousel-card-bg');
      const st = bg ? getComputedStyle(bg) : null;
      return { injected: true, tf: st ? st.transform : null };
    })()`, true);
    console.log('注入候选 CSS:', JSON.stringify(applied));
  }

  await evaluate(`(() => {
    const F = []; window.__F = F; let stop = false; window.__stop = () => { stop = true; };
    const q = (s) => document.querySelector(s);
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { cx: r.x + r.width / 2, w: r.width }; };
    const tick = () => {
      if (stop) return;
      const img = box(q('.carousel-slide.active .carousel-img'));
      const bg = box(q('.carousel-slide.active .carousel-card-bg'));
      if (img && bg && img.w > 50) F.push({ icx: img.cx, icw: img.w, bcx: bg.cx, bw: bg.w, dcx: bg.cx - img.cx, dw: bg.w - img.w });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick); return true;
  })()`, true);

  await sleep(400);
  const idx = await evaluate(`(() => { const all=[...document.querySelectorAll('.carousel-slide')]; return { i: all.indexOf(document.querySelector('.carousel-slide.active')), n: all.length }; })()`, true);
  const jumpTo = (idx.i + 1) % Math.max(idx.n, 1);
  await fetch(`${API}/admin/api/screen/photo-jump?index=${jumpTo}`, { method: 'POST', headers: auth }).then((x) => x.json());
  await sleep(TRANSITION_MS + 1200);
  await evaluate('window.__stop()');

  const F = await evaluate('window.__F');
  console.log(`\n=== ${FIX ? '候选修复' : '对照组'} effect=${EFFECT} 有效帧=${F.length} ===`);
  const dcxs = F.map((f) => f.dcx);
  const dws = F.map((f) => f.dw);
  console.log(`Δcx 范围: ${Math.min(...dcxs).toFixed(1)} ~ ${Math.max(...dcxs).toFixed(1)}  (极差 ${(Math.max(...dcxs) - Math.min(...dcxs)).toFixed(1)}px)`);
  console.log(`Δw  范围: ${Math.min(...dws).toFixed(1)} ~ ${Math.max(...dws).toFixed(1)}  (极差 ${(Math.max(...dws) - Math.min(...dws)).toFixed(1)}px)`);
  const last = F[F.length - 1];
  console.log(`末帧 Δw(应≈2×环厚): ${last.dw.toFixed(1)}`);
  // 打印前 25 帧便于看曲线
  console.log('\n帧  Δcx    Δw');
  for (let i = 0; i < Math.min(F.length, 30); i += 2) {
    console.log(`${String(i).padStart(3)} ${F[i].dcx.toFixed(1).padStart(7)} ${F[i].dw.toFixed(1).padStart(8)}`);
  }
} catch (e) {
  console.error('实验失败:', e.message);
} finally {
  await cleanup();
}
