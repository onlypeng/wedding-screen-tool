/**
 * 邀请函「调整显示范围」弹窗端到端验收（需 8899 后端 + 3000 前端）。
 *
 * 只验源码写没写是不够的 —— 这三条必须真开浏览器量盒子：
 *
 *   ① **红框 == 模板里真正显示的那块**。红框的比例是相对「原图」的，缩略图却是
 *      object-contain 放在正方形盒子里；原图不是正方形时四周有留白，
 *      把图片比例当成容器百分比贴上去就会整体偏移（老实现正是这么错的）。
 *      判据：把舞台里 img 的实际矩形换算成「占原图的哪一块」，与红框换算出来的比一比。
 *      舞台是宾客端同一套 CSS（cover/contain + object-position + transform），
 *      所以它是天然的基准 —— 解析式对不对，跟实测一比就知道。
 *   ② **整图也能拖**，且「指到的东西跟着手指走」：拖红框 → 框跟手、图反向；
 *      拖舞台 → 图跟手、框反向。两侧同一手感。
 *   ③ **拖动不卡顿**：整段手势里禁止反复读布局。老实现在 useLayoutEffect 里
 *      getBoundingClientRect 量选区，一次 pointermove 就强制一次同步布局。
 *      判据：hook 掉 getBoundingClientRect 数调用次数 —— 40 次 move 只允许开局量的那几次。
 *
 * 用法：node web/scripts/verify-invite-focal.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9291;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
/** 看门狗：卡住就杀浏览器 + exit 3，绝不留孤儿 Edge */
const WATCHDOG_MS = 300_000;
const VW = 1600;
const VH = 900;
const SRC = 'src/components/admin/PhotoCropper.tsx';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '\u2713' : '\u2717'} ${name}${extra ? ' \u00b7 ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

// ================================================================= 静态：两条不该写坏的写法
console.log('\n============ 静态：拖动路径上不该有的写法 ============');
const src = readFileSync(SRC, 'utf8');
check('拖动走 rAF 合并（不是每次 move 都 setState）', /requestAnimationFrame\(flush\)/.test(src));
check('选区外压暗不用 9999px 阴影（每帧重绘巨图 = 掉帧源）', !/0 0 0 9999px/.test(src));
check('几何走解析式，不在 layout effect 里量', !/useLayoutEffect\s*\(/.test(src));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-focal-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
const watchdog = setTimeout(() => {
  console.error('WATCHDOG  超时，强制结束');
  killTree(edge.pid);
  process.exit(3);
}, WATCHDOG_MS);
watchdog.unref?.();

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
  const { sessionId: sid } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sid);
  await send('Runtime.enable', {}, sid);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', {
      expression: expr, awaitPromise: true, returnByValue: true, userGesture: true,
    }, sid);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  const waitFor = async (expr, timeoutMs = 60_000, label = '') => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if ((await ev(expr)) === true) return true;
      await sleep(400);
    }
    console.log(`  \u26a0 等待超时（${label}）`);
    return false;
  };

  await send('Emulation.setDeviceMetricsOverride',
    { width: VW, height: VH, deviceScaleFactor: 1, mobile: false }, sid);
  await send('Page.navigate', { url: `${WEB}/admin` }, sid);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sid);
  if (!(await waitFor(`Boolean(document.querySelector('aside button[data-tab="invite"]'))`, 60_000, '侧边导航'))) {
    throw new Error('管理台没起来');
  }
  await ev(`(() => { const b = document.querySelector('aside button[data-tab="invite"]'); if (b) b.click(); return 1; })()`);
  await waitFor(`Boolean(document.querySelector('[data-testid="invite-preview-frame"]'))`, 90_000, '邀请函页');

  // ---------------------------------------------------------------- 打开裁切弹窗
  console.log('\n============ 打开「调整显示范围」============');
  await ev(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.textContent.trim() === '更换');
    if (!b.length) return 0;
    b[0].click();
    return b.length;
  })()`);
  const okList = await waitFor(
    `Boolean(document.querySelector('[data-testid="invite-picker-item"]'))`, 30_000, '选图列表');
  if (!okList) throw new Error('图片库是空的，没法验裁切');
  // 选一张图会直接进入裁切弹窗（pickAndCrop）
  await ev(`(() => { const b = document.querySelector('[data-testid="invite-picker-item"]'); if (b) b.click(); return 1; })()`);
  const okStage = await waitFor(
    `Boolean(document.querySelector('[data-testid="crop-stage"]'))`, 30_000, '裁切舞台');
  check('裁切弹窗打开', okStage);
  const okRect = await waitFor(
    `Boolean(document.querySelector('[data-testid="crop-rect"]'))`, 30_000, '选区红框');
  check('原图尺寸已读到（红框画出来了）', okRect);
  if (!okRect) throw new Error('红框没画出来');

  /*
    先复位再采样：接下来的断言都以「居中 + 满幅」为初始态。
    走「裁切」入口时弹窗沿用该槽位**已保存**的焦点（同一张图接着上次调，是有意为之），
    站点里但凡配过一次焦点，这里就不是居中的 —— 脚本不能依赖运行环境的存量配置。
  */
  await ev(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.textContent.trim() === '重置');
    if (b.length) b[0].click();
    return 1;
  })()`);
  await sleep(400);

  /**
   * 测量：两边都换算成「占原图的哪一块」，这样可以直接比。
   *
   * ⚠️ 不能拿 img.getBoundingClientRect() 当「画出来的那块图」—— 它给的是**元素盒**
   * （= 相框，object-fit 之后的内容矩形根本没暴露），而且相框有 1px 边框，
   * 「元素盒 − 相框盒」量出来的是边框宽度。舞台基准因此从 **CSS 值推导**：
   * 内容尺寸由 object-fit 的 cover/contain 规则算出，左边界由
   * left = x/100 · (W − s·Sw) 算出（这条式子正是宾客端 CSS 的行为）。
   *
   * 缩略图同理：object-contain 放在正方形盒子里会留白，红框必须换算回
   * **图片矩形**才能和舞台比 —— 留白按 contain 语义还原（居中、min 缩放）。
   */
  const PROBE = `(() => {
    const frame = document.querySelector('[data-testid="crop-stage"]');
    const img = frame && frame.querySelector('img');
    const thumb = document.querySelector('[data-testid="crop-thumb"]');
    const timg = document.querySelector('[data-testid="crop-thumb-img"]');
    const rectEl = document.querySelector('[data-testid="crop-rect"]');
    if (!frame || !img || !thumb || !timg || !rectEl) return null;
    const c = getComputedStyle(img);
    let s = 1;
    const mm = (c.transform || '').match(/matrix\\(([^)]+)\\)/);
    if (mm) s = parseFloat(mm[1].split(',')[0]) || 1;
    const p = (c.objectPosition || '50% 50%').split(/\\s+/);
    const px = parseFloat(p[0]) || 0;
    const py = parseFloat(p[1]) || 0;
    const cw = frame.clientWidth;
    const ch = frame.clientHeight;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    const cover = c.objectFit === 'cover';
    const k = cover ? Math.max(cw / nw, ch / nh) : Math.min(cw / nw, ch / nh);
    const sw = nw * k * s;
    const sh = nh * k * s;
    const L = (px / 100) * (cw - sw);
    const T = (py / 100) * (ch - sh);
    const tr = thumb.getBoundingClientRect();
    // 容器有 1px 边框：getBoundingClientRect 含边框，clientWidth/Left 不含 —— 不补这 1px
    // 换算出来会有约 1% 的系统性偏差（看着像「红框歪了」，实际是探针自己少算了边框）
    const tcw = thumb.clientWidth;
    const tch = thumb.clientHeight;
    const kk = Math.min(tcw / nw, tch / nh);
    const iw = nw * kk;
    const ih = nh * kk;
    const ix = tr.left + (thumb.clientLeft || 0) + (tcw - iw) / 2;
    const iy = tr.top + (thumb.clientTop || 0) + (tch - ih) / 2;
    const rr = rectEl.getBoundingClientRect();
    const fr = frame.getBoundingClientRect();
    return {
      stage: {
        left: -L / sw, top: -T / sh, width: cw / sw, height: ch / sh,
        offLeft: L, offTop: T, s: s, fit: c.objectFit, contentW: sw, contentH: sh, cw: cw, ch: ch,
      },
      thumb: {
        left: (rr.left - ix) / iw, top: (rr.top - iy) / ih,
        width: rr.width / iw, height: rr.height / ih,
        rectLeft: rr.left, rectTop: rr.top, rectW: rr.width, rectH: rr.height,
        imgW: iw, imgH: ih, ix: ix, iy: iy, containerW: tcw, containerH: tch,
      },
      nr: nw / nh,
      ratio: cw / ch,
      center: { x: Math.round(fr.left + fr.width / 2), y: Math.round(fr.top + fr.height / 2) },
      thumbCenter: { x: Math.round(ix + iw / 2), y: Math.round(iy + ih / 2) },
    };
  })()`;

  const m0 = await ev(PROBE);
  if (!m0 || m0.__err) throw new Error('探测失败 ' + JSON.stringify(m0));

  // ---------------------------------------------------------------- ① 红框 == 模板显示范围
  console.log('\n============ ① 红框与模板实际显示范围一致 ============');
  const d = (a, b) => Math.abs(a - b);
  check('选区左边界一致', d(m0.stage.left, m0.thumb.left) < 0.02,
    `实测=${m0.stage.left.toFixed(4)} 红框=${m0.thumb.left.toFixed(4)}`);
  check('选区上边界一致', d(m0.stage.top, m0.thumb.top) < 0.02,
    `实测=${m0.stage.top.toFixed(4)} 红框=${m0.thumb.top.toFixed(4)}`);
  check('选区宽度一致', d(m0.stage.width, m0.thumb.width) < 0.02,
    `实测=${m0.stage.width.toFixed(4)} 红框=${m0.thumb.width.toFixed(4)}`);
  check('选区高度一致', d(m0.stage.height, m0.thumb.height) < 0.02,
    `实测=${m0.stage.height.toFixed(4)} 红框=${m0.thumb.height.toFixed(4)}`);
  check('默认满幅裁切（cover）', m0.stage.fit === 'cover', `object-fit=${m0.stage.fit}`);
  /*
    缩略图是 object-contain 放在正方形盒子里，非正方形原图四周有留白。
    红框若把「占原图的比例」直接当容器百分比贴，就会落到留白上去（老实现正是这么错的）。
    判据不依赖公式：红框必须整个落在**图片矩形**里。
  */
  check('红框横向落在图片矩形内（留白换算正确）',
    m0.thumb.rectLeft >= m0.thumb.ix - 1.5 &&
      m0.thumb.rectLeft + m0.thumb.rectW <= m0.thumb.ix + m0.thumb.imgW + 1.5,
    `框=[${m0.thumb.rectLeft.toFixed(1)}, ${(m0.thumb.rectLeft + m0.thumb.rectW).toFixed(1)}] 图=[${m0.thumb.ix.toFixed(1)}, ${(m0.thumb.ix + m0.thumb.imgW).toFixed(1)}]`);
  check('红框纵向落在图片矩形内（留白换算正确）',
    m0.thumb.rectTop >= m0.thumb.iy - 1.5 &&
      m0.thumb.rectTop + m0.thumb.rectH <= m0.thumb.iy + m0.thumb.imgH + 1.5,
    `框顶=${m0.thumb.rectTop.toFixed(1)} 图=[${m0.thumb.iy.toFixed(1)}, ${(m0.thumb.iy + m0.thumb.imgH).toFixed(1)}]`);
  check('默认居中（选区居中于原图）',
    d(m0.thumb.left, (1 - m0.thumb.width) / 2) < 0.02 && d(m0.thumb.top, (1 - m0.thumb.height) / 2) < 0.02,
    `left=${m0.thumb.left.toFixed(3)} 期望=${((1 - m0.thumb.width) / 2).toFixed(3)}`);
  console.log(`  （原图比例 ${m0.nr.toFixed(3)}：非正方形时老实现会在这里歪掉）`);

  /** 真拖：走 CDP 输入，指针捕获、rAF 合并都过一遍真实路径 */
  const drag = async (from, to, steps = 8) => {
    await send('Input.dispatchMouseEvent',
      { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 }, sid);
    for (let i = 1; i <= steps; i += 1) {
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', button: 'left', buttons: 1,
        x: from.x + ((to.x - from.x) * i) / steps,
        y: from.y + ((to.y - from.y) * i) / steps,
      }, sid);
    }
    await sleep(150);
    await send('Input.dispatchMouseEvent',
      { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0, clickCount: 1 }, sid);
    await sleep(150);
  };

  // ---------------------------------------------------------------- ② 拖舞台：图跟手
  console.log('\n============ ② 拖舞台：照片跟手，红框反向 ============');
  const DX = 40;
  await drag(m0.center, { x: m0.center.x + DX, y: m0.center.y });
  const m1 = await ev(PROBE);
  const movedImg = m1.stage.offLeft - m0.stage.offLeft;
  check('照片跟着手指右移', movedImg > 4, `位移=${movedImg.toFixed(1)}px`);
  check('位移量贴合手指（没丢帧、没被吞）', Math.abs(movedImg - DX) <= 0.3 * DX + 6,
    `期望≈${DX} 实际=${movedImg.toFixed(1)}`);
  check('没有一拖就顶到边界（换算是按内容尺寸，不是按边框）',
    movedImg < DX * 3, `位移=${movedImg.toFixed(1)}px（若是按边框换算会瞬间跳到边界）`);
  check('红框反向左移（同一件事的两种说法）', m1.thumb.left < m0.thumb.left - 0.005,
    `${m0.thumb.left.toFixed(4)} → ${m1.thumb.left.toFixed(4)}`);
  check('拖完仍然一致（没跑偏）',
    d(m1.stage.left, m1.thumb.left) < 0.02 && d(m1.stage.width, m1.thumb.width) < 0.02,
    `实测=${m1.stage.left.toFixed(4)} 红框=${m1.thumb.left.toFixed(4)}`);

  // ---------------------------------------------------------------- ③ 拖整图：框跟手
  console.log('\n============ ③ 拖整图：红框跟手，照片反向（与左侧同一手感）============');
  const before = m1;
  await drag(before.thumbCenter, { x: before.thumbCenter.x + 30, y: before.thumbCenter.y + 20 });
  const m2 = await ev(PROBE);
  const movedRect = m2.thumb.rectLeft - before.thumb.rectLeft;
  check('红框跟着手指右移', movedRect > 4, `位移=${movedRect.toFixed(1)}px`);
  check('红框位移贴合手指', Math.abs(movedRect - 30) <= 12, `期望≈30 实际=${movedRect.toFixed(1)}`);
  if (before.thumb.height > 0.98) {
    // 这张图在竖相框里竖向已经占满，本来就没有上下可挪的余量 —— 这时「拖了不动」才是对的
    check('竖向没有余量时不被硬拖走', Math.abs(m2.thumb.top - before.thumb.top) < 0.005,
      `选区高=${before.thumb.height.toFixed(3)}（占满）`);
  } else {
    check('红框也跟着下移', m2.thumb.rectTop - before.thumb.rectTop > 4,
      `位移=${(m2.thumb.rectTop - before.thumb.rectTop).toFixed(1)}px`);
  }
  check('照片反向左移（拖框 = 内容反着走）', m2.stage.offLeft < before.stage.offLeft - 2,
    `${before.stage.offLeft.toFixed(1)} → ${m2.stage.offLeft.toFixed(1)}`);
  check('拖完仍然一致', d(m2.stage.left, m2.thumb.left) < 0.02 && d(m2.stage.top, m2.thumb.top) < 0.02,
    `实测=${m2.stage.left.toFixed(4)}/${m2.stage.top.toFixed(4)} 红框=${m2.thumb.left.toFixed(4)}/${m2.thumb.top.toFixed(4)}`);

  // ---------------------------------------------------------------- ④ 缩放后仍一致
  console.log('\n============ ④ 放大后：红框收窄且与实测一致 ============');
  await ev(`(() => {
    const s = document.querySelector('[data-testid="crop-scale"]');
    if (!s) return 0;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(s, '2');
    s.dispatchEvent(new Event('input', { bubbles: true }));
    s.dispatchEvent(new Event('change', { bubbles: true }));
    return 1;
  })()`);
  await sleep(400);
  const m3 = await ev(PROBE);
  check('放大后选区收窄（约原来一半）', Math.abs(m3.thumb.width - m2.thumb.width / 2) < 0.03,
    `原=${m2.thumb.width.toFixed(4)} 现=${m3.thumb.width.toFixed(4)}`);
  check('放大后红框仍与实测一致',
    d(m3.stage.left, m3.thumb.left) < 0.02 && d(m3.stage.width, m3.thumb.width) < 0.02,
    `实测=${m3.stage.left.toFixed(4)}/${m3.stage.width.toFixed(4)} 红框=${m3.thumb.left.toFixed(4)}/${m3.thumb.width.toFixed(4)}`);
  // 放大后可平移范围变大：这时拖整图仍然要跟手
  await drag(m3.thumbCenter, { x: m3.thumbCenter.x - 24, y: m3.thumbCenter.y });
  const m4 = await ev(PROBE);
  check('放大后拖整图仍跟手', m4.thumb.rectLeft < m3.thumb.rectLeft - 4,
    `${m3.thumb.rectLeft.toFixed(1)} → ${m4.thumb.rectLeft.toFixed(1)}`);

  // ---------------------------------------------------------------- ⑤ 边界对齐（不依赖公式的规格不变式）
  console.log('\n============ ⑤ 拖到尽头：红框正好贴上原图两边 ============');
  await ev(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.textContent.trim() === '重置');
    if (b.length) b[0].click();
    return 1;
  })()`);
  await sleep(300);
  const r0 = await ev(PROBE);
  check('重置后回到居中满幅', Math.abs(r0.thumb.left - (1 - r0.thumb.width) / 2) < 0.02,
    `left=${r0.thumb.left.toFixed(4)}`);
  check('满幅裁切下选区宽 = min(1, 相框比/原图比)',
    Math.abs(r0.thumb.width - Math.min(1, r0.ratio / r0.nr)) < 0.02,
    `实际=${r0.thumb.width.toFixed(4)} 期望=${Math.min(1, r0.ratio / r0.nr).toFixed(4)}`);
  check('满幅裁切下选区高 = min(1, 原图比/相框比)',
    Math.abs(r0.thumb.height - Math.min(1, r0.nr / r0.ratio)) < 0.02,
    `实际=${r0.thumb.height.toFixed(4)} 期望=${Math.min(1, r0.nr / r0.ratio).toFixed(4)}`);
  // 往右拖到尽头：焦点顶到 0，红框应贴住原图左边
  // ⚠️ 起点终点都必须留在弹窗面板内：松手位置若落在遮罩上，click 会命中 onCancel 直接关掉弹窗
  await drag({ x: r0.center.x - 175, y: r0.center.y }, { x: r0.center.x + 225, y: r0.center.y });
  const rL = await ev(PROBE);
  if (!rL || rL.__err) throw new Error('弹窗被关掉了（拖拽落点越出面板）');
  check('拖到左尽头：红框贴住原图左边（left ≈ 0）', Math.abs(rL.thumb.left) < 0.02,
    `left=${rL.thumb.left.toFixed(4)}`);
  // 再往右拖：焦点顶到 100，红框应贴住原图右边（走缩略图，短距离就能推到头）
  await drag(
    { x: rL.thumbCenter.x - 80, y: rL.thumbCenter.y },
    { x: rL.thumbCenter.x + 80, y: rL.thumbCenter.y },
  );
  const rR = await ev(PROBE);
  check('拖到右尽头：红框贴住原图右边（left + width ≈ 1）',
    Math.abs(rR.thumb.left + rR.thumb.width - 1) < 0.02,
    `left+width=${(rR.thumb.left + rR.thumb.width).toFixed(4)}`);
  check('两个尽头之间宽度不变（拖只是平移，不改变取景大小）',
    Math.abs(rR.thumb.width - rL.thumb.width) < 0.01,
    `${rL.thumb.width.toFixed(4)} vs ${rR.thumb.width.toFixed(4)}`);

  // ---------------------------------------------------------------- ⑥ 拖动不读布局
  console.log('\n============ ⑥ 拖动流畅：整段手势不反复读布局 ============');
  await ev(`(() => {
    window.__gbr = 0;
    if (!Element.prototype.__gbrHooked) {
      const orig = Element.prototype.getBoundingClientRect;
      Element.prototype.getBoundingClientRect = function () {
        window.__gbr += 1;
        return orig.apply(this, arguments);
      };
      Element.prototype.__gbrHooked = true;
    }
    return 1;
  })()`);
  const c0 = m4.center;
  await send('Input.dispatchMouseEvent',
    { type: 'mousePressed', x: c0.x, y: c0.y, button: 'left', buttons: 1, clickCount: 1 }, sid);
  for (let i = 1; i <= 40; i += 1) {
    await send('Input.dispatchMouseEvent',
      { type: 'mouseMoved', button: 'left', buttons: 1, x: c0.x + (i % 2 ? 6 : -6), y: c0.y }, sid);
  }
  await sleep(250);
  await send('Input.dispatchMouseEvent',
    { type: 'mouseReleased', x: c0.x, y: c0.y, button: 'left', buttons: 0, clickCount: 1 }, sid);
  const gbr = await ev('window.__gbr');
  check('40 次 move 期间读布局次数很少（没有每次都量）', typeof gbr === 'number' && gbr <= 8,
    `调用=${gbr} 次（老实现会是 80+）`);
  const m5 = await ev(PROBE);
  check('高频拖动后状态没跑偏（首尾一致）',
    d(m5.stage.left, m5.thumb.left) < 0.02 && d(m5.stage.width, m5.thumb.width) < 0.02,
    `实测=${m5.stage.left.toFixed(4)} 红框=${m5.thumb.left.toFixed(4)}`);

  // 收摊：别把弹窗留着
  await ev(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.textContent.trim() === '取消');
    if (b.length) b[b.length - 1].click();
    return 1;
  })()`);

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
  ws.close();
  killTree(edge.pid);
  process.exitCode = fail === 0 ? 0 : 1;
} catch (err) {
  console.error('FATAL', err?.message || err);
  killTree(edge.pid);
  process.exit(4);
} finally {
  clearTimeout(watchdog);
}
