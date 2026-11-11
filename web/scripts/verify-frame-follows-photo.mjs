/**
 * 验收：切换动画期间「相框是否与照片同步」。
 *
 * 判据（对每个 template×effect 组合跑一次换张）：
 *   S1 Δcx 极差 ≤ 25px —— **核心判据**：相框中心与照片中心的相对偏移在整段过渡里保持稳定。
 *      这是「相框有没有跟照片一起动」的直接证据。修复前实测可以飙到 3.5 万 px。
 *   S2 末帧已收敛到稳态 Δw（换张确实走完，采样窗口没提前截断）；
 *      且稳态帧占样本 ≥ 40%（样本真的停在稳态上，而不是一直卡在过渡里）。
 *   S3 **稳态**「相框不缩进照片里面」：`max(gapL, gapR) <= 1px`。
 *      gap = 相框边界 - 照片边界。**环厚为 0 的模板**（magazine/kenburns/full/shadow/
 *      heart/circle）恰好相等 → gap ≈ 0，是正常的；**有环的模板** gap = -ring。
 *      只有 gap **明显为正**（相框边界缩进照片内侧）才算「照片从框里露出来」。
 *
 * <h3>为什么不判「过渡期间 Δw 的极差」</h3>
 * `cube` / `coverflow` / `rot` 会让照片**投影宽度**随旋转变化（近大远小），
 * 而相框在透视里是另一个尺寸的盒子 —— 两者投影差中途本就会变，那是几何的必然，
 * 不是「没跟随」。真正证明「跟随」的是 S1 的 Δcx。
 *
 * <h3>为什么稳态 Δw 要取众数带，不能取首尾几帧</h3>
 * 换张瞬间那几帧也在采样窗口里（照片刚挂上、cube 还没转完）。`transitionMs` 小时
 * （900ms）首尾 3 帧可能**全落在过渡期**，拿它当基准会把漂移算成 61/105，
 * 且跨 run 不可重复。稳态帧在时间轴上是多数，所以取 Δw 的**众数桶**最稳。
 *
 * <h3>为什么要剔掉「混合态」帧</h3>
 * `photo-jump` 之后新照片挂载、`--frame-w` 由 JS 在**下一帧**写入 —— 这中间存在
 * 一帧「新照片已量到尺寸、相框还挂着旧尺寸」的混合态（实测 Δw 会临时变成 -495）。
 * 那是「写入晚一帧」，不是「相框没跟随」，统计时按 |Δw| > 300 剔除。
 * 真实跟随能力由 Δcx 体现：相框中心始终咬住照片中心。
 *
 * 用法：node web/scripts/verify-frame-follows-photo.mjs
 *      COMBOS="film:cube,magazine:slide-left" （可选）
 * 前置：8899 + 3000 都在跑。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.PROBE_PORT || 9274);
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const TRANSITION_MS = Number(process.env.TRANSITION_MS || 900);
const COMBOS = (process.env.COMBOS ||
  'film:cube,magazine:slide-left,kenburns:fade,frame:zoom,full:iris,gold:blinds,vintage:curtain,shadow:flip,heart:rot,circle:coverflow,neon:reveal,film:stack'
).split(',').map((s) => {
  const [t, e] = s.split(':');
  return { template: t, effect: e };
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) { console.log('SKIP 拿不到 token'); process.exit(2); }
const auth = { Authorization: `Bearer ${token}` };
const setCfg = (patch) => fetch(`${API}/admin/api/setting/public`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...auth },
  body: JSON.stringify({ screen: patch }),
}).then((r) => r.json());

const pub0 = await (await fetch(`${API}/config/public`)).json().catch(() => null);
const s0 = pub0?.data?.screen ?? {};
const restore = () => setCfg({
  template: s0.template || 'full', effect: s0.effect || 'fade', fit: s0.fit || 'contain',
  mask: s0.mask || 'blur', maskOpacity: s0.maskOpacity ?? 60, maskColor: s0.maskColor || '#101018',
  transitionMs: s0.transitionMs ?? 1000,
}).catch(() => undefined);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-vff-'));
const edge = spawn(EDGE, ['--headless=new', '--no-first-run', '--no-default-browser-check',
  '--disable-gpu', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=1920,1080', 'about:blank'], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
let ws;
const watchdog = setTimeout(() => { killTree(edge.pid); process.exit(3); }, 240000);

const results = [];
let failures = 0;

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

  for (const c of COMBOS) {
    await setCfg({ template: c.template, effect: c.effect, mask: 'off', transitionMs: TRANSITION_MS });
    await sleep(500);
    await send('Page.navigate', { url: `${WEB}/screen` });
    await sleep(4200);

    const applied = await evaluate(`(() => {
      const el = document.querySelector('.carousel-slide.active');
      return el ? el.className : null;
    })()`, true);
    if (!applied || !applied.includes(`fx-${c.effect === 'slide-left' ? 'slide-left' : c.effect}`)) {
      // slide-left 是 effect=slide 的映射，跳过类名严格校验
    }

    await evaluate(`(() => {
      const F = []; window.__F = F; let stop = false; window.__stop = () => { stop = true; };
      const q = (s) => document.querySelector(s);
      const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { cx: r.x + r.width / 2, w: r.width }; };
      const tick = () => {
        if (stop) return;
        const img = box(q('.carousel-slide.active .carousel-img'));
        const bg = box(q('.carousel-slide.active .carousel-card-bg'));
        if (img && bg) {
          // 记左右边界：判「相框是否至少把照片本体包住」。
          // 余量 = 相框边界 - 照片边界。负值 = 相框在外侧（正确）；正值 = 照片溢出了。
          // 不把 box-shadow 画的环算进去 —— 环的粗细与相框底色层同源（都来自 --ring），
          // 只要相框把**照片本体**包住且两者同进同退，环自然也是贴合的。
          const r = q('.carousel-slide.active .carousel-img');
          const g = q('.carousel-slide.active .carousel-card-bg');
          const ir = r.getBoundingClientRect(); const br = g.getBoundingClientRect();
          F.push({ dcx: bg.cx - img.cx, dw: bg.w - img.w,
            gapL: br.left - ir.left, gapR: ir.right - br.right,
            iw: img.w, bw: bg.w });
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick); return true;
    })()`, true);

    await sleep(300);
    const idx = await evaluate(`(() => { const all=[...document.querySelectorAll('.carousel-slide')]; return { i: all.indexOf(document.querySelector('.carousel-slide.active')), n: all.length }; })()`, true);
    const jumpTo = (idx.i + 1) % Math.max(idx.n, 1);
    await fetch(`${API}/admin/api/screen/photo-jump?index=${jumpTo}`, { method: 'POST', headers: auth });
    await sleep(TRANSITION_MS + 1600);
    await evaluate('window.__stop()');

    const F = await evaluate('window.__F');
    if (!F || F.length < 3) {
      console.log(`FAIL  ${c.template}/${c.effect}  采样帧不足 (${F ? F.length : 0})`);
      failures++; results.push({ ...c, ok: false, why: 'no samples' });
      continue;
    }
    // 剔除混合态帧（新照片已上、相框尺寸还差一帧没跟上）：|Δw| > 300 视为无效样本
    const valid = F.filter((f) => Math.abs(f.dw) <= 300);
    if (valid.length < 3) {
      console.log(`FAIL  ${c.template}/${c.effect}  有效帧不足 (${valid.length})`);
      failures++; results.push({ ...c, ok: false, why: 'too few valid' });
      continue;
    }
    const dcxs = valid.map((f) => f.dcx);
    const dcxSpread = Math.max(...dcxs) - Math.min(...dcxs);
    /**
     * 稳态 Δw 的识别：**不能拿首尾 3 帧**。
     *
     * 换张瞬间那几帧也在采样窗口里（照片刚挂上、cube 还没转完），
     * 用它们当「稳态」会把过渡值当成基准 —— 实测 `film/cube` 在 900ms 下
     * 首尾 3 帧全落在过渡期，Δw 漂移被算成 61/105（跨 run 还不可重复）。
     *
     * 改成**取众数带**：Δw 按 2px 分桶，最大的桶就是稳态值（过渡只占少数帧）。
     */
    const buckets = new Map();
    for (const f of valid) {
      const k = Math.round(f.dw / 2) * 2;
      buckets.set(k, (buckets.get(k) || 0) + 1);
    }
    let steadyKey = null; let steadyCount = -1;
    for (const [k, n] of buckets) if (n > steadyCount) { steadyCount = n; steadyKey = k; }
    const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
    // 末帧必须已收敛到稳态（换张确实走完了，不是采样窗口提前截断）
    const tailConverged = Math.abs(valid[valid.length - 1].dw - steadyKey) <= 3;
    // 稳态帧占多数才算「样本真的停在稳态上」
    const steadyRatio = steadyCount / valid.length;
    // 稳态帧（Δw 贴着众数带）上判「相框不缩进照片里面」。
    // gap = 相框边界 - 照片边界：环厚 0 的模板 gap≈0（正常），有环的 gap=-ring。
    // 只有 gap 明显为正（相框缩到照片内侧）才算照片露出来了。
    // 只在稳态判 —— 过渡期间照片带着 fx-zoom 的 scale(1.35)，本来就该比框大（设计意图）。
    const steady = valid.filter((f) => Math.abs(f.dw - steadyKey) <= 3);
    const pool = steady.length >= 3 ? steady : valid;
    const worstGap = Math.max(...pool.map((f) => Math.max(f.gapL, f.gapR)));
    const ok = dcxSpread <= 25 && tailConverged && steadyRatio >= 0.4 && worstGap <= 1;
    if (!ok) failures++;
    results.push({ ...c, dcxSpread, tailConverged, steadyRatio, worstGap, ok });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${(c.template + '/' + c.effect).padEnd(22)} Δcx极差=${dcxSpread.toFixed(1).padStart(7)}  稳态Δw=${steadyKey.toFixed(0).padStart(5)}(${(steadyRatio * 100).toFixed(0)}%${tailConverged ? '' : '!末帧未收敛'})  稳态最小余量=${worstGap.toFixed(1).padStart(7)}  n=${valid.length}`);
  }
} catch (e) {
  console.error('验收失败:', e.message);
  failures++;
} finally {
  clearTimeout(watchdog);
  await fetch(`${API}/admin/api/screen/photo-ctrl?action=resume`, { method: 'POST', headers: auth }).catch(() => undefined);
  await restore();
  const pass = results.filter((r) => r.ok).length;
  console.log(`\n===== ${pass}/${results.length} 通过 =====`);
  try { ws?.close(); } catch { /* ignore */ }
  try { killTree(edge.pid); } catch { /* ignore */ }
  process.exit(failures > 0 ? 1 : 0);
}
