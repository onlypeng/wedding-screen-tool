/**
 * 验证「图片样式」二期改口径：
 *   ① **12 个相框**逐个装配到位——读各自**独有的特征样式**（不只看类名）；
 *   ② **2 种显示方式**：完整显示 `contain` / 智能聚焦 `cover` + 算出焦点；
 *   ③ **7 种遮罩**：关闭 / 纯色 / 磨砂玻璃 / 主色渐变 / 照片模糊 / 镜像 / 平铺，
 *      各自的 DOM 层与关键样式都要真的落到 `.carousel-bed` 里；
 *   ④ **遮罩透明度**真的生效（改 100 → 20，遮罩层 opacity 跟着变）；
 *   ⑤ **过渡时长 0–2000ms**：0 = 直接切换、2000 保留、9999 被夹到 2000；
 *   ⑥ **随机动画（effect=random）**：连跳 6 张，动画种类 ≥3 且全部能识别。
 *      注意判据**不**是「相邻不重样」——`randomFx` 只禁 `seq-1..4`，而跳张产生的 seq
 *      步长可能超过 4，此时相邻同款是合法结果（详见 ⑥ 处注释）；
 *   ⑦ **历史显示方式值兜底**：auto/gradient→完整显示，crop→智能聚焦。
 *
 * 用法：node web/scripts/verify-screen-photo-styles.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9251;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (s, n) => String(s).padEnd(n, ' ');
const report = [];

/** 12 相框：`[值, 特征判据, 特征描述]` —— 每项读一个**别的相框不会有的**计算样式 */
const TEMPLATES = [
  ['full', (p) => p.rootCls.includes('tpl-full') && parseFloat(p.slidePadTop) === 0, (p) => `slide padding-top=${p.slidePadTop}`],
  // 相框的边框已改成「不占布局的 ring」（box-shadow）：照片不再被边框挤小，
  // 所以这里判「有白色 ring、且 border 宽度为 0」，不再判 border 宽度 > 0。
  ['frame', (p) => p.rootCls.includes('tpl-frame') && parseFloat(p.imgBorderTop) === 0 && /255,\s*255,\s*255/.test(p.imgShadow), (p) => `ring box-shadow=${p.imgShadow.slice(0, 30)}`],
  // 拍立得的白相纸已从 `background` 改成「不占布局的 ring」——
  // 判据跟着改成「有一圈白色 ring」，与 frame 同法（`imgBg` 现在是 transparent）。
  ['polaroid', (p) => p.rootCls.includes('tpl-polaroid') && /255,\s*255,\s*255/.test(p.imgShadow) && parseFloat(p.imgBorderTop) === 0, (p) => `ring box-shadow=${p.imgShadow.slice(0, 30)}`],
  // kenburns 的推近动画已从 `.carousel-img` **上移到 `.carousel-frame`**
  // （照片与相框底色的共同父级）—— 否则只有照片在框里推近，相框不动，很出戏。
  // 判据跟着改成「相框层在跑 kenburns 动画」，且**照片自己不许再挂动画**。
  ['kenburns', (p) => p.rootCls.includes('tpl-kenburns') && p.frameAnim.startsWith('kenburns') && !p.imgAnim.startsWith('kenburns'), (p) => `frame anim=${p.frameAnim} · img anim=${p.imgAnim}`],
  ['film', (p) => p.rootCls.includes('tpl-film') && /11,\s*11,\s*15/.test(p.frameBg), (p) => `相框底色=${p.frameBg}`],
  ['magazine', (p) => p.rootCls.includes('tpl-magazine') && /245,\s*242,\s*234/.test(p.frameBg), (p) => `相框底色=${p.frameBg}`],
  ['shadow', (p) => p.rootCls.includes('tpl-shadow') && parseFloat(p.imgRadius) > 0 && p.imgShadow !== 'none', (p) => `radius=${p.imgRadius} shadow=${p.imgShadow.slice(0, 20)}`],
  // 金框同样改成 ring（border 已被收口层归零，border-color 不再反映真实描边）
  ['gold', (p) => p.rootCls.includes('tpl-gold') && /217,\s*178,\s*94/.test(p.imgShadow), (p) => `ring 金色=${/217,\s*178,\s*94/.test(p.imgShadow) ? '有' : '无'}`],
  ['neon', (p) => p.rootCls.includes('tpl-neon') && (p.imgShadow.match(/rgba?\(/g) || []).length >= 3, (p) => `shadow 层数=${(p.imgShadow.match(/rgba?\(/g) || []).length}`],
  ['vintage', (p) => p.rootCls.includes('tpl-vintage') && /sepia/.test(p.imgFilter), (p) => `filter=${p.imgFilter.slice(0, 30)}`],
  ['heart', (p) => p.rootCls.includes('tpl-heart') && /path/.test(p.imgMask), (p) => `mask=${p.imgMask === 'none' ? '无' : 'svg 有'}`],
  ['circle', (p) => p.rootCls.includes('tpl-circle') && /circle/.test(p.imgMask), (p) => `mask=${p.imgMask === 'none' ? '无' : 'svg 有'}`],
];

/** 7 种遮罩：`[值, 判据, 特征描述]` */
const MASKS = [
  ['off', (p) => !p.hasBed, () => '整层不装配'],
  ['solid', (p) => p.hasBed && /carousel-grad--solid/.test(p.maskCls) && /16,\s*16,\s*24/.test(p.maskBg), (p) => `${p.maskCls} bg=${p.maskBg}`],
  ['frost', (p) => p.hasBed && /carousel-frost/.test(p.maskCls) && /blur/.test(p.maskBackdrop || ''), (p) => `backdrop=${p.maskBackdrop}`],
  ['gradient', (p) => p.hasBed && /carousel-grad/.test(p.maskCls) && /linear-gradient/.test(p.maskBgImg || ''), (p) => `bg=${(p.maskBgImg || '').slice(0, 34)}`],
  ['blur', (p) => p.hasBed && /carousel-bg/.test(p.maskCls), (p) => p.maskCls],
  ['mirror', (p) => p.hasBed && /carousel-bg--mirror/.test(p.maskCls), (p) => p.maskCls],
  ['tile', (p) => p.hasBed && /carousel-tile/.test(p.maskCls) && /url/.test(p.maskBgImg || ''), (p) => `bg=${(p.maskBgImg || '').slice(0, 30)}`],
];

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
if (imgCount <= 0) console.log('  注意：照片墙为空，①~④⑦ 无法实测（会跳过）');

async function setCfg(patch) {
  await fetch(`${API}/admin/api/setting/public`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ screen: patch }),
  });
}
async function jump(index) {
  await fetch(`${API}/admin/api/screen/photo-jump?index=${index}`, { method: 'POST', headers: auth });
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-styles-'));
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

  /**
   * 打开大屏并等到就绪。
   *
   * `wantTpl` 是这次要验的模板值：**必须等到 `tpl-{wantTpl}` 真的落到 DOM 上**
   * 才算就绪。以前只等「照片加载完」，而配置下发（code 2 推送）与照片加载是
   * 两条独立的异步链 —— 撞上时就会拿**上一个模板**的样式去比对，
   * 表现为「看 shadow 却显示 tpl-magazine、看 gold 却显示 tpl-vintage」，
   * 而且失败得毫无规律（取决于哪条链先到）。
   */
  const openScreen = async (wantTpl) => {
    await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
    for (let i = 0; i < 40; i += 1) {
      await sleep(400);
      if (await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide.active .carousel-img'))`)) break;
    }
    for (let i = 0; i < 25; i += 1) {
      const ok = await ev(`(() => {
        const img = document.querySelector('.screen-carousel .carousel-slide.active .carousel-img');
        return Boolean(img && img.complete && img.naturalWidth > 0);
      })()`);
      if (ok) break;
      await sleep(400);
    }
    // 等配置生效：rootCls 上必须出现期望的模板类。
    // 窗口给足（40×300ms = 12s）：实测正常只要 3 次就命中，但 dev 模式下偶发
    // 编译/推送抖动会拖到 7s 以上，窗口太窄就会放弃并拿**上一个模板**的样式去比对。
    if (wantTpl) {
      let hit = false;
      for (let i = 0; i < 40; i += 1) {
        const got = await ev(`(() => {
          const r = document.querySelector('.screen-carousel');
          return Boolean(r && r.classList.contains('tpl-${wantTpl}'));
        })()`);
        if (got) { hit = true; break; }
        await sleep(300);
      }
      if (!hit) {
        const cur = await ev(`(() => {
          const r = document.querySelector('.screen-carousel');
          return r ? [...r.classList].join(' ') : 'NO-ROOT';
        })()`);
        console.log(`  ⚠ 等 tpl-${wantTpl} 超时，当前 ${cur} —— 本次采样可能不是目标模板`);
      }
    }
    await sleep(500);
  };

  /** 一次读齐：遮罩层 / 卡片 / 照片 / 时间轴变量的关键计算样式 */
  const probe = `(() => {
    const root = document.querySelector('.screen-carousel');
    const bed = root && root.querySelector('.carousel-bed');
    const bedIn = bed && bed.querySelector('.carousel-bed-item.is-in');
    const act = root && root.querySelector('.carousel-slide.active');
    const card = act && act.querySelector('.carousel-card');
    const img = act && act.querySelector('.carousel-img');
    if (!root || !act || !img) return null;
    const frameBgEl = act.querySelector('.carousel-card-bg');
    const frameEl = act.querySelector('.carousel-frame');
    const gcs = (el) => (el ? getComputedStyle(el) : null);
    const i = gcs(img), c = gcs(card), s = gcs(act), fr = gcs(frameEl);
    const fb = gcs(frameBgEl);
    const maskEl = bedIn ? bedIn.firstElementChild : null;
    const m = gcs(maskEl);
    const ir = img.getBoundingClientRect(), sr = act.getBoundingClientRect();
    const contentW = sr.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    const contentH = sr.height - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom);
    return {
      rootCls: [...root.classList].join(' '),
      imgCls: [...img.classList].join(' '),
      slidePadTop: s.paddingTop,
      cardBg: c ? c.backgroundColor : 'none',
      // 模板底色已经**从卡片搬到 .carousel-card-bg**（卡片是撑满 stage-pad 的，
      // 底色挂它上面会铺成一整块挡住动态背景）。判相框底色要看这里。
      frameBg: fb ? fb.backgroundColor : 'none',
      frameBgImg: fb ? (fb.backgroundImage || '') : 'none',
      imgBorderTop: i.borderTopWidth,
      imgBorderColor: i.borderTopColor,
      imgRadius: i.borderTopLeftRadius,
      imgBg: i.backgroundColor,
      imgAnim: i.animationName,
      // 相框层的动画名（kenburns 等「整体推近」类动画挂这里，见 globals.css）
      frameAnim: fr ? fr.animationName : 'none',
      imgFilter: i.filter,
      imgShadow: i.boxShadow,
      imgMask: i.getPropertyValue('mask-image') || i.getPropertyValue('-webkit-mask-image') || 'none',
      imgFit: i.objectFit,
      imgPos: i.objectPosition,
      imgFocus: img.dataset.focus || '',
      hasBed: Boolean(bed),
      bedMask: bed ? (bed.dataset.mask || '') : '',
      maskCls: maskEl ? [...maskEl.classList].join(' ') : '',
      maskOpacity: m ? +m.opacity : null,
      maskBg: m ? m.backgroundColor : null,
      maskBgImg: m ? (m.backgroundImage || '') : null,
      maskBackdrop: m ? (m.backdropFilter !== 'none' ? m.backdropFilter : (m.getPropertyValue('-webkit-backdrop-filter') || 'none')) : null,
      carouselMs: s.getPropertyValue('--carousel-ms').trim(),
      slideAnimDur: s.animationDuration,
      bedAnimDur: bedIn ? gcs(bedIn).animationDuration : null,
      natRatio: img.naturalHeight ? +(img.naturalWidth / img.naturalHeight).toFixed(4) : 0,
      shownRatio: ir.height ? +(ir.width / ir.height).toFixed(4) : 0,
      fillsW: Math.abs(ir.width - contentW) <= 2,
      fillsH: Math.abs(ir.height - contentH) <= 2,
      size: Math.round(ir.width) + 'x' + Math.round(ir.height) + ' / ' + Math.round(contentW) + 'x' + Math.round(contentH),
    };
  })()`;

  /**
   * 全程**先停住轮播**再测。
   *
   * 本脚本 33 项要跑 ~3 分钟，而照片墙每 `intervalSeconds` 会自动翻一张 ——
   * 中途换到一张比例不同的照片，「照片尺寸」这类判据必然假红（实测 ⑨ 量到
   * 552x801 / 892x669 两组完全不同的尺寸，就是中途翻了页）。
   * 暂停不影响跳张与改配置，所以对其它判据没有副作用。
   */
  const pausedAtStart = await (async () => {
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
  if (!pausedAtStart) await photoCtrl('pause');

  // ============================================================
  console.log('\n============ ① 12 个相框 ============');
  console.log(`${pad('相框', 11)}${pad('装配类名', 20)}${pad('特征', 34)}结论`);
  let tplOk = 0;
  for (const [value, check, detail] of TEMPLATES) {
    if (imgCount <= 0) break;
    await setCfg({ template: value, effect: 'fade', fit: 'contain', mask: 'blur', intervalSeconds: 60 });
    await openScreen(value);
    const p = await ev(probe);
    if (!p || p.__err) { console.log(`${pad(value, 11)}量不到，跳过`); continue; }
    const pass = check(p);
    if (pass) tplOk += 1;
    const cls = p.rootCls.split(' ').filter((x) => x.startsWith('tpl-')).join(',') || '—';
    console.log(`${pad(value, 11)}${pad(cls, 20)}${pad(detail(p), 34)}${pass ? '✓' : '✗'}`);
    report.push([`相框 ${value}`, pass]);
  }
  if (imgCount > 0) console.log(`  → ${tplOk}/${TEMPLATES.length} 个相框生效`);

  // ============================================================
  console.log('\n============ ② 2 种显示方式 ============');
  for (const [mode, wantFit] of [['contain', 'contain'], ['face', 'cover']]) {
    if (imgCount <= 0) { console.log('  照片墙为空，跳过'); break; }
    await setCfg({ template: 'full', fit: mode, mask: 'blur', intervalSeconds: 60 });
    await openScreen();
    if (mode === 'face') {
      for (let i = 0; i < 24; i += 1) {
        const has = await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide.active .carousel-img[data-focus]'))`);
        if (has) break;
        await sleep(250);
      }
    }
    const p = await ev(probe);
    if (!p || p.__err) { console.log(`${pad(mode, 9)}量不到，跳过`); continue; }
    const fitOk = p.imgFit === wantFit;
    const ratioOk = mode === 'contain' ? Math.abs(p.natRatio - p.shownRatio) < 0.03 : (p.fillsW && p.fillsH);
    const focusOk = mode === 'face' ? Boolean(p.imgFocus) : true;
    const pass = fitOk && ratioOk && focusOk;
    console.log(`  ${pad(mode, 9)} 前景 ${pad(p.imgFit, 8)} 尺寸 ${pad(p.size, 24)} ` +
      (mode === 'face' ? `焦点 ${p.imgFocus}（object-position ${p.imgPos}）` : `比例差 ${Math.abs(p.natRatio - p.shownRatio).toFixed(4)}`));
    console.log(`  → ${pass ? (mode === 'contain' ? '完整显示、未裁剪 ✓' : '铺满容器且按主体定位 ✓') : '不符合预期 ✗'}`);
    report.push([`显示方式 ${mode}`, pass]);
  }

  // ============================================================
  console.log('\n============ ③ 7 种遮罩（照片与背景之间） ============');
  await setCfg({ fit: 'contain', maskColor: '#101018', maskOpacity: 60 });
  let maskOk = 0;
  for (const [value, check, detail] of MASKS) {
    if (imgCount <= 0) break;
    await setCfg({ template: 'frame', fit: 'contain', mask: value, maskOpacity: 60, intervalSeconds: 60 });
    await openScreen();
    const p = await ev(probe);
    if (!p || p.__err) { console.log(`${pad(value, 10)}量不到，跳过`); continue; }
    const pass = check(p);
    if (pass) maskOk += 1;
    console.log(`${pad(value, 10)}bed=${pad(p.hasBed ? '有' : '无', 3)} ${pad(p.maskCls || '—', 34)}${pad(detail(p), 32)}${pass ? '✓' : '✗'}`);
    report.push([`遮罩 ${value}`, pass]);
  }
  if (imgCount > 0) console.log(`  → ${maskOk}/${MASKS.length} 种遮罩装配正确`);

  // ============================================================
  console.log('\n============ ④ 遮罩透明度生效 ============');
  if (imgCount > 0) {
    const measured = [];
    for (const op of [100, 20]) {
      await setCfg({ mask: 'blur', maskOpacity: op, intervalSeconds: 60 });
      await openScreen();
      const p = await ev(probe);
      measured.push({ op, got: p && !p.__err ? p.maskOpacity : null });
    }
    console.log(`  后台 100% → 遮罩层 opacity ${measured[0].got}（期望 1）`);
    console.log(`  后台  20% → 遮罩层 opacity ${measured[1].got}（期望 0.2）`);
    const pass = measured.every((x) => x.got !== null && Math.abs(x.got - x.op / 100) < 0.02);
    console.log(`  → ${pass ? '透明度跟着设置走 ✓' : '透明度没生效 ✗'}`);
    report.push(['遮罩透明度生效', pass]);
  } else {
    console.log('  照片墙为空，跳过');
  }

  // ============================================================
  console.log('\n============ ⑤ 过渡时长 0–2000ms ============');
  for (const [set, want, note] of [[2000, '2000ms', '上限保留'], [0, '0ms', '0 = 直接切换'], [9999, '2000ms', '越界被夹到上限']]) {
    await setCfg({ transitionMs: set, effect: 'cube', mask: 'blur', intervalSeconds: 60 });
    await openScreen();
    const p = await ev(probe);
    const got = p && !p.__err ? p.carouselMs : null;
    const pass = got === want;
    console.log(`  后台 ${pad(String(set), 5)} → --carousel-ms ${pad(got || '—', 8)} 动画时长 ${pad(p?.slideAnimDur || '—', 6)}（${note}，期望 ${want}）${pass ? '✓' : '✗'}`);
    report.push([`过渡时长 ${set}ms`, pass]);
  }

  // ============================================================
  console.log('\n============ ⑥ 随机动画（effect=random）============');
  if (imgCount > 1) {
    // 先停住轮播再跳张：tick 的自动推进会在这两次跳张之间偷偷 +1 个 seq，
    // 于是「上一张真正用过的动画」不再是 seq-1，判据会假红（并行跑别的脚本时尤其明显）。
    const before = await fetch(`${API}/config/screen-state`).then((r) => r.json()).catch(() => null);
    const wasPaused = (() => {
      const raw = before?.data?.snapshot;
      try {
        const s = typeof raw === 'string' ? JSON.parse(raw) : raw;
        return Boolean(s?.photo?.paused);
      } catch {
        return false;
      }
    })();
    const ctrl = (action) =>
      fetch(`${API}/admin/api/screen/photo-ctrl?action=${action}`, { method: 'POST', headers: auth });
    await ctrl('pause');

    // 显式给一个短过渡：⑤ 最后把 transitionMs 设成了 9999（夹到 2000ms），
    // 若沿用，跳张后 900ms 采样时上一张还在播出场、下一张还没走完 —— 采样窗口里
    // 同时存在两张在动，读到的 fx 归属就不确定了。400ms 保证每次切换都在采样前收尾。
    await setCfg({ effect: 'random', fit: 'contain', mask: 'blur', transitionMs: 400, intervalSeconds: 60 });
    await openScreen();
    const seq = [];
    const steps = Math.min(6, imgCount);
    for (let i = 0; i < steps; i += 1) {
      await jump(i % imgCount);
      await sleep(1100);
      const fx = await ev(`(() => {
        const a = document.querySelector('.screen-carousel .carousel-slide.active');
        return a ? ([...a.classList].find((c) => c.startsWith('fx-')) || '—') : '—';
      })()`);
      seq.push(fx);
    }
    if (!wasPaused) await ctrl('resume');
    console.log(`  连续 ${steps} 张：${seq.join(' → ')}${wasPaused ? '' : '（测完已恢复轮播）'}`);

    // 判据按 randomFx 的**真实契约**写，不要用「相邻不重样」：
    // randomFx 是 seq 的纯函数，只禁 seq-1..4 这四档，而 jump(i) 产生的 seq 并不连续
    // （暂停态下 tick 仍可能插一脚，实测 seq 差最大到 5+），步长超过 4 时相邻两张
    // 用到同一个动画是**合法**结果。历史上这里按「相邻不重样」判，只要 seq 跳了 5 档就假红。
    // 真正要测的两件事：
    //   ① 覆盖：多个不同 seq  
    //   ② 散度：动画种类足够多（不是退化成「按顺序轮」或恒定）
    const distinct = new Set(seq).size;
    const noGap = seq.every((v) => v !== '—');
    const pass = noGap && distinct >= 3;
    const repeats = seq.filter((v, i) => i > 0 && v === seq[i - 1]).length;
    console.log(
      `  不同动画 ${distinct} 种 · 相邻重样 ${repeats} 处（步长 >4 时属合法）· 全部识别 ${noGap ? '是' : '否'}`
      + ` → ${pass ? '各自随机 ✓' : '随机性不足 ✗'}`,
    );
    report.push(['随机动画每张不同', pass]);
  } else {
    console.log('  SKIP  照片墙不足 2 张');
  }

  // ============================================================
  console.log('\n============ ⑦ 历史显示方式值兜底 ============');
  for (const [legacy, wantCls, wantFit] of [['auto', 'fill-contain', 'contain'], ['gradient', 'fill-contain', 'contain'], ['crop', 'fill-face', 'cover']]) {
    if (imgCount <= 0) { console.log('  照片墙为空，跳过'); break; }
    await setCfg({ fit: legacy, template: 'full', mask: 'blur', intervalSeconds: 60 });
    await openScreen('full');
    const p = await ev(probe);
    if (!p || p.__err) { console.log(`${pad(legacy, 10)}量不到，跳过`); continue; }
    const pass = p.imgCls.includes(wantCls) && p.imgFit === wantFit;
    console.log(`  旧值 ${pad(legacy, 9)} → ${pad(p.imgCls, 24)} object-fit ${pad(p.imgFit, 8)}${pass ? '✓' : '✗'}`);
    report.push([`历史值 ${legacy} 兜底`, pass]);
  }

  // ============================================================
  console.log('\n============ ⑧ 联动：铺满 / 全屏 自动关闭遮罩 ============');
  if (imgCount > 0) {
    // 前提：其余组合下遮罩是**会**装配的（否则下面的「不装配」判据恒真、测不出东西）
    const CASES = [
      ['基准（非全屏 + 完整显示）', { template: 'frame', fit: 'contain', mask: 'blur' }, true],
      ['相框=全屏', { template: 'full', fit: 'contain', mask: 'blur' }, false],
      ['显示方式=智能聚焦（铺满）', { template: 'frame', fit: 'face', mask: 'blur' }, false],
    ];
    let linkOk = 0;
    for (const [name, cfg, wantBed] of CASES) {
      await setCfg({ ...cfg, intervalSeconds: 60 });
      await openScreen();
      if (cfg.fit === 'face') {
        for (let i = 0; i < 16; i += 1) {
          const has = await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide.active .carousel-img[data-focus]'))`);
          if (has) break;
          await sleep(250);
        }
      }
      const p = await ev(probe);
      if (!p || p.__err) { console.log(`  ${pad(name, 26)}量不到，跳过`); continue; }
      const pass = p.hasBed === wantBed;
      if (pass) linkOk += 1;
      console.log(`  ${pad(name, 26)}遮罩${pad(p.hasBed ? '有' : '无', 3)}期望 ${wantBed ? '有' : '无'} ${pass ? '✓' : '✗'}`);
      report.push([`联动 ${name}`, pass]);
    }
    console.log(`  → ${linkOk}/${CASES.length} 项联动正确`);
  } else {
    console.log('  照片墙为空，跳过');
  }

  // ============================================================
  console.log('\n============ ⑨ 换相框照片尺寸一致（描边不再挤照片）============');
  if (imgCount > 0) {
    // 同一档舞台留白（6vh 8vw）的相框：照片尺寸必须一致。
    // 把边框改成 ring 之前，边框越粗照片越小 —— 实测极差 48px。
    // 拍立得不在其列：它的相纸留白是刻意的造型，本来就比别人小一圈。
    const SAME_PAD = ['frame', 'gold', 'neon', 'vintage', 'shadow', 'heart', 'circle'];
    const got = [];
    for (const tpl of SAME_PAD) {
      // 必须把 effect 钉成 fade：上面 ⑥ 把动画设成了 random，而缩放/旋转类入场动画会
      // 把 getBoundingClientRect 撑大（实测同一张照片量出 768x1069 与 694x966 两组数）。
      // fade 只动 opacity，矩形 == 布局盒，量的才是「照片到底多大」。
      await setCfg({ template: tpl, fit: 'contain', mask: 'blur', effect: 'fade', intervalSeconds: 60 });
      await openScreen(tpl);
      const p = await ev(probe);
      if (!p || p.__err) { console.log(`  ${pad(tpl, 10)}量不到，跳过`); continue; }
      const [w, h] = p.size.split(' / ')[0].split('x').map(Number);
      got.push({ tpl, w, h });
      console.log(`  ${pad(tpl, 10)}照片 ${pad(`${w}x${h}`, 12)}卡片 ${p.size.split(' / ')[1]}`);
    }
    if (got.length >= 5) {
      const ws = got.map((g) => g.w);
      const hs = got.map((g) => g.h);
      const spreadW = Math.max(...ws) - Math.min(...ws);
      const spreadH = Math.max(...hs) - Math.min(...hs);
      const pass = spreadW <= 3 && spreadH <= 3;
      console.log(`  照片尺寸极差：宽 ${spreadW}px · 高 ${spreadH}px（≤3px 视为一致）`);
      console.log(`  → ${pass ? '换相框照片尺寸一致 ✓' : '照片仍随相框变化 ✗'}`);
      report.push(['换相框照片尺寸一致', pass]);
    }
  } else {
    console.log('  照片墙为空，跳过');
  }

  // ------------------------------------------------------------
  console.log('\n============================================================');
  const failed = report.filter(([, ok]) => !ok);
  console.log(`汇总：${report.length - failed.length} / ${report.length} 项通过` +
    (failed.length ? ` · 未通过：${failed.map(([n]) => n).join('、')}` : ''));

  if (!pausedAtStart) await photoCtrl('resume');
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
  console.log('已还原原有配置');
} finally {
  killTree(edge.pid);
}
