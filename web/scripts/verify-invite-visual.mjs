/**
 * 邀请函视觉增强验收（2026-11-05）
 *
 * 钉住四件事，全部是「改起来很容易被顺手删掉」的东西：
 *   ① 无照片封面 → 走「纸纹海报」而不是「白字压脏灰」；
 *   ② 有照片封面 → 有暗角、文字动画在跑；
 *   ③ 图片入场 → 用 clip-path「揭开」，且不碰 img 的 transform（焦点缩放是内联的）；
 *   ④ 板块标题分层：英文小标字距收拢 + 标题上浮 + 分隔线展开。
 *
 * 为什么必须测「无照片」这条路径：演示库有照片时它永远不会触发，
 * 而用户第一次打开邀请函（还没传照片）看到的恰恰是它。
 *
 * 用法：node scripts/verify-invite-visual.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WEB = 'http://127.0.0.1:3000';
const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 9487;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) { pass += 1; console.log(`  ✓ ${name}${extra ? ' · ' + extra : ''}`); }
  else { fail += 1; console.log(`  ✗ ${name}${extra ? ' · ' + extra : ''}`); }
};

// ---------------------------------------------------------------- ① 静态检查
console.log('\n===== ① 样式表里确实有这套层 =====');
const scrollCss = readFileSync(path.join(ROOT, 'public/invite/public/css/scroll-common.css'), 'utf8');
const tplCss = readFileSync(path.join(ROOT, 'public/invite/public/css/tpl-common.css'), 'utf8');
const tplJs = readFileSync(path.join(ROOT, 'public/invite/public/js/invite-tpl.js'), 'utf8');

check('scroll-common：板块标题分层（en 字距收拢）',
  scrollCss.includes('letter-spacing: 0.72em') && scrollCss.includes('letter-spacing: 0.44em'));
/*
  ★ 防回归：标题入场必须**两种挂法都支持**。
    声明式模板是 `<section class="reveal"><div class="sec-head">`（祖先 reveal），
    手写页是 `<div class="sec-head reveal">`（自身 reveal）。
    只写前者时，手写页所有板块标题 opacity:0 但**仍占位**，页面上表现为一大块空白
    —— 2026-11-05 实际踩到，chinese 顶部空出 340px。
*/
check('scroll-common：标题入场支持「祖先 reveal」与「自身 reveal」两种挂法',
  scrollCss.includes('.reveal.in .sec-head .en') && scrollCss.includes('.sec-head.reveal.in .en')
  && scrollCss.includes('.reveal.in .sec-head h2') && scrollCss.includes('.sec-head.reveal.in h2'));
check('scroll-common：分隔线 scaleX 展开',
  /\.sec-head \.rule\s*\{[^}]*transform:\s*scaleX\(0\)/.test(scrollCss));
check('scroll-common：图片入场用 clip-path，且限定在 .reveal 内',
  /\.reveal \.ip-frame\s*\{[^}]*clip-path:\s*inset\(0 0 100% 0\)/.test(scrollCss)
  && !/(^|\n)\.ip-frame\s*\{[^}]*opacity:\s*0/.test(scrollCss));
check('scroll-common：多图错开入场（nth-child 延迟）',
  /\.reveal \.tpl-grid > \*:nth-child\(2\)[^}]*transition-delay:\s*0\.09s/.test(scrollCss));
check('scroll-common：有 prefers-reduced-motion 降级',
  /prefers-reduced-motion: reduce/.test(scrollCss) && /clip-path:\s*none/.test(scrollCss));

check('tpl-common：无照片封面走纸纹（data-empty-cover）',
  /\.tpl-cover\[data-empty-cover\] \.tpl-cover-frame\s*\{[^}]*radial-gradient/.test(tplCss)
  && /\.tpl-cover\[data-empty-cover\] \.tpl-cover-inner\s*\{[^}]*color:\s*var\(--tpl-ink\)/.test(tplCss));
check('tpl-common：无照片时不要暗角',
  /\.tpl-cover\[data-empty-cover\]::after\s*\{\s*display:\s*none/.test(tplCss));
check('tpl-common：封面文字分层动画（小标/姓名/日期三档延迟）',
  /@keyframes tplCoverKickerIn/.test(tplCss) && /@keyframes tplCoverNamesIn/.test(tplCss)
  && /\.tpl-cover-date \{ animation: tplCoverFadeUp[^}]*0\.8s/.test(tplCss));
check('tpl-common：有照片封面加暗角（径向渐变，不是 filter）',
  /\.tpl-cover::after\s*\{[^}]*radial-gradient/.test(tplCss) && !/filter:/.test(tplCss.split('视觉增强层')[1] || ''));
check('invite-tpl.js：无照片时给封面挂 data-empty-cover',
  /if \(!photoUrlFor\(o\.slot \|\| 1\)\) sec\.setAttribute\('data-empty-cover', '1'\)/.test(tplJs));

/* 拼贴：**必须是 2 列等分**（2026-11-05 用户「一大一小不好看」）。
   早先 6 列基准 + big/tall/wide 跨格，390 宽下比例失控（大图 214×376、窄图 106×376）。
   这条同时钉住「别再退回 6 列」和「data-span 不许再改变占格」。 */
/* 这里用「子串包含」而不是正则：CSS 里的花括号/斜杠在正则里要转义两层，
   一旦写歪就是 SyntaxError（本文件就被这么坑过一次）。规则本身是稳定字面量，
   用 includes 反而更难写错、报错信息也更好读。 */
check('tpl-common：拼贴是 2 列基准（不是 6 列错落）',
  tplCss.includes('grid-template-columns: repeat(2, minmax(0, 1fr))')
  && !tplCss.includes('repeat(6, minmax'));
check('tpl-common：拼贴格子统一 4:5 且 data-span 被钉回 auto',
  tplCss.includes('aspect-ratio: 4 / 5')
  && tplCss.includes('.tpl-collage-frame[data-span]'));
check('tpl-common：主图版式（lead）首图横跨两列',
  tplCss.includes('.tpl-collage[data-layout="lead"]')
  && tplCss.includes('grid-column: 1 / -1'));
check('invite-tpl.js：拼贴按位置给比例（主图 16:9 / 其余 4:5）',
  tplJs.includes("lead ? '16:9' : '4:5'") && tplJs.includes('data-layout'));
check('tpl-common：轮播单张 86%（露下一张，读得出「可左滑」）',
  tplCss.includes('flex: 0 0 86%'));
check('tpl-common：倒计时数字变化有跳动动画',
  tplCss.includes('.tpl-count-num.tpl-count-tick') && tplCss.includes('@keyframes tplCountTick'));
check('scroll-common：入场缩放走独立 scale 属性（不与 hover 的 transform 抢）',
  scrollCss.includes('scale: 1.045') && scrollCss.includes('scale: 1;'));
check('scroll-common：揭开时有一道扫光',
  scrollCss.includes('@keyframes tplFrameScan'));

// 手写版三套
for (const [tpl, marker] of [
  ['chinese', /@keyframes coverNamesIn/],
  ['ins', /@keyframes insNamesIn/],
  ['modern', /@keyframes mHeroNamesIn/],
]) {
  const html = readFileSync(path.join(ROOT, `public/invite/${tpl}/index.html`), 'utf8');
  check(`${tpl}：封面有分层入场动画`, marker.test(html));
}
const chineseHtml = readFileSync(path.join(ROOT, 'public/invite/chinese/index.html'), 'utf8');
check('chinese：金框 + 光晕 + 远山三层装饰',
  /\.cover::before\s*\{[^}]*border:\s*1px solid rgba\(220, 185, 106/.test(chineseHtml)
  && /\.cover-glow\s*\{/.test(chineseHtml) && /\.cover-mountain\s*\{/.test(chineseHtml));
check('chinese：灯笼仍是绝对定位（别被 z-index 规则顺手改成 relative）',
  /\.cover \.lantern \{ z-index: 2; \}/.test(chineseHtml)
  && !/\.cover \.lantern[^{]*\{[^}]*position:\s*relative/.test(chineseHtml));

// ---------------------------------------------------------------- ② 运行时
const profile = mkdtempSync(path.join(tmpdir(), 'edge-visual-'));
const edge = spawn(EDGE,
  ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: 'ignore' });

let ws;
try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* 等 */ }
    if (i > 40) throw new Error('DevTools 没起来');
    await sleep(250);
  }
  const listInfo = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  ws = new WebSocket(listInfo.find((t) => t.type === 'page').webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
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

  async function openPage(url) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    await send('Network.enable', {}, sessionId);
    await send('Network.setCacheDisabled', { cacheDisabled: true }, sessionId);
    await send('Emulation.setDeviceMetricsOverride',
      { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, sessionId);
    await send('Page.navigate', { url }, sessionId);
    const ev = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
      if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
      return r.result.value;
    };
    // 等封面渲染出来（模板是脚本渲染的，不是服务端直出）
    for (let i = 0; i < 40; i += 1) {
      if (await ev(`!!document.querySelector('.tpl-cover')`)) break;
      await sleep(300);
    }
    return { ev, close: () => send('Target.closeTarget', { targetId }) };
  }

  const PROBE = `(() => {
    const cover = document.querySelector('.tpl-cover');
    const inner = document.querySelector('.tpl-cover-inner');
    const names = document.querySelector('.tpl-cover-names');
    const date = document.querySelector('.tpl-cover-date');
    const frame = document.querySelector('.tpl-cover-frame');
    const cs = (el) => (el ? getComputedStyle(el) : null);
    return {
      hasCover: !!cover,
      empty: cover ? cover.hasAttribute('data-empty-cover') : null,
      innerColor: inner ? cs(inner).color : null,
      namesAnim: names ? cs(names).animationName : null,
      dateAnim: date ? cs(date).animationName : null,
      frameBg: frame ? cs(frame).backgroundImage.slice(0, 60) : null,
      coverVignette: cover ? cs(cover, '::after') : null,
    };
  })()`;

  console.log('\n===== ② 有照片：暗角 + 文字动画在跑 =====');
  const withPhoto = await openPage(`${WEB}/invite/cream?__edit=1`);
  for (let i = 0; i < 20; i += 1) {
    if (await withPhoto.ev(`!!document.querySelector('.tpl-cover-frame img')`)) break;
    await sleep(300);
  }
  const a = await withPhoto.ev(PROBE);
  check('有照片时不挂 data-empty-cover', a?.empty === false, JSON.stringify(a?.empty));
  check('姓名有入场动画（tplCoverNamesIn）',
    typeof a?.namesAnim === 'string' && a.namesAnim.includes('tplCoverNamesIn'), a?.namesAnim);
  check('日期有入场动画（tplCoverFadeUp）',
    typeof a?.dateAnim === 'string' && a.dateAnim.includes('tplCoverFadeUp'), a?.dateAnim);
  const vignette = await withPhoto.ev(`(() => {
    const s = getComputedStyle(document.querySelector('.tpl-cover'), '::after');
    return { text: s.backgroundImage, display: s.display };
  })()`);
  check('封面有暗角（::after 径向渐变，且没被隐藏）',
    typeof vignette?.text === 'string' && vignette.text.includes('radial-gradient') && vignette.display !== 'none',
    (vignette?.text || '').slice(0, 46));
  await withPhoto.close();

  console.log('\n===== ③ 无照片（传空草稿）：纸纹海报 + 深色字 =====');
  const empty = await openPage(`${WEB}/invite/cream?__edit=1&__draft=%5B%5D`);
  const b = await empty.ev(PROBE);
  check('挂上 data-empty-cover', b?.empty === true, JSON.stringify(b?.empty));
  check('封面底改成多层渐变（不是纯色）',
    typeof b?.frameBg === 'string' && b.frameBg.includes('radial-gradient'), (b?.frameBg || '').slice(0, 40));
  const inkRgb = await empty.ev(`(() => {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--tpl-ink').trim();
    return v;
  })()`);
  check('文字用主题墨色而不是写死白色（inner color ≠ rgb(255,255,255)）',
    typeof b?.innerColor === 'string' && b.innerColor !== 'rgb(255, 255, 255)',
    `inner=${b?.innerColor} ink=${inkRgb}`);
  check('无照片时不显示暗角',
    (await empty.ev(`getComputedStyle(document.querySelector('.tpl-cover'), '::after').display`)) === 'none');
  await empty.close();

  console.log('\n===== ④ 图片入场：clip-path 揭开，不碰 img transform =====');
  const page = await openPage(`${WEB}/invite/film?__edit=1`);
  for (let i = 0; i < 30; i += 1) {
    if (await page.ev(`document.querySelectorAll('.tpl-collage .ip-frame').length >= 3`)) break;
    await sleep(300);
  }
  const clip = await page.ev(`(() => {
    const f = document.querySelector('.tpl-collage .ip-frame');
    if (!f) return null;
    const before = getComputedStyle(f).clipPath;
    f.closest('.reveal')?.classList.add('in');
    return { before, hasReveal: !!f.closest('.reveal') };
  })()`);
  // computed 值不同浏览器写法不同（inset(0px 0px 100%) / inset(0px 0px 100% 0px)），
  // 只认「是 inset 且底部是 100%」，别写死整串。
  check('拼贴里的图片槽带 clip-path 初值（inset 底部 100%）',
    typeof clip?.before === 'string' && clip.before.includes('inset') && clip.before.includes('100%'),
    clip?.before);
  check('图片槽确实在 .reveal 里（否则入场永不触发）', clip?.hasReveal === true);
  await sleep(1500);
  const after = await page.ev(`(() => {
    const f = document.querySelector('.tpl-collage .ip-frame');
    const img = f ? f.querySelector('img') : null;
    return {
      clip: f ? getComputedStyle(f).clipPath : null,
      imgTransform: img ? img.style.transform || getComputedStyle(img).transform : null,
    };
  })()`);
  check('标 in 之后裁剪归零（inset 0px = 完全露出）',
    typeof after?.clip === 'string' && /inset\(0px\)|inset\(0px 0px 0px 0px\)/.test(after.clip), after?.clip);
  check('img 自身的 transform 没被入场动画污染（焦点缩放是内联的）',
    after?.imgTransform === null || after?.imgTransform === 'none' || !String(after.imgTransform).includes('matrix'),
    String(after?.imgTransform).slice(0, 40));

  /*
    拼贴版式（2026-11-05 第二轮）：1 张横幅主图 + 4 张竖图。
    判据不能只看「同宽同高」了 —— 现在主图本来就该更宽。改判三件事：
      ① 一共 5 张；② 首图宽度 ≈ 两倍小图（确实横跨两列）；
      ③ 其余 4 张彼此同宽同高（**这才是「不乱」的实质**：行内比例一致）。
  */
  const cells = await page.ev(`(() => {
    const els = [...document.querySelectorAll('.tpl-collage .tpl-collage-frame')];
    if (!els.length) return null;
    const r = els.map((e) => e.getBoundingClientRect());
    const lead = els[0].hasAttribute('data-lead');
    const rest = r.slice(1);
    return {
      n: els.length, lead,
      leadW: Math.round(r[0].width), leadH: Math.round(r[0].height),
      cellW: Math.round(rest[0].width), cellH: Math.round(rest[0].height),
      sameW: rest.every((x) => Math.abs(x.width - rest[0].width) < 1.5),
      sameH: rest.every((x) => Math.abs(x.height - rest[0].height) < 1.5),
      rows: [...new Set(r.map((x) => Math.round(x.top)))].length,
    };
  })()`);
  check('拼贴是「1 横幅主图 + 4 竖图」（5 张、主图确实横跨两列）',
    !!cells && cells.n === 5 && cells.lead === true && cells.leadW > cells.cellW * 1.9,
    JSON.stringify(cells));
  check('拼贴的 4 张小图同宽同高（行内比例一致，不乱）',
    !!cells && cells.sameW && cells.sameH, JSON.stringify(cells));

  /*
    分享兜底（2026-11-05）：没有 JS-SDK 时微信分享卡片取的是**当时页面的 document.title**，
    而 8 套模板的 <title> 都写死「婚礼邀请函」。所以配置一到就要把它换掉，
    并补一条 meta description（微信有时拿它当描述）。
    判据刻意不写死姓名：配置随时会改，这里只要求「不再是那句通用标题」。
  */
  const meta = await page.ev(`(() => {
    const m = document.querySelector('meta[name="description"]');
    return { title: document.title, desc: m ? m.getAttribute('content') : '' };
  })()`);
  check('分享兜底：document.title 被配置覆盖（不再是默认「婚礼邀请函」）',
    !!meta?.title && meta.title !== '婚礼邀请函' && meta.title.length >= 6, meta?.title);
  check('分享兜底：补了 meta description（日期 · 地点）',
    String(meta?.desc || '').length > 0, String(meta?.desc).slice(0, 34));
  await page.close();
} finally {
  try { ws?.close(); } catch { /* 忽略 */ }
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}

console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
process.exit(fail ? 1 : 0);
