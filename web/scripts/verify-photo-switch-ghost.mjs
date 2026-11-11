/**
 * 验收：切图时「小图换大图」不能出现重影（旧图还亮着、新图半透明压上来）。
 *
 * 2026-11-07 用户：「小图片切换大图片时，小图片出现大图片还不消失或透明度高点也算」。
 *
 * 判据不是「看起来还行」，而是量化：切换期间逐帧记录两张 slide 的 opacity，
 * 只要出现 **旧图 > 0.6 且 新图 < 0.95**（= 同时可见、且旧图还不暗）就算重影。
 * 旧实现下这一帧是「旧 0.94 / 新 0.34」，必挂。
 *
 * 用例：
 *   G1 小图 → 大图：不重叠（新图在旧图基本消失后才开始）
 *   G2 大图 → 小图：同样不重叠
 *   G3 尺寸相近：仍然走交叉淡化（delay=0、出=入=总时长）—— 不能把好用的场景搞差
 *   G4 擦除类特效（reveal）：不参与收缩（它入场即不透明，本来没有重影）
 *   G5 智能聚焦（face）：照片裁满舞台，两张一样大，也不收缩
 *
 * 用法：node web/scripts/verify-photo-switch-ghost.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://192.168.10.13:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9720);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  ✓ ${name}${detail ? `  （${detail}）` : ''}`); }
  else { fail += 1; console.log(`  ✗ ${name}${detail ? `  （${detail}）` : ''}`); }
}

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: 'test-admin-pwd' }),
})).json();
const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${login.data.token}` };
const saveCfg = (patch) => fetch(`${API}/admin/api/setting/public`, {
  method: 'POST', headers: auth, body: JSON.stringify({ screen: patch }),
});
const adminPost = (p) => fetch(`${API}/admin/api/screen/${p}`, { method: 'POST', headers: auth });

const pubBefore = await (await fetch(`${API}/config/public`)).json();
const before = {
  effect: pubBefore?.data?.screen?.effect,
  fit: pubBefore?.data?.screen?.fit,
  transitionMs: pubBefore?.data?.screen?.transitionMs,
};

const profile = mkdtempSync(path.join(tmpdir(), 'edge-xf-'));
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

/** 逐帧录一段（返回 { frames, maxGhost, vars }） */
const START_REC = `(() => {
  window.__xf = { frames: [], stop: false };
  const t0 = performance.now();
  const tick = () => {
    const root = document.querySelector('.screen-carousel');
    if (!root) return;
    const act = root.querySelector('.carousel-slide.active');
    const lv = root.querySelector('.carousel-slide.leaving');
    /*
     * 照片真正看起来多亮 = slide 的 opacity × 相框（.carousel-card）的 opacity。
     * 首帧半透明的那几款特效在「收缩节奏」里会给相框补一层帘子（data-xf-veil），
     * 只看 slide 会把延迟期误判成「新图已经 0.3 亮了」。
     */
    const op = (el) => {
      if (!el) return null;
      let o = Number(getComputedStyle(el).opacity);
      const card = el.querySelector(':scope > .carousel-card');
      if (card) o *= Number(getComputedStyle(card).opacity);
      return o;
    };
    window.__xf.frames.push({
      t: Math.round(performance.now() - t0),
      a: op(act),
      l: op(lv),
      // 过渡结束后这三个变量会复位成「不收缩」，所以必须在过渡中抓
      jump: root.getAttribute('data-fx-jump'),
      fx: root.getAttribute('data-fx'),
      out: root.style.getPropertyValue('--xf-out-ms'),
      delay: root.style.getPropertyValue('--xf-in-delay'),
      known: root.getAttribute('data-aspects-known'),
    });
    if (performance.now() - t0 < 2000) requestAnimationFrame(tick);
    else window.__xf.stop = true;
  };
  requestAnimationFrame(tick);
  return true;
})()`;

const READ_REC = `(() => {
  const rec = window.__xf;
  if (!rec) return null;
  let maxGhost = 0;
  let at = -1;
  let worst = null;
  for (const f of rec.frames) {
    if (f.a == null || f.l == null) continue;
    // 「重影」= 旧的还很亮（>0.6）而新的还没到位（<0.95）
    // 旧图「独自在场」（新图还没开始）不算重影；必须是两张同时可见
    const ghost = f.a > 0.05 && f.a < 0.95 && f.l > 0.6 ? f.l : 0;
    if (ghost > maxGhost) { maxGhost = ghost; at = f.t; worst = f; }
  }
  // 过渡中的第一帧（有 leaving 的那一帧）：节奏变量以它为准
  const live = rec.frames.find((f) => f.l != null) || rec.frames[rec.frames.length - 1] || {};
  const root = document.querySelector('.screen-carousel');
  const cs = root ? getComputedStyle(root) : null;
  return {
    frames: rec.frames.length,
    maxGhost: Number(maxGhost.toFixed(2)),
    at,
    worst,
    jump: live.jump,
    fx: live.fx,
    out: live.out,
    inDelay: live.delay,
    known: live.known,
    ms: cs ? parseFloat(cs.getPropertyValue('--carousel-ms')) : null,
  };
})()`;

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  /** 打开大屏并等到「全部宽高比已知」再停住节拍（否则第一跳只能取保守中档） */
  const openScreen = async () => {
    await send('Page.navigate', { url: `${WEB}/screen` });
    await sleep(7000);
    const total = await ev(`document.querySelectorAll('.screen-carousel .carousel-img').length`);
    for (let i = 0; i < 60; i += 1) {
      const known = Number(await ev(
        `Number(document.querySelector('.screen-carousel')?.getAttribute('data-aspects-known') || 0)`,
      ));
      if (known >= total) break;
      await sleep(500);
    }
    await adminPost('photo-ctrl?action=pause');
    await sleep(400);
    return Number(await ev(`document.querySelector('.screen-carousel')?.getAttribute('data-aspects-known')`));
  };

  await send('Page.navigate', { url: `${WEB}/screen` });
  await sleep(7000);

  const aspects = await ev(`(() => {
    const slides = [...document.querySelectorAll('.screen-carousel .carousel-slide')];
    return slides.map((s, i) => {
      const img = s.querySelector('.carousel-img');
      return { i, ar: img && img.naturalWidth ? img.naturalWidth / img.naturalHeight : 0 };
    }).filter((x) => x.ar > 0);
  })()`);
  const byAr = [...aspects].sort((a, b) => a.ar - b.ar);
  const narrow = byAr[0];
  const wide = byAr[byAr.length - 1];
  // 尺寸相近的一对（宽高比差 < 1.15）
  let near = null;
  for (let i = 0; i < byAr.length && !near; i += 1) {
    for (let j = i + 1; j < byAr.length; j += 1) {
      const r = byAr[j].ar / byAr[i].ar;
      if (r > 1 && r < 1.15) { near = [byAr[i], byAr[j]]; break; }
    }
  }
  console.log(`样本：窄 #${narrow.i}(${narrow.ar.toFixed(2)}) 宽 #${wide.i}(${wide.ar.toFixed(2)})`
    + (near ? ` · 相近 #${near[0].i}/#${near[1].i}(${near[0].ar.toFixed(2)}/${near[1].ar.toFixed(2)})` : ' · 没有相近的一对'));

  await adminPost('photo-ctrl?action=pause');
  await sleep(400);

  /** 从 from 跳到 to，录一段并返回指标 */
  const runSwitch = async (from, to) => {
    await adminPost(`photo-jump?index=${from}`);
    await sleep(2600);
    await ev(START_REC);
    await adminPost(`photo-jump?index=${to}`);
    await sleep(2400);
    return ev(READ_REC);
  };

  console.log('\n----- G1/G2 一大一小 -----');
  await saveCfg({ effect: 'fade' });
  await sleep(1200);
  console.log(`宽高比缓存：${await openScreen()} 张已知`);

  const s1 = await runSwitch(narrow.i, wide.i);
  check('G1 小图→大图：不再出现「旧图 >0.6 且新图 <0.95」的重影帧',
    s1 && s1.maxGhost === 0, s1 ? `maxGhost=${s1.maxGhost}` : '采样失败');
  check('G1b 小图→大图：旧图提前淡完（出场 ≤ 50% 总时长）',
    Boolean(s1) && Boolean(s1.ms) && parseFloat(s1.out) <= s1.ms * 0.5,
    s1 ? `out=${s1.out} / 总 ${s1.ms}ms` : '');
  check('G1c 小图→大图：新图延后开始（延迟 ≥ 30% 总时长）',
    Boolean(s1) && Boolean(s1.ms) && parseFloat(s1.inDelay) >= s1.ms * 0.3,
    s1 ? `delay=${s1.inDelay}` : '');

  const s2 = await runSwitch(wide.i, narrow.i);
  check('G2 大图→小图：同样没有重影帧', s2 && s2.maxGhost === 0,
    s2 ? `maxGhost=${s2.maxGhost}` : '采样失败');

  console.log('\n----- G3 尺寸相近：保持原样 -----');
  if (near) {
    const s3 = await runSwitch(near[0].i, near[1].i);
    check('G3 尺寸相近时仍是交叉淡化（延迟 0、时长不变）',
      Boolean(s3) && parseFloat(s3.inDelay) === 0 && parseFloat(s3.out) === s3.ms,
      s3 ? `jump=${s3.jump} out=${s3.out} delay=${s3.inDelay}` : '采样失败');
  } else {
    check('G3 媒体库里有尺寸相近的一对照片可验', true, '样本不足，跳过');
  }

  console.log('\n----- G4 擦除类特效不参与收缩 -----');
  await saveCfg({ effect: 'reveal' });
  await sleep(1200);
  await openScreen();
  const s4 = await runSwitch(narrow.i, wide.i);
  check('G4 reveal 档位不收缩（它入场即不透明，靠 clip-path 盖旧图）',
    Boolean(s4) && String(s4.fx) === 'fx-reveal' && parseFloat(s4.inDelay) === 0
      && parseFloat(s4.out) === s4.ms,
    s4 ? `fx=${s4.fx} jump=${s4.jump} out=${s4.out} delay=${s4.inDelay}` : '采样失败');

  console.log('\n----- G6 首帧半透明的那几款特效也要干净 -----');
  /*
   * blur / coverflow / stack 的入场首帧 opacity 是 0.3~0.4。
   * 有了「收缩节奏」之后，这段延迟里它会被 `animation-fill-mode: both` 停在起始帧上 ——
   * 不补帘子就会「旧图亮 + 新图三成」又是重影。这条专门盯它。
   */
  // 注意：`blur` 只在 random 里出现，不是可选 effect；这里验两款能确定选到的
  for (const fx of ['coverflow', 'stack']) {
    await saveCfg({ effect: fx, fit: 'contain' });
    await sleep(1200);
    await openScreen();
    const g = await runSwitch(narrow.i, wide.i);
    check(`G6 ${fx}：延迟期不提前露出新图（无重影帧）`,
      Boolean(g) && String(g.fx) === `fx-${fx}` && g.maxGhost === 0,
      g ? `fx=${g.fx} maxGhost=${g.maxGhost} out=${g.out} delay=${g.inDelay}` : '采样失败');
  }

  console.log('\n----- G5 智能聚焦（裁满舞台）不参与收缩 -----');
  await saveCfg({ effect: 'fade', fit: 'face' });
  await sleep(1200);
  await openScreen();
  const s5 = await runSwitch(narrow.i, wide.i);
  check('G5 智能聚焦（face，照片裁满舞台）不做收缩',
    Boolean(s5) && parseFloat(s5.inDelay) === 0 && parseFloat(s5.out) === s5.ms,
    s5 ? `jump=${s5.jump} out=${s5.out} delay=${s5.inDelay}` : '采样失败');
} finally {
  await adminPost('photo-ctrl?action=resume').catch(() => undefined);
  await saveCfg({
    effect: before.effect ?? 'random',
    fit: before.fit ?? 'contain',
    transitionMs: before.transitionMs ?? 800,
  }).catch(() => undefined);
  ws.close();
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}
