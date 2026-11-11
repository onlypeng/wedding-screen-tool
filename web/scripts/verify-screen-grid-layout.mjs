#!/usr/bin/env node
/**
 * 大屏控制台 · 固定布局验收（2026-10-27 用户拍板「恢复固定布局」后重写）。
 *
 * 钉住四件事：
 *   ① **固定网格**：6 个槽位（环节编排+互动已合并成一张卡）按设计顺序渲染，**没有任何布局调整入口**
 *      （可调网格 GridLayoutGrid / 布局编辑模式已整套下线）；
 *   ② **图片/音乐/视频三卡等高**（列表区固定高度 + 槽位 height:100% 传导）；
 *   ③ **⤢ 弹出钮在右侧让位条**，与卡片本体零重叠（不挡原功能按钮）；
 *   ④ **预览关闭后收成通栏横条**（不再占一整格，下面的卡上移）。
 *
 * 跑法：node scripts/verify-screen-grid-layout.mjs（需 8899 + 3000 都在跑）
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB_BASE = process.env.WEB_BASE || 'http://127.0.0.1:3000';
const PWD = 'test-admin-pwd';
const PORT = 9423;

let pass = 0;
let fail = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    failures.push(name);
    console.log(`  ✗ ${name}${detail ? ` —— ${detail}` : ''}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (rel) => readFileSync(path.join(ROOT, rel), 'utf8');

/** 设计顺序（固定，不可调）
 *  2026-10-30：环节编排 + 互动控制台合并成一张卡 `cueInteract`（卡内上下各占 50%），
 *  卡片总数 7 → 6。4 列下 = 预览(1) + 快捷(1) + 合并卡(2) 填满第一行，
 *  图片/音乐/视频（等宽同排）占第二行；3 列下正好 2 × 3 全填满。 */
const DESIGN_ORDER = 'preview,quick,cueInteract,image,music,video';
const ORDER_PROBE = `[...document.querySelectorAll('[data-card-slot]')].map((e) => e.getAttribute('data-card-slot')).join(',')`;

// ---------------------------------------------------------------- ① 静态规则
console.log('\n① 静态规则');
{
  const tab = read('src/components/admin/ScreenControlTab.tsx');
  check('ScreenControlTab：用固定网格 ScreenConsoleGrid（无 GridLayoutGrid）',
    /<ScreenConsoleGrid>/.test(tab) && !/GridLayoutGrid/.test(tab));
  check('ScreenControlTab：布局编辑入口已移除（无 layout-edit / layout-done / 重置按钮）',
    !/data-testid="layout-edit"/.test(tab) && !/data-testid="layout-done"/.test(tab) && !/data-testid="grid-layout-reset"/.test(tab));
  check('ScreenControlTab：工具条标记 data-mode="fixed"', /data-mode="fixed"/.test(tab));
  check('ScreenControlTab：6 个槽位都由 CardSlot 承载 + 传 ⤢ 回调（合并卡吃掉了环节/互动两个格子）',
    (tab.match(/<CardSlot/g) ?? []).length === 6 && /onPopup=\{setPopupId\}/.test(tab));
  check('ScreenControlTab：预览开关回报接进槽位（selfStart 由 previewOpen 决定；通栏档已删）',
    /selfStart=\{!previewOpen\}/.test(tab) && !/span=\{previewOpen/.test(tab));
  check('GridLayoutGrid.tsx 已删除（可调网格下线）',
    !existsSync(path.join(ROOT, 'src/components/admin/screen/GridLayoutGrid.tsx')));

  const slot = read('src/components/admin/screen/CardSlot.tsx');
  check('CardSlot：右侧 24px 让位条（pr-6）+ ⤢ 在让位条内（right-0.5）',
    /pr-6/.test(slot) && /right-0\.5 top-1/.test(slot));
  check('CardSlot：只剩 self-start 档（通栏档 2026-11-03 删除）',
    /self-start/.test(slot) && !/col-span-3/.test(slot));

  const preview = read('src/components/admin/screen/PreviewCard.tsx');
  check('PreviewCard：onOpenChange 回报 + 关闭时 self-start（不被 stretch 拉高）',
    /onOpenChange\?\.\(next\)/.test(preview) && /open \? '' : 'self-start '/.test(preview));

  const img = read('src/components/admin/screen/ImageConsoleCard.tsx');
  const mus = read('src/components/admin/screen/MusicConsoleCard.tsx');
  const vid = read('src/components/admin/screen/VideoConsoleCard.tsx');
  // 2026-11-03：第一行压到自然高后，省下的 ~50px 给了媒体卡列表（360 → 450）。
  // 关键是**三张必须同值**（等高基准），具体数值跟着一屏节奏走。
  check('三卡列表统一 h-[360px]（等高基准）',
    /grid h-\[360px\] shrink-0/.test(img) && /grid h-\[360px\] shrink-0/.test(vid) && /ul className="h-\[360px\] shrink-0/.test(mus));
  check('三卡列表带 data-list-fit（弹窗里可拉伸）',
    (img.match(/data-list-fit/g) ?? []).length >= 1 &&
      (mus.match(/data-list-fit/g) ?? []).length >= 1 &&
      (vid.match(/data-list-fit/g) ?? []).length >= 1);

  const css = read('src/app/globals.css');
  check('globals.css：槽位内卡片 height:100%（拉平同行矮卡）',
    /\.console-panel-body > \.card\s*\{\s*height:\s*100%/.test(css));
  check('globals.css：弹窗内卡片吃满 + 列表可拉伸（.console-popup-body）',
    /\.console-popup-body > \.card/.test(css) && /\.console-popup-body \[data-list-fit\]/.test(css));
}

// ---------------------------------------------------------------- ② CDP 实测
console.log('\n② 真实页面');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = mkdtempSync(path.join(tmpdir(), 'edge-fixed-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });

try {
  for (let i = 0; ; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break;
    } catch { /* 还没起来 */ }
    if (i > 40) throw new Error('devtools 没起来');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
    .find((t) => t.type === 'page').webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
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
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: sid } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sid);
  await send('Runtime.enable', {}, sid);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sid);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  const waitFor = async (expr, label, timeoutMs = 60_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const v = await ev(expr);
      if (v === true || (v && !v.__err && v.ok)) return v;
      if (Date.now() > deadline) {
        console.log(`  ⚠ 等待超时（${label}）`);
        return null;
      }
      await sleep(500);
    }
  };

  await send('Emulation.setDeviceMetricsOverride',
    { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sid);

  const login = await (await fetch(`${API}/manage/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pwd: PWD }),
  })).json();
  const token = login?.data?.token;
  if (!token) throw new Error('登录失败，拿不到 token');
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); } catch (e) {}`,
  }, sid);

  await send('Page.navigate', { url: `${WEB_BASE}/admin` }, sid);
  await waitFor(`!!document.querySelector('[data-tab="screen"]')`, '管理台骨架');
  await ev(`document.querySelector('[data-tab="screen"]').click()`);
  await waitFor(`document.querySelectorAll('[data-card-slot]').length === 6`, '6 个槽位渲染');
  await sleep(2200);

  // ---- a. 固定顺序 + 没有任何布局调整入口
  const order = await ev(ORDER_PROBE);
  check('a：卡片顺序固定为设计顺序', order === DESIGN_ORDER, order);
  const noLayoutUi = await ev(`(() => ({
    edit: !!document.querySelector('[data-testid="layout-edit"]'),
    done: !!document.querySelector('[data-testid="layout-done"]'),
    reset: !!document.querySelector('[data-testid="grid-layout-reset"]'),
    tools: document.querySelectorAll('[data-grid-tools]').length,
    grip: document.querySelectorAll('[data-grid-grip]').length,
    colBtn: document.querySelectorAll('[data-grid-col]').length,
    rowBtn: document.querySelectorAll('[data-grid-row]').length,
    mode: document.querySelector('[data-testid="layout-toolbar"]').getAttribute('data-mode'),
  }))()`);
  check('a：页面无任何布局调整控件（编辑/完成/重置/抓手/列档/行档全无）',
    noLayoutUi.edit === false && noLayoutUi.done === false && noLayoutUi.reset === false &&
      noLayoutUi.tools === 0 && noLayoutUi.grip === 0 && noLayoutUi.colBtn === 0 && noLayoutUi.rowBtn === 0,
    JSON.stringify(noLayoutUi));
  check('a：工具条标记固定模式', noLayoutUi.mode === 'fixed', `mode=${noLayoutUi.mode}`);

  // ---- b. 三卡等高
  const heights = await ev(`(() => {
    const h = (id) => { const s = document.querySelector('[data-card-slot="' + id + '"]'); const c = s && s.querySelector('.card'); return c ? c.offsetHeight : -1; };
    return { image: h('image'), music: h('music'), video: h('video') };
  })()`);
  check('b：图片/音乐/视频三卡等高',
    heights.image > 300 && heights.image === heights.music && heights.music === heights.video,
    JSON.stringify(heights));

  // b2：三卡还必须**在同一行**（4 列 = 4 + 3，第二行整行归这组）。
  // 只断言「等高」不够：不同行也可能凑巧等高（都被列表 360px 封住时），
  // 而同排才是用户「音乐视频和图片控制台高度一致」的实际观感来源。
  const rows = await ev(`(() => {
    const top = (id) => { const s = document.querySelector('[data-card-slot="' + id + '"]'); return s ? Math.round(s.getBoundingClientRect().top) : -1; };
    return { image: top('image'), music: top('music'), video: top('video'), merged: top('cueInteract') };
  })()`);
  check('b：三张媒体卡同排（top 一致），合并卡不在这一行',
    rows.image === rows.music && rows.music === rows.video && rows.merged !== rows.image,
    JSON.stringify(rows));

  // b3：等宽（2026-10-28 用户要求「音乐视频图片控制台宽度一致」，原先音乐卡跨 2 格的做法作废）。
  // 注意 4 列下第二行只剩这 3 张 ⇒ 右下角空 1 格是结构性的，不是漏排；
  // 任何一张跨 2 格都会把行边界打乱（三种跨法都试过，见 CardSlot 文件头）。
  const widths = await ev(`(() => {
    const w = (id) => { const s = document.querySelector('[data-card-slot="' + id + '"]'); return s ? Math.round(s.getBoundingClientRect().width) : -1; };
    return { image: w('image'), music: w('music'), video: w('video') };
  })()`);
  check('b：三张媒体卡等宽（各占 1 格）',
    widths.image > 300 && widths.image === widths.music && widths.music === widths.video,
    JSON.stringify(widths));

  /*
   * b4：合并卡（环节编排 + 互动控制台）上下两半必须**等高**——
   * 用户 2026-10-30 的原话是「高度中间线平均分开」。
   * 靠 `grid-template-rows: 1fr 1fr` 实现（auto 高容器里两行各取较高者 ⇒ 天然平分）；
   * 顺带钉住「两半内容都没被裁」（scrollHeight 不超 clientHeight，超出会出内部滚动条）。
   */
  const split = await ev(`(() => {
    const slot = document.querySelector('[data-card-slot="cueInteract"]');
    if (!slot) return null;
    const halves = [...slot.querySelectorAll('[data-split-half]')];
    return {
      n: halves.length,
      kinds: halves.map((h) => h.getAttribute('data-split-half')),
      h: halves.map((h) => Math.round(h.getBoundingClientRect().height)),
      clip: halves.map((h) => {
        const c = h.querySelector('.card');
        return c ? c.scrollHeight - c.clientHeight : -1;
      }),
    };
  })()`);
  check('b：合并卡两半等高（中间线平分，误差 ≤2px）',
    !!split && split.n === 2 && Math.abs(split.h[0] - split.h[1]) <= 2,
    JSON.stringify(split));
  check('b：合并卡上下顺序 = 环节编排 → 互动控制台',
    !!split && split.kinds[0] === 'cue' && split.kinds[1] === 'interact', JSON.stringify(split?.kinds));
  check('b：两半内容都没被裁（内部无纵向溢出）',
    !!split && split.clip.every((v) => v <= 2), JSON.stringify(split?.clip));

  /*
   * b5：互动卡里的四组玩法**不独占一行**（2026-10-30 用户要求）。
   * 判据用「各组的 top 去重后只剩 2 种」——直接量几何比读 grid 列数更硬：
   * 列数对但换行错（比如某组跨两列）也能被这个抓住。
   */
  const gameRows = await ev(`(() => {
    const wrap = document.querySelector('[data-card="interact"] [data-interact-rows]');
    if (!wrap) return null;
    const cs = getComputedStyle(wrap);
    const groups = [...wrap.querySelectorAll('[data-game]')];
    return {
      display: cs.display,
      cols: cs.gridTemplateColumns.split(' ').filter(Boolean).length,
      n: groups.length,
      rowTops: [...new Set(groups.map((g) => Math.round(g.getBoundingClientRect().top)))].length,
    };
  })()`);
  // 2026-11-03 起 1920（合并卡 842）下是 4 组一行（容器查询 ≥780px），1600/1440 才是 2×2。
  // 判据只约束「不各占一整行」：列数 ≥2 且行数 ≤2（回归成单列时 rowTops 会变成 4）。
  check('b：四组玩法并排（每组不再独占一整行）',
    !!gameRows && gameRows.n === 4 && gameRows.display === 'grid' && gameRows.cols >= 2 && gameRows.rowTops <= 2,
    JSON.stringify(gameRows));

  /*
   * b6：**收紧间距不等于缩小字号**（2026-10-31 用户原话「内容可以再紧凑一点，文字不可变小」）。
   * 这条专门拦「为了压高度顺手把 font-size 调小」——那种改法编译、布局、截图全都正常，
   * 只有现场看着费劲才发现，所以必须由脚本钉住。
   */
  const interactFonts = await ev(`(() => {
    const card = document.querySelector('[data-card="interact"]');
    if (!card) return null;
    const fs = (el) => (el ? Math.round(parseFloat(getComputedStyle(el).fontSize)) : -1);
    const group = card.querySelector('[data-game]');
    return {
      title: fs(group && group.querySelector('span.font-medium')),
      badge: fs(group && group.querySelector('[data-game-state]')),
      button: fs(group && group.querySelector('button')),
      hint: fs(card.querySelector('p')),
    };
  })()`);
  check('b：互动卡字号没被缩小（标题 ≥13px、按钮 ≥12px、徽标与提示 ≥11px）',
    !!interactFonts && interactFonts.title >= 13 && interactFonts.button >= 12 &&
      interactFonts.badge >= 11 && interactFonts.hint >= 11,
    `${JSON.stringify(interactFonts)}（基线：标题 13 / 按钮 12 / 徽标 11 / 提示 11，收紧间距前就是这个数）`);

  /*
   * b7：图片列表的框要「小一点」（2026-10-31）。判据是格子边长——3 列时 115px 太大，
   * 4 列后 85～90px。顺带钉住「一行 4 格」和「图片真的加载了」（naturalWidth > 0），
   * 否则只缩格子不缩图、或者图根本没出来，都会看起来像是「框变小了」。
   * ★ 加载必须轮询：`loading="lazy"` + 服务端首次生成缩略图要几百毫秒到数秒，
   *   拿到节点就量 naturalWidth 会读到 0（这不是回归，是「URL 换上 ≠ 加载完」）。
   */
  const readPhotoCells = `(() => {
    const list = document.querySelector('[data-testid="photo-wall-list"]');
    if (!list) return null;
    const cells = [...list.querySelectorAll('[data-photo-item]')];
    if (!cells.length) return null;
    const r = cells[0].getBoundingClientRect();
    const tops = [...new Set(cells.map((c) => Math.round(c.getBoundingClientRect().top)))];
    const firstRow = cells.filter((c) => Math.round(c.getBoundingClientRect().top) === tops[0]);
    const img = cells[0].querySelector('img');
    return {
      perRow: firstRow.length,
      w: Math.round(r.width),
      h: Math.round(r.height),
      imgW: img ? img.naturalWidth : -1,
    };
  })()`;
  for (let i = 0; i < 20; i += 1) {
    const s = await ev(readPhotoCells);
    if (s && s.imgW > 0) break;
    await sleep(500);
  }
  const photoCells = await ev(readPhotoCells);
  check('b：图片列表一行 5 格、格子边长 ≤ 120px（框变小；3 列后每列 559px，5 列才回到 ~100px）',
    !!photoCells && photoCells.perRow === 5 && photoCells.w <= 120 && photoCells.h <= 120,
    JSON.stringify(photoCells));
  check('b：小格子里的缩略图真的加载了（naturalWidth > 0）',
    !!photoCells && photoCells.imgW > 0, JSON.stringify(photoCells));

  // ---- c. ⤢ 在右侧让位条内，与卡片本体零重叠
  /*
   * c0：循环按钮只显示图标（2026-10-28 用户要求「循环不用显示文字，只显示图标就可以」）。
   * 判据：按钮 textContent 只有一个 emoji（代理对 + 可能的变体选择符 ⇒ ≤3 个 code unit），
   * 且完整模式名必须仍在 title / aria-label 里（否则认不出这个图标是什么意思）。
   */
  const loopBtns = await ev(`(() => {
    const q = (sel) => { const b = document.querySelector(sel); return b ? { text: b.textContent.trim(), title: b.getAttribute('title') || '', label: b.getAttribute('aria-label') || '' } : null; };
    return { music: q('[data-testid="music-mode"]'), video: q('[data-testid="video-loop"]') };
  })()`);
  check('c：音乐循环按钮只显示图标（≤3 字符），模式名在 title/aria-label',
    !!loopBtns?.music && loopBtns.music.text.length > 0 && loopBtns.music.text.length <= 3 &&
      /(单曲循环|顺序播放|随机播放|单次播放)/.test(loopBtns.music.title + loopBtns.music.label),
    JSON.stringify(loopBtns?.music));
  check('c：视频循环按钮只显示图标（≤3 字符），状态名在 title/aria-label',
    !!loopBtns?.video && loopBtns.video.text.length > 0 && loopBtns.video.text.length <= 3 &&
      /循环播放/.test(loopBtns.video.title + loopBtns.video.label),
    JSON.stringify(loopBtns?.video));
  const popupBtn = await ev(`(() => {
    const slot = document.querySelector('[data-card-slot="image"]');
    const card = slot.querySelector('.card');
    const btn = document.querySelector('[data-grid-popup="image"]');
    if (!card || !btn) return null;
    const cr = card.getBoundingClientRect();
    const sr = slot.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    return { cardRight: Math.round(cr.right), btnLeft: Math.round(br.left), btnRight: Math.round(br.right), slotRight: Math.round(sr.right), count: document.querySelectorAll('[data-grid-popup]').length };
  })()`);
  check('c：6 个槽位都有 ⤢', popupBtn && popupBtn.count === 6, `n=${popupBtn?.count}`);
  check('c：⤢ 在右侧让位条内（不与卡片本体重叠、不出槽位）',
    !!popupBtn && popupBtn.btnLeft >= popupBtn.cardRight - 1 && popupBtn.btnRight <= popupBtn.slotRight + 1,
    popupBtn ? `card.right=${popupBtn.cardRight} btn=[${popupBtn.btnLeft},${popupBtn.btnRight}] slot.right=${popupBtn.slotRight}` : 'no btn');

  // ---- d. 关闭预览 ⇒ 收成通栏横条，下面的卡上移
  const beforeClose = await ev(`(() => {
    const p = document.querySelector('[data-card-slot="preview"]');
    const q = document.querySelector('[data-card-slot="quick"]');
    const grid = document.querySelector('[data-testid="screen-console-grid"]');
    return { previewH: p.offsetHeight, span: p.getAttribute('data-span'), quickTop: Math.round(q.getBoundingClientRect().top), gridH: grid ? grid.offsetHeight : -1 };
  })()`);
  await ev(`document.querySelector('[data-testid="preview-close-btn"]').click()`);
  await sleep(900);
  const afterClose = await ev(`(() => {
    const p = document.querySelector('[data-card-slot="preview"]');
    const c = p.querySelector('.card');
    const q = document.querySelector('[data-card-slot="quick"]');
    return {
      slotH: p.offsetHeight,
      cardH: c ? c.offsetHeight : -1,
      selfStart: getComputedStyle(p).alignSelf,
      quickTop: Math.round(q.getBoundingClientRect().top),
      hasOpenBtn: !!document.querySelector('[data-testid="preview-open-btn"]'),
      hasStatusBand: !!p.querySelector('[data-testid="screen-status-band"]'),
      gridH: (() => { const g = document.querySelector('[data-testid="screen-console-grid"]'); return g ? g.offsetHeight : -1; })(),
    };
  })()`);
  // 2026-11-03：通栏档删除（3 列下跨满会把 6 张卡挤成 3 行，整页 1045 → 1341px）。
  // 关闭态只让这张卡 `self-start` 停在状态条高度，行高交给同行另外两张。
  // Tailwind 的 `self-start` 计算值是 flex-start（grid item 也用这个词）
  check('d：关预览后该槽 self-start（不再被 stretch 拉满整格）',
    afterClose.selfStart === 'flex-start', `align-self=${afterClose.selfStart}`);
  // 上限 260：字号 2026-10-27 整体上调一档（text-xs 12→13、text-[11px] 11→12）后，
  // 关闭态那条「状态条 + 开启按钮」从 157px 长到 200px，旧阈值 200 差 1px 就红。
  check('d：关预览后高度收拢（< 260px，不再占一整格）',
    afterClose.slotH < 260 && afterClose.slotH < beforeClose.previewH,
    `${beforeClose.previewH} → ${afterClose.slotH}`);
  check('d：卡片自己也不再被 stretch 拉高（card 高 ≈ 槽位高）',
    Math.abs(afterClose.cardH - afterClose.slotH) <= 2, `card=${afterClose.cardH} slot=${afterClose.slotH}`);
  check('d：「▶ 开启预览」入口保留（关掉还能开回来）', afterClose.hasOpenBtn === true);
  check('d：状态带保留（不只卸载 iframe）', afterClose.hasStatusBand === true);
  /*
   * 「腾出空间」的判据：网格**不变高**即可（允许 4px 抖动）。
   * 关闭预览不该让页面变长——它只把这一格收成矮条，其余卡的位置与行高都不动。
   * （早先试过让这张卡跨满整行，3 列下会把 6 张卡挤成 3 行，整页 1045 → 1341px。）
   */
  check('d：整块网格不变高（关预览只收自己的格子，不重排行）',
    afterClose.gridH <= beforeClose.gridH + 4,
    `grid ${beforeClose.gridH} → ${afterClose.gridH}（quick.top ${beforeClose.quickTop} → ${afterClose.quickTop}）`);

  // ---- e. 重新开启 ⇒ 恢复整格
  await ev(`document.querySelector('[data-testid="preview-open-btn"]').click()`);
  await sleep(900);
  const reopened = await ev(`(() => {
    const p = document.querySelector('[data-card-slot="preview"]');
    return { selfStart: getComputedStyle(p).alignSelf, h: p.offsetHeight, iframe: !!p.querySelector('iframe') };
  })()`);
  check('e：重开预览恢复整格（不再 self-start，iframe 回来）',
    reopened.selfStart !== 'flex-start' && reopened.h > 200 && reopened.iframe === true,
    JSON.stringify(reopened));

  // ---- f. 弹出窗口（既有能力不回退）
  await ev(`document.querySelector('[data-grid-popup="music"]').click()`);
  await sleep(1000);
  const popup = await ev(`(() => {
    const win = document.querySelector('[data-testid="console-popup"]');
    const bar = win && win.querySelector('[data-testid="console-popup-bar"]');
    const card = win && win.querySelector('.card');
    const ul = win && win.querySelector('ul[data-list-fit]');
    return win ? {
      title: win.getAttribute('data-title'),
      inBody: win.parentElement?.parentElement === document.body,   // win → layer → body
      barH: bar ? bar.offsetHeight : -1,
      cardH: card ? card.clientHeight : -1,
      winInner: win.clientHeight,
      listH: ul ? ul.clientHeight : -1,
    } : null;
  })()`);
  check('f：弹窗打开、标题正确、portal 到 body',
    !!popup && popup.title === '音乐控制台' && popup.inBody === true,
    popup ? `title=${popup.title}` : 'no popup');
  check('f：弹窗 chrome 精简（标题栏 ≤32px）', !!popup && popup.barH > 0 && popup.barH <= 32, `barH=${popup?.barH}`);
  check('f：弹窗内卡片吃满窗口 + 列表可拉伸',
    !!popup && popup.cardH > popup.winInner * 0.8 && popup.listH > 200,
    popup ? `card=${popup.cardH} win=${popup.winInner} list=${popup.listH}` : '');

  await ev(`document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await sleep(500);
  check('f：Esc 关闭弹窗', (await ev(`!document.querySelector('[data-testid="console-popup"]')`)) === true);
  check('f：关窗后主界面 6 个槽位完好', (await ev(`document.querySelectorAll('[data-card-slot]').length`)) === 6);

  // ---- g. 手机（单列）下合并卡不许塌陷 —— 2026-11-06「手机上环节编排不见了」
  /*
   * 根因是 `.console-split { flex: 1 1 0 }`：3 列时卡片有确定高度，basis 0 无所谓；
   * 手机是单列网格、行高 auto ⇒ basis 0 让这块「基准高度 = 0」，再叠上两半的
   * `min-height: 0` 与 `overflow: auto`，整条链没有任何东西撑高 ⇒ 整卡只剩标题行
   * （实测 390 宽：卡 40px、两半 5px 和 4px、里面的 .card 是 0）—— 环节编排与互动一起消失。
   */
  await send('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 1, mobile: true, screenWidth: 390, screenHeight: 844 }, sid);
  await sleep(1600);
  const mobileSplit = await ev(`(() => {
    const split = document.querySelector('[data-testid="cue-interact-split"]');
    if (!split) return null;
    const r = (el) => (el ? { w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height) } : null);
    const halves = [...split.querySelectorAll('[data-split-half]')];
    return {
      card: r(split),
      halves: halves.map((h) => r(h)),
      cue: r(document.querySelector('[data-split-half="cue"] .card')),
      interact: r(document.querySelector('[data-split-half="interact"] .card')),
    };
  })()`);
  check('g：手机单列下合并卡不塌陷（高 > 200）',
    !!mobileSplit && mobileSplit.card.h > 200, mobileSplit ? `card=${mobileSplit.card.h}` : 'no card');
  /*
   * 2026-11-06 起手机端两半改成**各自按内容高度**（`auto auto` + 上限 42vh/56vh），
   * 所以「两半等高」不再成立：环节编排只有一枚按钮时就是一条 80 来像素的窄带。
   * 判据相应改成「两半都有实际高度」+「不高出内容太多」（后者见下一条）。
   */
  check('g：两半都有实际高度（各 ≥ 80）',
    !!mobileSplit && mobileSplit.halves.length === 2 && mobileSplit.halves.every((h) => h && h.h >= 80),
    mobileSplit ? mobileSplit.halves.map((h) => h?.h).join(' / ') : '');
  check('g：环节编排内容可见（内层 .card 高 ≥ 70）',
    (mobileSplit?.cue?.h ?? 0) >= 70, `cue=${mobileSplit?.cue?.h}`);
  check('g：互动内容可见（内层 .card 高 > 80）',
    (mobileSplit?.interact?.h ?? 0) > 80, `interact=${mobileSplit?.interact?.h}`);
  // 按内容撑高 ⇒ 卡片高 - 内容高 必须很小（否则又是「撑满一大块空白」）
  const cueFill = await ev(`(() => {
    const half = document.querySelector('[data-split-half="cue"] .card');
    const items = document.querySelector('[data-testid="cue-items"]');
    if (!half || !items) return null;
    const gap = half.getBoundingClientRect().bottom - items.getBoundingClientRect().bottom;
    return { halfH: Math.round(half.getBoundingClientRect().height), bottomGap: Math.round(gap) };
  })()`);
  check('g：环节编排按内容撑高（底部余量 ≤ 8px）',
    !!cueFill && cueFill.bottomGap <= 8, cueFill ? `半格 ${cueFill.halfH} · 余量 ${cueFill.bottomGap}` : '采样失败');
  await send('Emulation.setDeviceMetricsOverride',
    { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sid);
  await sleep(800);
} finally {
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}

console.log(`\n结果：${pass} 过 / ${fail} 败`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
