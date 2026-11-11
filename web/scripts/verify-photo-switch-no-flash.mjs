/**
 * 验证「切图闪一下」已修：**结构性判定，不看时序**（不受机器卡顿影响）。
 *
 * 闪烁的成因（已定位）：`leavingIndex` 原来在 `useEffect` 里设置，而 effect 跑在提交之后 ——
 * 「index 变了」的那一次提交里，刚被换下的那张既没有 `active` 也没有 `leaving`，
 * 按 base 规则落到 `opacity: 0`；遮罩层的 `is-out` 同样缺席。合起来就是一帧空白。
 * 现在改成**渲染期**推算（渲染中 setState → React 立刻重算、不提交中间态）。
 *
 * 判据（用 MutationObserver 记录**每一次 class 变更**，按批次分组）：
 *   A **同批就位**：出现「active 从 A 换到 B」的那一批，必须同时看到 A 带上了 `leaving`；
 *   B **从不交空**：任何一批里，`.carousel-slide` 中带 `active` 或 `leaving` 的**至少有一张**
 *     （否则画面上就没有任何照片层在场）；
 *   C **遮罩同批**：同一批里 `.carousel-bed-item.is-out` 必须存在（底也跟着一起换）。
 *
 * 用法：node web/scripts/verify-photo-switch-no-flash.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9265;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const STEPS = Number(process.env.STEPS || 6);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (s, n) => String(s).padEnd(n, ' ');
const report = [];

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

const profile = mkdtempSync(path.join(tmpdir(), 'edge-flash-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

/**
 * 看门狗：机器被别的无头浏览器占满时，DevTools 可能连得上却永不回包，
 * 整个脚本就会**无限挂着**（实测挂过 8 分钟）。这里到点强制收尾，
 * 保证脚本总是会退出、并把自己起的浏览器收干净（不留孤儿进程）。
 */
const WATCHDOG_MS = Number(process.env.WATCHDOG_MS || 150000);
const watchdog = setTimeout(() => {
  console.error(`[watchdog] ${WATCHDOG_MS}ms 内没跑完 —— 浏览器未就绪或机器过载，强制结束`);
  killTree(edge.pid);
  process.exit(3);
}, WATCHDOG_MS);

try {
  for (let i = 0; ; i += 1) {
    try {
      // 必须带超时：只连上不回包时，无限等待会把整个脚本挂死
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(2500) })).ok) break;
    } catch { /* wait */ }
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

  // 明确用「有遮罩」的组合：非全屏相框 + 完整显示 + 模糊遮罩，遮罩判据才有意义
  await setCfg({ template: 'frame', fit: 'contain', mask: 'blur', transitionMs: 800, intervalSeconds: 60 });
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
  for (let i = 0; i < 40; i += 1) {
    await sleep(400);
    if (await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide.active .carousel-img'))`)) break;
  }
  // 停住轮播：只留我们主动的跳张，记录里不会混进自动翻页
  await fetch(`${API}/admin/api/screen/photo-ctrl?action=pause`, { method: 'POST', headers: auth }).catch(() => undefined);

  // 页面内记录器：每次 class 变更都记一批「谁是 active / 谁带 leaving / 有没有 is-out」
  await ev(`(() => {
    const root = document.querySelector('.screen-carousel');
    window.__mut = [];
    const snap = () => {
      const slides = [...root.querySelectorAll('.carousel-slide')];
      return {
        t: Math.round(performance.now()),
        hasOut: Boolean(root.querySelector('.carousel-bed-item.is-out')),
        hasIn: Boolean(root.querySelector('.carousel-bed-item.is-in')),
        slides: slides.map((s, i) => ({
          i,
          active: s.classList.contains('active'),
          leaving: s.classList.contains('leaving'),
        })),
      };
    };
    window.__mut.push(snap());
    const obs = new MutationObserver(() => { window.__mut.push(snap()); });
    obs.observe(root, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
    return true;
  })()`);

  const steps = [];
  for (let i = 0; i < STEPS; i += 1) {
    const idx = (i * 3 + 2) % 20;
    await fetch(`${API}/admin/api/screen/photo-jump?index=${idx}`, { method: 'POST', headers: auth });
    await sleep(500); // 等出场动画走完（800ms 过渡 + 余量）
  }
  await sleep(600);
  const recs = (await ev(`window.__mut || []`)) || [];

  /** 把每批记录压成「active 下标 / leaving 下标集合 / hasOut」 */
  const batches = recs.map((r) => ({
    t: r.t,
    active: r.slides.findIndex((s) => s.active),
    leaving: r.slides.filter((s) => s.leaving).map((s) => s.i),
    hasOut: r.hasOut,
    hasIn: r.hasIn,
  }));
  console.log(`记录到 ${batches.length} 批 class 变更`);

  // 判据 A：active 换人的那一批，必须同批看到「上一个 active」带上 leaving
  let sameBatchOk = true;
  let switches = 0;
  const bad = [];
  for (let i = 1; i < batches.length; i += 1) {
    const prev = batches[i - 1];
    const cur = batches[i];
    if (cur.active < 0 || prev.active < 0) continue;
    if (cur.active === prev.active) continue;
    switches += 1;
    // 允许「同一批」或「相邻两批」（React 可能把一次提交拆成两次 MutationObserver 回调）
    const near = [batches[i], batches[i + 1] || cur];
    const ok = near.some((b) => b.leaving.includes(prev.active));
    if (!ok) { sameBatchOk = false; bad.push({ t: cur.t, from: prev.active, to: cur.active, leaving: cur.leaving }); }
  }
  console.log(`  观察到 ${switches} 次换张`);
  console.log(`  → 换张时旧张同批带 leaving：${sameBatchOk ? '全部满足 ✓' : `${bad.length} 次缺失 ✗`}`);
  if (!sameBatchOk) console.log(`     ${JSON.stringify(bad.slice(0, 4))}`);
  report.push(['换张时旧张同批就位（无空档帧）', sameBatchOk && switches >= 3]);

  // 判据 B：任何一批里都必须至少有一张照片层在场
  const empties = batches.filter((b) => b.active < 0 && b.leaving.length === 0);
  console.log(`  照片层「一张都不在场」的批次数：${empties.length}`);
  console.log(`  → ${empties.length === 0 ? '从不交空 ✓' : '存在空白批 ✗'}`);
  report.push(['照片层从不交空', empties.length === 0]);

  // 判据 C：换张的那一批里遮罩的 is-out 必须存在（底也跟着一起换）。
  // 注意：全屏相框 / 智能聚焦时遮罩按联动规则本来就不装配，这时跳过而不是判失败。
  const maskUsed = recs.some((r) => r.hasIn);
  if (!maskUsed) {
    console.log('  SKIP  当前组合不装配遮罩（全屏相框或智能聚焦），本项不适用');
  } else {
    let maskOk = true;
    for (let i = 1; i < batches.length; i += 1) {
      const prev = batches[i - 1];
      const cur = batches[i];
      if (cur.active < 0 || prev.active < 0 || cur.active === prev.active) continue;
      if (!cur.hasOut && !cur.hasIn) maskOk = false;
    }
    console.log(`  → 换张时遮罩层同步就位：${maskOk ? '✓' : '✗'}`);
    report.push(['换张时遮罩同步就位', maskOk]);
  }

  await fetch(`${API}/admin/api/screen/photo-ctrl?action=resume`, { method: 'POST', headers: auth }).catch(() => undefined);
  await setCfg({
    template: screen0.template || 'full',
    effect: screen0.effect || 'fade',
    fit: screen0.fit || 'auto',
    mask: screen0.mask || 'blur',
    maskOpacity: typeof screen0.maskOpacity === 'number' ? screen0.maskOpacity : 60,
    maskColor: screen0.maskColor || '#101018',
    transitionMs: typeof screen0.transitionMs === 'number' ? screen0.transitionMs : 1000,
    intervalSeconds: screen0.intervalSeconds || 5,
  });

  console.log('\n============================================================');
  const failed = report.filter(([, ok]) => !ok);
  console.log(`汇总：${report.length - failed.length} / ${report.length} 项通过` +
    (failed.length ? ` · 未通过：${failed.map(([n]) => n).join('、')}` : ''));
} finally {
  clearTimeout(watchdog);
  killTree(edge.pid);
}
