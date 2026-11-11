/**
 * 背景动效的**逐帧开销**探针（页面内 hook rAF，不用 CDP 轮询 —— 会糊掉时间线）。
 *
 * 回答的问题：「换背景样式，帧率差多少」「优化后有没有变快」。
 *
 * 量法：
 *   1. 页面内注入 rAF 采样器，记录连续帧间隔；
 *   2. 每帧同时读**合成层数**代理指标：`document.getAnimations().length`（在跑的动画数）；
 *   3. 同一次运行里依次切到若干样式（含 `none` 空场作对照），各采 2.5s；
 *   4. 报告 p50 / p95 / 掉帧率（>33ms）与在跑动画数。
 *
 * 判据（本项目的硬规律：「模糊半径与大屏流畅度近似线性」）：
 *   - 背景样式之间的 p95 差距应当很小（背景是常驻层，不该影响切换）；
 *   - 优化前后对比看 `p95` 与「%long」是否下降。
 *
 * 用法：node web/scripts/probe-bg-perf.mjs [tag]
 *      KINDS=none,aurora,petals,snow  自定义体检对象
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const tag = process.argv[2] || 'run';
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9281;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const KINDS = (process.env.KINDS || 'none,aurora,petals,snow,confetti').split(',');
const SAMPLE_MS = Number(process.env.SAMPLE_MS || 2500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (s, n) => String(s).padEnd(n, ' ');

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) { console.log('SKIP 拿不到 token'); process.exit(2); }
const auth = { Authorization: `Bearer ${token}` };
const postJson = (p, body) => fetch(`${API}${p}`, {
  method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
}).then((r) => r.json());
const post = (p) => fetch(`${API}${p}`, { method: 'POST', headers: auth }).then((r) => r.json());

const origin = await (await fetch(`${API}/admin/api/setting/public`, { headers: auth })).json();

const profile = mkdtempSync(path.join(tmpdir(), 'edge-bgperf-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
const watchdog = setTimeout(() => { console.log('!! watchdog'); killTree(edge.pid); process.exit(3); }, 300000);
watchdog.unref?.();

const rows = [];
try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page').webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const send = (method, params = {}, sid) => new Promise((resolve, reject) => {
    const mid = ++id; pending.set(mid, { resolve, reject });
    const p = { id: mid, method, params }; if (sid) p.sessionId = sid; ws.send(JSON.stringify(p));
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  // 先藏照片墙：照片切换本身的开销会污染背景的读数
  await post('/admin/api/screen/photo-ctrl?action=pause');
  await post('/admin/api/screen/photo-ctrl?action=hide');

  for (const kind of KINDS) {
    await postJson('/admin/api/setting/public', { screen: { background: kind } });
    await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
    // 等目标样式装配（同 shot-fx：不能固定 sleep，SSR 首帧是 stars 兜底）
    const want = kind === 'stars' ? 'stars' : kind;
    for (let i = 0; i < 60; i += 1) {
      await sleep(400);
      const got = await ev(`(() => {
        if (${JSON.stringify(kind)} === 'stars') return document.querySelector('.stars-canvas') ? 'stars' : null;
        if (${JSON.stringify(kind)} === 'none') return document.querySelector('.bgfx-none') ? 'none' : null;
        const r = document.querySelector('[data-bg-kind]');
        return r ? r.dataset.bgKind : null;
      })()`);
      if (got === want) break;
    }
    await sleep(900);

    // 页面内 hook rAF：采样 SAMPLE_MS，记录帧间隔与在跑动画数
    const res = await ev(`(async () => {
      const gaps = [];
      const anims = [];
      let last = performance.now();
      const t0 = last;
      return await new Promise((done) => {
        const tick = () => {
          const now = performance.now();
          gaps.push(now - last);
          last = now;
          try { anims.push(document.getAnimations().length); } catch (e) { anims.push(-1); }
          if (now - t0 < ${SAMPLE_MS}) requestAnimationFrame(tick);
          else done({ gaps: gaps.slice(1), anims });
        };
        requestAnimationFrame(tick);
      });
    })()`);
    if (res?.__err) { console.log(kind, '采样失败', res.__err); continue; }
    const gaps = res.gaps.filter((g) => g > 0).sort((a, b) => a - b);
    const q = (p) => (gaps.length ? gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * p))] : NaN);
    const long = gaps.filter((g) => g > 33).length;
    const animMax = res.anims.length ? Math.max(...res.anims) : -1;
    const animAvg = res.anims.length ? res.anims.reduce((a, b) => a + b, 0) / res.anims.length : -1;
    rows.push({ kind, n: gaps.length, p50: q(0.5), p95: q(0.95), long, pct: (long / gaps.length) * 100, animMax, animAvg });
    console.log(
      `${pad(kind, 10)} 帧数 ${pad(gaps.length, 4)} p50 ${pad(q(0.5).toFixed(1), 7)} p95 ${pad(q(0.95).toFixed(1), 7)} ` +
      `掉帧(${'>'}33ms) ${pad(String(long), 3)} (${pad((long / gaps.length * 100).toFixed(1), 5)}%)  在跑动画 max ${pad(String(animMax), 4)} avg ${animAvg.toFixed(1)}`,
    );
  }
  console.log(`\n[${tag}] 已拍摄 ${rows.length} 种背景`);
} catch (e) {
  console.error('脚本异常：', e);
  process.exitCode = 3;
} finally {
  clearTimeout(watchdog);
  try {
    await postJson('/admin/api/setting/public', { screen: { background: origin?.data?.override?.screen?.background ?? 'stars' } });
    await post('/admin/api/screen/photo-ctrl?action=show');
    await post('/admin/api/screen/photo-ctrl?action=resume');
    console.log('已还原背景与照片墙');
  } catch { /* ignore */ }
  killTree(edge.pid);
}
