/**
 * 探针 B：cube 过渡期间，逐帧记录「照片中心 / 相框中心 / 两者半宽」，
 * 直接回答「相框有没有跟照片同一个 3D 变换」。
 *
 * 判据：稳态（过渡前后）Δw 应等于 2×环厚；过渡中若 Δw 显著偏离该值，
 *       说明相框没有参与照片的同一次 3D 透视变换（框没跟照片一起转）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.PROBE_PORT || 9272);
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const TEMPLATE = process.env.TEMPLATE || 'film';
const EFFECT = process.env.EFFECT || 'cube';
const TRANSITION_MS = Number(process.env.TRANSITION_MS || 1400);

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

await setCfg({ template: TEMPLATE, effect: EFFECT, transitionMs: TRANSITION_MS, mask: 'off' });

const profile = mkdtempSync(path.join(tmpdir(), 'edge-probeB-'));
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

  await evaluate(`(() => {
    const F = [];
    window.__F = F;
    let stop = false;
    window.__stop = () => { stop = true; };
    const q = (s) => document.querySelector(s);
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { cx: r.x + r.width / 2, cy: r.y + r.height / 2, w: r.width, h: r.height }; };
    const tick = () => {
      if (stop) return;
      const img = box(q('.carousel-slide.active .carousel-img'));
      const bg = box(q('.carousel-slide.active .carousel-card-bg'));
      if (img && bg) F.push({ t: performance.now(), icx: img.cx, icw: img.w, bcx: bg.cx, bw: bg.w, dcx: bg.cx - img.cx, dw: bg.w - img.w });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return true;
  })()`, true);

  await sleep(400);
  const idx = await evaluate(`(() => { const all=[...document.querySelectorAll('.carousel-slide')]; return { i: all.indexOf(document.querySelector('.carousel-slide.active')), n: all.length }; })()`, true);
  const jumpTo = (idx.i + 1) % Math.max(idx.n, 1);
  const r = await fetch(`${API}/admin/api/screen/photo-jump?index=${jumpTo}`, { method: 'POST', headers: auth }).then((x) => x.json());
  console.log(`切换到第 ${jumpTo} 张:`, JSON.stringify(r));
  await sleep(TRANSITION_MS + 1200);
  await evaluate('window.__stop()');

  const F = await evaluate('window.__F');
  console.log(`\n=== template=${TEMPLATE} effect=${EFFECT} ===`);
  console.log('帧   照片cx   照片w   相框cx   相框w   Δcx     Δw');
  const dws = [];
  for (let i = 0; i < F.length; i += 3) {
    const f = F[i];
    dws.push(f.dw);
    console.log(`${String(i).padStart(3)} ${f.icx.toFixed(0).padStart(7)} ${f.icw.toFixed(0).padStart(7)} ${f.bcx.toFixed(0).padStart(7)} ${f.bw.toFixed(0).padStart(7)} ${f.dcx.toFixed(1).padStart(7)} ${f.dw.toFixed(1).padStart(7)}`);
  }
  const steady = F[0]?.dw ?? 0;
  const w0 = Math.min(...dws), w1 = Math.max(...dws);
  console.log(`\nΔw 稳态=${steady.toFixed(1)}  波动范围=${w0.toFixed(1)} ~ ${w1.toFixed(1)}`);
  console.log(`Δw 偏离稳态最大量: ${Math.max(Math.abs(w0 - steady), Math.abs(w1 - steady)).toFixed(1)}px`);
} catch (e) {
  console.error('探针失败:', e.message);
} finally {
  await cleanup();
}
