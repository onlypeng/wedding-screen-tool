/**
 * 诊断「照片切换动画不连贯」：**页面内逐帧**记录一次切换的整条时间线。
 *
 * 为什么在页面内测：第一版用 CDP 每帧 `Runtime.evaluate` 采样，实测相邻两次采样
 * 间隔 ~650ms（有时 2.6s）——光是这个间隔就说明合成期间主线程/合成器被拖住了，
 * 但也把时间线本身糊掉了。改成页面内 hook `requestAnimationFrame`，一帧一条记录，
 * 跑完再一次性取回，既能看**掉帧**，也能看各层的真实曲线。
 *
 * 判据：
 *   D  掉帧：帧间隔 > 33ms（60fps 的正常间隔约 16.7ms）的帧数占比。
 *   F1 露底空档：某帧「当前张 opacity < 0.85 且上一张已 < 0.15」而遮罩已过半——
 *      画面上会看到只有背景、没有照片的一瞬。
 *   F2 遮罩先于照片：遮罩 is-in 过半时当前张 opacity 还 < 0.35（背景先换、照片后到）。
 *   F3 照片先于遮罩：当前张 opacity 已过半而遮罩 is-in < 0.15。
 *
 * 用法：node web/scripts/diagnose-photo-switch.mjs   （需 8899 后端 + 3000 前端）
 *      USE_GPU=1 ...   带上 GPU 跑（默认 --disable-gpu，会放大滤镜开销）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9261;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const TRANSITION_MS = Number(process.env.TRANSITION_MS || 1200);
const EFFECTS = (process.env.EFFECTS || 'slide,fade').split(',');
const MASK = process.env.MASK || 'blur';
const USE_GPU = process.env.USE_GPU === '1';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (s, n) => String(s).padEnd(n, ' ');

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
// 诊断会改一堆展示配置，先记下原值，跑完还原（免得把现场留在诊断态）
const pub0 = await (await fetch(`${API}/config/public`)).json().catch(() => null);
const screen0 = pub0?.data?.screen ?? {};
async function restore() {
  await setCfg({
    template: screen0.template || 'full',
    effect: screen0.effect || 'fade',
    fit: screen0.fit || 'auto',
    mask: screen0.mask || 'blur',
    maskOpacity: typeof screen0.maskOpacity === 'number' ? screen0.maskOpacity : 60,
    maskColor: screen0.maskColor || '#101018',
    transitionMs: typeof screen0.transitionMs === 'number' ? screen0.transitionMs : 1000,
    intervalSeconds: screen0.intervalSeconds || 5,
  }).catch(() => undefined);
  console.log('\n已还原原有配置');
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-sw-'));
const flags = [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
];
if (!USE_GPU) flags.splice(1, 0, '--disable-gpu');
const edge = spawn(EDGE, flags, { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

/** 页面内逐帧记录器：挂在 rAF 上，最多记 FRAMES 帧后停 */
const RECORDER = `(() => {
  const FRAMES = 240;
  const rec = [];
  let n = 0;
  const num = (el, p) => (el ? +parseFloat(getComputedStyle(el)[p]).toFixed(3) : null);
  const tx = (el) => {
    if (!el) return null;
    const t = getComputedStyle(el).transform;
    if (!t || t === 'none') return 0;
    const m = t.match(/matrix3?d?\\((.+)\\)/);
    if (!m) return 0;
    const parts = m[1].split(',').map((x) => parseFloat(x));
    return Math.round(parts.length > 6 ? parts[12] : parts[4]);
  };
  window.__rec = rec;
  const t0 = performance.now();
  let last = t0;
  const tick = () => {
    const now = performance.now();
    const root = document.querySelector('.screen-carousel');
    const act = root && root.querySelector('.carousel-slide.active');
    const lv = root && root.querySelector('.carousel-slide.leaving');
    const bin = root && root.querySelector('.carousel-bed-item.is-in');
    const bout = root && root.querySelector('.carousel-bed-item.is-out');
    rec.push({
      t: Math.round(now - t0),
      dt: Math.round(now - last),
      fx: act ? ([...act.classList].find((c) => c.startsWith('fx-')) || '') : '',
      aOp: num(act, 'opacity'), aTx: tx(act),
      lvOp: num(lv, 'opacity'),
      inOp: num(bin, 'opacity'), outOp: num(bout, 'opacity'),
    });
    last = now;
    n += 1;
    if (n < FRAMES) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  return true;
})()`;

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* wait */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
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
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
  for (let i = 0; i < 40; i += 1) {
    await sleep(400);
    if (await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide.active .carousel-img'))`)) break;
  }

  console.log(`GPU=${USE_GPU ? '开' : '关（--disable-gpu，滤镜开销会被放大）'} · transitionMs=${TRANSITION_MS}`);
  for (const eff of EFFECTS) {
    // 先暂停轮播，保证时间线里只有「跳张」这一次切换
    await fetch(`${API}/admin/api/screen/photo-ctrl?action=pause`, { method: 'POST', headers: auth }).catch(() => undefined);
    await setCfg({ effect: eff, template: 'frame', fit: 'contain', mask: MASK, transitionMs: TRANSITION_MS, intervalSeconds: 60 });
    await sleep(900);
    await ev(RECORDER);
    await sleep(120);
    const idx = Math.floor(Math.random() * 20) + 1;
    await fetch(`${API}/admin/api/screen/photo-jump?index=${idx}`, { method: 'POST', headers: auth });
    await sleep(4500);
    const rec = (await ev(`window.__rec || []`)) || [];
    // 只看跳张之后那段：第一条出现 leaving 或 入场类变化的帧
    const start = rec.findIndex((r) => r.lvOp !== null && r.lvOp > 0.9);
    const seg = start >= 0 ? rec.slice(Math.max(0, start - 1)) : rec;
    const dts = seg.slice(1).map((r) => r.dt);
    const slow = dts.filter((d) => d > 33).length;
    const worst = dts.length ? Math.max(...dts) : 0;
    const avg = dts.length ? Math.round(dts.reduce((a, b) => a + b, 0) / dts.length) : 0;

    console.log(`\n============ effect=${eff} ============`);
    console.log(`  帧数 ${seg.length} · 帧间隔 平均 ${avg}ms / 最差 ${worst}ms · >33ms 的帧 ${slow} 个（占 ${dts.length ? Math.round((slow / dts.length) * 100) : 0}%）`);
    console.log(`  ${pad('t', 6)}${pad('dt', 5)}${pad('当前fx', 15)}${pad('当前op', 9)}${pad('当前tx', 9)}${pad('上op', 8)}${pad('遮罩in', 8)}遮罩out`);
    // 打印：前 12 帧 + 每 4 帧取一帧，避免刷屏
    seg.forEach((r, i) => {
      if (i < 12 || i % 4 === 0 || i === seg.length - 1) {
        console.log(`  ${pad(r.t, 6)}${pad(r.dt, 5)}${pad(r.fx || '—', 15)}${pad(r.aOp, 9)}${pad(r.aTx, 9)}${pad(r.lvOp ?? '—', 8)}${pad(r.inOp ?? '—', 8)}${r.outOp ?? '—'}`);
      }
    });
    const anim = seg.filter((r) => r.aOp !== null);
    // 「露底」= 照片层的**合力**不够实：交叉淡变时 0.85/0.15 是正常的（合起来仍是 1），
    // 真正要看的是「当前张 + 上一张」的总覆盖 < 0.9，那才会看见遮罩/背景透上来。
    const f1 = anim.some((r) => r.aOp + (r.lvOp ?? 0) < 0.9);
    // F2/F3 只在**入场本身带淡入**（当前张中途出现过半透明）时才有意义：
    // 滑入类是实心推挤（全程 opacity 1），照片先出现本就是设计意图，不该报。
    const entryTranslucent = anim.some((r) => r.aOp < 0.9);
    const f2 = entryTranslucent && anim.some((r) => (r.inOp ?? 0) > 0.5 && r.aOp < 0.35);
    const f3 = entryTranslucent && anim.some((r) => r.aOp > 0.5 && r.aOp < 1 && r.inOp !== null && r.inOp < 0.15);
    console.log(`  → D 掉帧：${slow === 0 ? '无 ✓' : `${slow} 帧 ✗`} · F1 露底空档：${f1 ? '有 ✗' : '无 ✓'} · ` +
      `入场淡入：${entryTranslucent ? '有（F2/F3 适用）' : '无（实心推挤，F2/F3 不适用）'}` +
      (entryTranslucent ? ` · F2 遮罩先于照片：${f2 ? '有 ✗' : '无 ✓'} · F3 照片先于遮罩：${f3 ? '有 ✗' : '无 ✓'}` : ''));
  }
  await fetch(`${API}/admin/api/screen/photo-ctrl?action=resume`, { method: 'POST', headers: auth }).catch(() => undefined);
  await restore();
} finally {
  killTree(edge.pid);
}
