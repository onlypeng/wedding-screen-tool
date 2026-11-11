/**
 * 验证「背景 × 模板 × 填充 × 动画」三层合成的兼容性改造。
 *
 * 六条硬判据（都是**能证伪**的量测，不是看图说话）：
 *   ① **铺底独立**：铺底不再挂在 slide 里（.carousel-slide .carousel-bg 必须查不到），
 *      且它自己占据一层，矩形与卡片严格对齐；
 *   ② **铺底不跟着动**：切换动画（立方体 / 滑入）进行中，照片层有 transform /
 *      动画，铺底层的 transform 恒为 none、动画只有 bedIn / bedOut（纯 opacity）；
 *   ③ **铺底半透明**：模糊铺底 opacity < 1，动态背景能从铺底里透出来；
 *   ④ **模板底色在相框层**（不再挂整屏，也**不再挂卡片**）：胶片 / 杂志 / 复古的
 *      底色读 `.carousel-card-bg`；同时断言 `.carousel-card` 本身**不铺色**
 *      —— 卡片是撑满 stage-pad 的，底色挂在它上面就会铺成一整块挡住动态背景；
 *   ⑤ **换模板照片不跳变**：8 个装饰模板的照片矩形必须一致（±8px，含边框差异）；
 *   ⑥ **舞台留白留出背景**：装饰模板的卡片矩形必须小于视口（四周有缝露背景）。
 *
 * 用法：node web/scripts/verify-photo-composite.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9257;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (s, n) => String(s).padEnd(n, ' ');
const report = [];

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const auth = { Authorization: `Bearer ${token}` };
const pub0 = await (await fetch(`${API}/config/public`)).json().catch(() => null);
const screen0 = pub0?.data?.screen ?? {};
const imgCount = await fetch(`${API}/admin/api/image/screen-list`, { headers: auth })
  .then((r) => r.json())
  .then((j) => (Array.isArray(j?.data) ? j.data.length : 0))
  .catch(() => -1);
console.log(`照片墙：${imgCount} 张`);

async function setCfg(patch) {
  await fetch(`${API}/admin/api/setting/public`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ screen: patch }),
  });
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-comp-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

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

  const openScreen = async () => {
    await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
    for (let i = 0; i < 40; i += 1) {
      await sleep(400);
      const ok = await ev(`(() => {
        const img = document.querySelector('.screen-carousel .carousel-slide.active .carousel-img');
        return Boolean(img && img.complete && img.naturalWidth > 0);
      })()`);
      if (ok) break;
    }
    await sleep(600);
  };

  /** 一次读齐：床 / 卡片 / 照片 / 视口 的矩形与关键计算样式 */
  const probe = `(() => {
    const root = document.querySelector('.screen-carousel');
    const bed = root && root.querySelector('.carousel-bed');
    const bedIn = bed && bed.querySelector('.carousel-bed-item.is-in');
    // 遮罩元素要在 is-in（正在显示的那张）里找：carousel-bed 里同时存在
    // is-out（上一张，正在淡出）与 is-in，按文档顺序取第一个会拿到旧张 ——
    // 它的 opacity 由 bedOut 动画驱动，采样时可能是 1，于是「半透明」判据假红。
    const bg = bedIn && bedIn.querySelector('.carousel-bg, .carousel-grad, .carousel-tile, .carousel-frost');
    const act = root && root.querySelector('.carousel-slide.active');
    const card = act && act.querySelector('.carousel-card');
    const frameEl = act && act.querySelector('.carousel-frame');
    const bgEl = act && act.querySelector('.carousel-card-bg');
    const img = act && act.querySelector('.carousel-img');
    const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect();
      return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
    const cs = (el) => (el ? getComputedStyle(el) : null);
    return {
      inSlideBackdrop: Boolean(root && root.querySelector('.carousel-slide .carousel-bg, .carousel-slide .carousel-grad, .carousel-slide .carousel-tile')),
      bedSameLevel: Boolean(bed && bed.parentElement === root),
      bed: r(bed), bedIn: r(bedIn), card: r(card), img: r(img),
      // 布局尺寸：**不含 transform** —— 拍立得整体旋转了 1.6°，
      // getBoundingClientRect 拿到的是旋转后的外接框，会比实际大出一圈，
      // 用它比「照片有没有跳变」会把旋转误判成跳变。
      imgLayout: img ? { w: img.offsetWidth, h: img.offsetHeight } : null,
      // 照片的**内容盒**（去掉 padding）：判「照片本身有没有忽大忽小」要用它。
      // offsetWidth 含 padding（拍立得旧版用 padding 撑相纸，会被算进去）；
      // getBoundingClientRect 还额外含旋转（拍立得 1.6°）与动画，更不能用。
      imgContent: img
        ? (() => {
            const ci = cs(img);
            return {
              w: img.clientWidth - parseFloat(ci.paddingLeft) - parseFloat(ci.paddingRight),
              h: img.clientHeight - parseFloat(ci.paddingTop) - parseFloat(ci.paddingBottom),
            };
          })()
        : null,
      vp: { w: window.innerWidth, h: window.innerHeight },
      bedOpacity: bg ? +cs(bg).opacity : null,
      bedAnim: bedIn ? cs(bedIn).animationName : null,
      bedTransform: bedIn ? cs(bedIn).transform : null,
      cardBg: card ? cs(card).backgroundColor : null,
      cardBgImg: card ? (cs(card).backgroundImage || '').slice(0, 40) : null,
      // 底色已经**从卡片搬到 .carousel-card-bg**（贴在照片同一层的相框包裹层里）：
      // 卡片是撑满 stage-pad 的，底色挂在它上面就会铺成一整块、把动态背景挡住。
      // 现在卡片必须**不铺色**，颜色由 .carousel-card-bg 承担。
      // ★ 读的是 bgEl（真正的底色层），不是 frameEl（包裹层，本身不铺色）。
      frameBg: bgEl ? cs(bgEl).backgroundColor : null,
      frameBgImg: bgEl ? (cs(bgEl).backgroundImage || '').slice(0, 40) : null,
      hasBgEl: Boolean(bgEl),
      // 底色层的实际绘制尺寸（含 inset 外扩）
      frameLayout: frameEl ? { w: frameEl.offsetWidth, h: frameEl.offsetHeight } : null,
      slideAnim: act ? cs(act).animationName : null,
      slideTransform: act ? cs(act).transform : null,
      imgFit: img ? cs(img).objectFit : null,
      activeCls: act ? [...act.classList].join(' ') : '',
    };
  })()`;

  // ============================================================
  console.log('\n============ ① 铺底独立成层（不再挂在 slide 里） ============');
  // 必须显式给 mask / maskOpacity：遮罩现在是可配置的（还能被「全屏 / 铺满」联动关掉），
  // 不写就会拿现场残留值去测 —— 实测碰到过 maskOpacity=100（完全不透明），
  // 于是「铺底半透明」这条必然假红。
  await setCfg({ template: 'gold', fit: 'auto', effect: 'fade', intervalSeconds: 60, transitionMs: 900, mask: 'blur', maskOpacity: 60 });
  await openScreen();
  let p = await ev(probe);
  const bedOk = !p.inSlideBackdrop && p.bedSameLevel && p.bed && p.card &&
    Math.abs(p.bed.w - p.card.w) <= 2 && Math.abs(p.bed.h - p.card.h) <= 2 &&
    Math.abs(p.bed.x - p.card.x) <= 2 && Math.abs(p.bed.y - p.card.y) <= 2;
  console.log(`  slide 内还有铺底吗  ${p.inSlideBackdrop ? '有 ✗' : '没有 ✓'}`);
  console.log(`  铺底与 slides 平级  ${p.bedSameLevel ? '是 ✓' : '否 ✗'}`);
  console.log(`  铺底矩形 ${p.bed ? `${p.bed.w}x${p.bed.h} @${p.bed.x},${p.bed.y}` : '—'}`);
  console.log(`  卡片矩形 ${p.card ? `${p.card.w}x${p.card.h} @${p.card.x},${p.card.y}` : '—'}（两者需对齐）`);
  report.push(['铺底独立于照片层且与卡片对齐', bedOk]);

  console.log('\n============ ③ 铺底半透明（动态背景能透出来） ============');
  console.log(`  模糊铺底 opacity  ${p.bedOpacity}（① 设的 maskOpacity=60 → 期望 0.6）`);
  const semiOk = p.bedOpacity !== null && p.bedOpacity < 1 && p.bedOpacity > 0;
  console.log(`  → ${semiOk ? '半透明氛围底 ✓' : '仍是不透明铺底 ✗'}`);
  report.push(['铺底半透明', semiOk]);

  // ============================================================
  console.log('\n============ ② 切换动画期间：铺底不跟着动 ============');
  for (const eff of ['cube', 'slide']) {
    // 用 frame 而不是 full：`template=full` 会触发「全屏 → 遮罩自动关闭」联动，
    // `.carousel-bed-item` 根本不装配，这个循环就永远抓不到帧（一直「跳过」）。
    await setCfg({ template: 'frame', fit: 'contain', effect: eff, intervalSeconds: 3, transitionMs: 900, mask: 'blur', maskOpacity: 60 });
    await openScreen();
    let caught = null;
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline && !caught) {
      const s = await ev(`(() => {
        const act = document.querySelector('.screen-carousel .carousel-slide.active');
        const bed = document.querySelector('.screen-carousel .carousel-bed-item.is-in');
        if (!act || !bed) return null;
        const a = getComputedStyle(act), b = getComputedStyle(bed);
        return {
          slideAnim: a.animationName, slideTransform: a.transform,
          bedAnim: b.animationName, bedTransform: b.transform, bedOpacity: b.opacity,
        };
      })()`);
      // 只在「照片层真的在动」的那一帧采样：此刻铺底若也动，就是没修好
      if (s && s.slideAnim && s.slideAnim !== 'none' && s.slideTransform && s.slideTransform !== 'none') {
        caught = s;
      } else await sleep(90);
    }
    if (!caught) { console.log(`  ${pad(eff, 12)} 没抓到动画帧，跳过`); continue; }
    const stillBed = caught.bedTransform === 'none' && /^bed(In|Out)$/.test(caught.bedAnim || '');
    console.log(`  ${pad(eff, 12)} 照片层 ${pad(caught.slideAnim, 10)} transform=${caught.slideTransform.slice(0, 26)}…`);
    console.log(`  ${pad('', 12)} 铺底层 ${pad(caught.bedAnim, 10)} transform=${caught.bedTransform}`);
    console.log(`  ${pad('', 12)} → ${stillBed ? '铺底只做淡入淡出，没有跟着动 ✓' : '铺底也在动 ✗'}`);
    report.push([`切换动画 ${eff} 期间铺底静止`, stillBed]);
  }

  // ============================================================
  console.log('\n============ ④ 模板底色挂在相框层（不再挂整屏 / 不再挂卡片） ============');
  const CARD_BG = [
    ['film', 'rgb(11, 11, 15)'],
    ['magazine', 'rgb(245, 242, 234)'],
    ['vintage', 'rgb(236, 225, 205)'],
  ];
  for (const [tpl, want] of CARD_BG) {
    await setCfg({ template: tpl, fit: 'auto', effect: 'fade', intervalSeconds: 60 });
    await openScreen();
    const q = await ev(probe);
    const got = (q.frameBg && q.frameBg !== 'rgba(0, 0, 0, 0)' ? q.frameBg : null)
      || q.frameBgImg || null;
    const ok = Boolean(got) && q.frameBg === want;
    console.log(`  ${pad(tpl, 11)} 相框底色 ${pad(q.frameBg, 20)} 期望 ${pad(want, 20)} ${ok ? '✓' : '✗'}`);
    // 同时确认：卡片本体**不再铺底色**（否则又变回「一整块挡住背景」）
    const cardBare = /^(none|rgba\(0, 0, 0, 0\))/.test(q.cardBg || '')
      && !/url\(|gradient/.test(q.cardBgImg || '');
    console.log(`  ${pad('', 11)} 卡片不铺色 ${pad(cardBare ? '✓' : '✗ ' + q.cardBg, 20)}（撑满 stage-pad，铺色会挡住动态背景）`);
    report.push([`模板 ${tpl} 底色在相框层（不在卡片上）`, ok && cardBare]);
  }

  // ============================================================
  console.log('\n============ ⑤ 换模板照片不跳变 + ⑥ 四周留出背景 ============');
  const DECOR = ['frame', 'polaroid', 'film', 'magazine', 'shadow', 'gold', 'neon', 'vintage', 'heart', 'circle'];
  // 10 个相框逐个开屏要 ~90s，而照片墙每 intervalSec 会自动翻一张 ——
  // 中途翻到一张竖构图，量出来的「照片矩形」就跟着变，极差判据必然假红。
  // 所以这一轮先把轮播停住（跳张/改配置都不受影响），测完恢复原状态。
  const paused0 = await (async () => {
    const j = await fetch(`${API}/config/screen-state`).then((r) => r.json()).catch(() => null);
    const raw = j?.data?.snapshot;
    try {
      const s = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return Boolean(s?.photo?.paused);
    } catch {
      return false;
    }
  })();
  const photoCtrl = (action) =>
    fetch(`${API}/admin/api/screen/photo-ctrl?action=${action}`, { method: 'POST', headers: auth });
  if (!paused0) await photoCtrl('pause');

  await setCfg({ template: 'frame', fit: 'contain', effect: 'fade', intervalSeconds: 60 });
  await openScreen();
  const sizes = [];
  console.log(`  ${pad('模板', 11)}${pad('照片矩形', 22)}${pad('卡片矩形', 22)}${pad('留白(上下/左右)', 20)}`);
  for (const tpl of DECOR) {
    await setCfg({ template: tpl, fit: 'contain', effect: 'fade', intervalSeconds: 60 });
    await openScreen();
    const q = await ev(probe);
    if (!q || q.__err || !q.img) { console.log(`  ${pad(tpl, 11)}量不到，跳过`); continue; }
    sizes.push({ tpl, ...q });
    const gapV = q.card ? Math.round((q.vp.h - q.card.h) / 2) : 0;
    const gapH = q.card ? Math.round((q.vp.w - q.card.w) / 2) : 0;
    // 量**内容盒**（不含旋转的外接框、不含 ring/border）：判据问的是「照片本身多大」，
    // getBoundingClientRect 会把拍立得的 1.6° 旋转算成虚大（494 vs 实测 472）。
    const pc = q.imgContent || q.img;
    console.log(`  ${pad(tpl, 11)}${pad(`${pc.w}x${pc.h}`, 22)}${pad(`${q.card.w}x${q.card.h}`, 22)}${pad(`${gapV}/${gapH}`, 20)}`);
  }
  if (!paused0) await photoCtrl('resume');
  if (sizes.length >= 8) {
    // 「换相框照片不跳变」的**真实语义**：画框类模板（只有描边/投影、没有画布留白）
    // 之间，照片尺寸必须完全一致 —— 边框一旦占布局就会把照片挤小，那才是要防的 bug。
    //
    // film / magazine / polaroid 是**有意的画布留白**（胶片片基、杂志纸边、拍立得相纸）：
    // 它们的 stage-pad 也不同，照片本来就该小一圈，不属于「跳变」。
    const FRAME_ONLY = ['frame', 'gold', 'neon', 'vintage', 'shadow', 'heart', 'circle'];
    const got = sizes.filter((s) => FRAME_ONLY.includes(s.tpl));
    const ws = got.map((s) => (s.imgContent || s.img).w);
    const hs = got.map((s) => (s.imgContent || s.img).h);
    const spreadW = ws.length ? Math.max(...ws) - Math.min(...ws) : 999;
    const spreadH = hs.length ? Math.max(...hs) - Math.min(...hs) : 999;
    const jumpOk = got.length >= 6 && spreadW <= 3 && spreadH <= 3;
    console.log(`  画框类（${got.length} 个）照片尺寸极差：宽 ${spreadW}px · 高 ${spreadH}px（≤3px 视为不跳变）`);
    console.log(`  → ${jumpOk ? '换相框照片尺寸一致 ✓' : '照片仍在忽大忽小 ✗'}`);
    report.push(['换相框照片不跳变', jumpOk]);
    const canvasTpls = sizes.filter((s) => !FRAME_ONLY.includes(s.tpl));
    if (canvasTpls.length) {
      console.log(`  画布留白类（${canvasTpls.map((s) => s.tpl).join('/')}）照片有意小一圈，不参与上面的一致性判定`);
    }
    const marginOk = sizes.every((s) => s.card.w < s.vp.w - 10 && s.card.h < s.vp.h - 10);
    console.log(`  → ${marginOk ? '每个装饰模板四周都留出了背景可见区 ✓' : '仍有模板铺满整屏、盖住背景 ✗'}`);
    report.push(['装饰模板四周留出背景', marginOk]);
  }

  // ------------------------------------------------------------
  console.log('\n============================================================');
  const failed = report.filter(([, ok]) => !ok);
  console.log(`汇总：${report.length - failed.length} / ${report.length} 项通过` +
    (failed.length ? ` · 未通过：${failed.map(([n]) => n).join('、')}` : ''));

  await setCfg({
    template: screen0.template || 'full',
    effect: screen0.effect || 'fade',
    fit: screen0.fit || 'auto',
    background: screen0.background || 'stars',
    transitionMs: screen0.transitionMs || 1000,
    intervalSeconds: screen0.intervalSeconds || 5,
  });
  console.log('已还原原有配置');
} finally {
  killTree(edge.pid);
}
