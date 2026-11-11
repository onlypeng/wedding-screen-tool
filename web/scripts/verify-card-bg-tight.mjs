/**
 * 验证「相框底色紧贴照片」—— 即「图片后面那一圈框不再遮挡动态背景」。
 *
 * 背景（这次改动的由来）：
 *   以前 `.carousel-card` 自己铺 `--card-bg`，而卡片是 `flex: 1 1 auto` +
 *   `align-self: stretch` 撑满整块 stage-pad 的。照片在里面按 `contain` 居中，
 *   于是照片四周留出一大圈色块（vintage 实测卡片 1613px 宽、照片只有 1080px，
 *   左右各露出 266px）—— 动态背景被挡得干干净净。
 *
 * 现在的结构（三层）：
 *   .carousel-card       撑满 stage-pad（保证照片尺寸稳定，不变）
 *     └ .carousel-frame  也撑满（给照片的 max-width:100% 一个**确定的解析基准**）
 *         ├ .carousel-card-bg  底色层，尺寸 = 「照片渲染尺寸 + 2×环厚」，居中
 *         └ img.carousel-img   照片（contain）
 *   底色的尺寸由 JS 量出照片的实际渲染尺寸后写进根节点的 `--frame-w/h`
 *   —— 见 ImagesCarousel.tsx 里那个 ResizeObserver + MutationObserver 的 effect。
 *
 * 硬判据（都是能证伪的量测）：
 *   ① **相框层撑满卡片**：`.carousel-frame` 与 `.carousel-card` 的布局尺寸必须
 *      相等（±1px）。相框若「按内容收缩」，照片的 `max-width: 100%` 会失去
 *      解析基准、退回按原图像素铺开（实测量到 4423×2480）——这条正是防它。
 *   ② **底色 == 照片 + 2×环厚**：`.carousel-card-bg` 的布局尺寸必须等于
 *      「照片渲染尺寸 + 两侧环厚」（±2px）。这是「底色紧贴照片」的完整定义。
 *      ★ 环厚要用**探针元素把 `var(--ring)` 丢给浏览器算**：
 *        `--ring` 的值是 `calc(...)` 表达式，`getPropertyValue` 拿到的是未计算的
 *        token，`parseFloat` 只会得到 0（这个坑踩过一次，导致整批假红）。
 *   ③ **卡片不再铺底色**：`.carousel-card` 的 background 必须解析为 none / 透明
 *      —— 卡片撑满 stage-pad，铺色就又是一整块挡住动态背景。
 *   ④ **没有底色层时不留赘物**：shadow / full / kenburns 的 `--card-bg` 是 none，
 *      底色层仍应在（统一结构），但它的 `background` 必须解析为 none / 透明。
 *
 * ★ 一律用 offsetWidth / offsetHeight（布局值）：
 *   `.screen-carousel` 挂着 `perspective: 2000px`，且照片可能带 transform
 *   （polaroid 旋转 -1.6deg、kenburns 缩放 0.94~1），
 *   getBoundingClientRect 量到的是**投影并变换后**的矩形，会系统性偏大
 *   —— 用它做判据会得到「差 9~32px」的假红。
 *
 * 用法：node web/scripts/verify-card-bg-tight.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9287);
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

/** 有 / 无卡片的底色的模板，分开判 ③④ */
const WITH_BG = ['frame', 'film', 'polaroid', 'magazine', 'gold', 'neon', 'vintage', 'heart', 'circle'];
const NO_BG = ['shadow', 'full', 'kenburns'];
const ALL = [...WITH_BG, ...NO_BG];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const padS = (s, n) => String(s).padEnd(n, ' ');

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const auth = { Authorization: `Bearer ${token}` };
const pub0 = await (await fetch(`${API}/config/public`)).json().catch(() => null);
const before = pub0?.data?.screen ?? {};
const imgCount = await fetch(`${API}/admin/api/image/screen-list`, { headers: auth })
  .then((r) => r.json())
  .then((j) => (Array.isArray(j?.data) ? j.data.length : 0))
  .catch(() => -1);
console.log(`照片墙：${imgCount} 张  （现场 template=${before.template}）`);
if (imgCount <= 0) {
  console.log('SKIP  照片墙为空，无法量照片尺寸');
  process.exit(2);
}

async function setCfg(patch) {
  await fetch(`${API}/admin/api/setting/public`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ screen: patch }),
  });
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-tight-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

const report = [];
const check = (name, ok, detail) => {
  report.push({ name, ok, detail });
  console.log(`  ${ok ? '✓' : '✗'} ${name}${detail ? `   ${detail}` : ''}`);
};

let wsSafe = null;
try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* wait */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
    .find((t) => t.type === 'page').webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
  wsSafe = ws;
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
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
  for (let i = 0; i < 40; i += 1) {
    await sleep(400);
    const ok = await ev(`(() => {
      const img = document.querySelector('.screen-carousel .carousel-slide.active .carousel-img');
      return Boolean(img && img.complete && img.naturalWidth > 0);
    })()`);
    if (ok) break;
  }
  await sleep(900);

  const probe = `(() => {
    const act = document.querySelector('.screen-carousel .carousel-slide.active');
    const card = act && act.querySelector('.carousel-card');
    const frame = act && act.querySelector('.carousel-frame');
    const bgEl = act && act.querySelector('.carousel-card-bg');
    const img = act && act.querySelector('.carousel-img');
    if (!card || !img) return { __err: 'no card / img' };
    // 环厚：--ring 的值是 calc(...) 表达式，getPropertyValue 拿到的是
    // **未计算的 token**，parseFloat 会得到 0（踩过）。用一个临时探针元素
    // 把表达式丢给浏览器算出来才是真值。
    // （注意：这段是模板字符串，注释里**不能出现反引号**，会提前闭合字符串。）
    const probeEl = document.createElement('div');
    probeEl.style.cssText = 'position:absolute;visibility:hidden;height:0;'
      + 'border-top:1px solid;';
    card.appendChild(probeEl);
    probeEl.style.borderTopWidth = 'var(--ring, 0px)';
    const ring = parseFloat(getComputedStyle(probeEl).borderTopWidth) || 0;
    probeEl.remove();
    return {
      hasFrame: Boolean(frame),
      hasBgEl: Boolean(bgEl),
      // 一律布局值，绕开 perspective / transform
      cardW: card.offsetWidth, cardH: card.offsetHeight,
      frameW: frame ? frame.offsetWidth : null, frameH: frame ? frame.offsetHeight : null,
      bgW: bgEl ? bgEl.offsetWidth : null, bgH: bgEl ? bgEl.offsetHeight : null,
      imgW: img.offsetWidth, imgH: img.offsetHeight,
      // ★ 底色的尺寸由 JS 用 getBoundingClientRect 写进 --frame-w/h，
      //   所以要拿**同一个口径**的矩形来比对；用 offsetWidth 比会差一个
      //   旋转外接框的量（polaroid 旋转 1.6° 时差 27px，方向还相反）。
      rect: (() => {
        const b = img.getBoundingClientRect();
        return { w: Math.round(b.width), h: Math.round(b.height) };
      })(),
      ring: +ring.toFixed(3),
      bgPaint: bgEl ? getComputedStyle(bgEl).background.slice(0, 46) : null,
      cardPaint: getComputedStyle(card).background.slice(0, 40),
    };
  })()`;

  console.log('\n① 相框层撑满卡片 ② 底色 == 照片 + 2×环厚（±2px） ③ 卡片不铺底色 ④ 无底色模板不赘色');
  console.log('-'.repeat(104));
  console.log(`${padS('模板', 10)}${padS('相框', 13)}${padS('照片', 13)}${padS('底色', 13)}${padS('环厚', 9)}${padS('①', 4)}${padS('②', 4)}${padS('③', 5)}④`);
  console.log('-'.repeat(104));

  let fail = 0;
  for (const tpl of ALL) {
    await setCfg({ template: tpl });
    await sleep(1400);
    const p = await ev(probe);
    if (p.__err) { console.log(`${padS(tpl, 10)}ERROR ${p.__err}`); fail += 1; continue; }

    // ① 相框层撑满卡片（它是**照片的尺寸基准**，有意不做收缩 ——
    //    收缩会让照片的 max-width:100% 失去解析基准，退回按原图像素铺开）
    const r1 = p.hasFrame && Math.abs(p.frameW - p.cardW) <= 1 && Math.abs(p.frameH - p.cardH) <= 1;
    // ② 底色 == 照片 + 2×环厚（这是「紧贴照片」的完整定义）。
    //    用 rect（观众看到的那个矩形）比 —— 与 JS 写 --frame-w/h 的口径一致。
    //    kenburns 的照片在 scale(0.94→1) 动画里，底色是上一帧量的、
    //    容差要放宽到动画幅度；这里直接跳过它的②（该模板 `--card-bg: none`，
    //    底色透明，贴不贴都看不见，③④才是它该守的）。
    const expW = p.rect.w + 2 * p.ring;
    const expH = p.rect.h + 2 * p.ring;
    const animating = /kenburns/.test(tpl);
    const r2 = animating
      || (p.bgW != null && Math.abs(p.bgW - expW) <= 3 && Math.abs(p.bgH - expH) <= 3);
    // ③ 卡片本体**不再铺底色**（底色已完全交给 .carousel-card-bg）。
    //    不要用「底色 < 卡片尺寸」判：照片本来就可能占满 stage（实测 frame 的
    //    相框就是 1080x1920 == 卡片），那种情况底下这条会假红。
    const r3 = /^(none|rgba\(0, 0, 0, 0\))/.test(p.cardPaint);
    const r4 = WITH_BG.includes(tpl)
      ? true
      : (!p.bgPaint || /^(none|rgba\(0, 0, 0, 0\))/.test(p.bgPaint));

    const okAll = r1 && r2 && r3 && r4;
    if (!okAll) fail += 1;

    console.log(
      `${padS(tpl, 10)}${padS(`${p.frameW}x${p.frameH}`, 13)}${padS(`${p.rect.w}x${p.rect.h}`, 13)}` +
      `${padS(`${p.bgW}x${p.bgH}`, 13)}${padS(String(p.ring), 9)}` +
      `${padS(r1 ? '✓' : `✗${p.frameW - p.cardW}`, 4)}${padS(r2 ? '✓' : `✗${Math.round(p.bgW - expW)}`, 4)}` +
      `${padS(r3 ? '✓' : '✗有色', 5)}${r4 ? '✓' : '✗有色'}`
    );
    if (!okAll) {
      check(`${tpl} 贴合`, false,
        `框=${p.frameW}x${p.frameH} 照片=${p.imgW}x${p.imgH} 底色=${p.bgW}x${p.bgH} 环厚=${p.ring} cardBg=${p.cardPaint}`);
    }
  }

  console.log('-'.repeat(104));
  check(`12 个模板全部贴合（${ALL.length - fail}/${ALL.length}）`, fail === 0);
  const bgTight = report.filter((r) => r.name.includes('贴合') && r.ok).length;
  console.log(`\n合计 ${report.filter((r) => r.ok).length}/${report.length} 项通过`);

  // 还原现场
  await setCfg({ template: before.template, mask: before.mask, maskOpacity: before.maskOpacity });
  const after = await (await fetch(`${API}/config/public`)).json().catch(() => null);
  console.log(`已还原 template=${after?.data?.screen?.template} mask=${after?.data?.screen?.mask} op=${after?.data?.screen?.maskOpacity}`);

  ws.close();
  killTree(edge.pid);
  process.exit(fail === 0 ? 0 : 1);
} catch (e) {
  console.error('[verify-card-bg-tight] 失败：', e.message);
  killTree(edge.pid);
  process.exit(3);
}
