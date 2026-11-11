/**
 * 后台「邀请函页 / 小程序页」布局端到端验收（需 8899 后端 + 3000 前端）。
 *
 * 静态校验（verify-invite-frame.mjs）只能证明源码里写了什么，证不了**真的排出来**；
 * 这几条必须真开浏览器量盒子：
 *
 *   ① 邀请函页是**两列**：预览独占右列（sticky），左列是「模板选择 → 编辑 → 分享卡片」；
 *      此前三者都是通栏，页面被切成三段、预览底下空一块。
 *   ② 预览画幅**按比例缩放**（390÷844），不是写死的 390×844 —— 写死在 768 高的屏上
 *      会顶出滚动条；只写 aspect-ratio 又会在宽度受限时变成又窄又高的一条。
 *   ③ 右列**不放别的**：分享卡片不在预览这一列里。
 *   ④ 选图弹窗是**列表**（纵向一行一项），不是九宫格 —— 九宫格只能露出截断的文件名。
 *   ⑤ 小程序页：子导航不铺满整行；「功能开关」与「摇一摇文案」两张卡在宽屏并排。
 *
 * 用法：node web/scripts/verify-invite-layout.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9274;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
/** 看门狗：整套脚本最多跑这么久（卡住就杀浏览器 + exit 3，绝不留孤儿进程） */
const WATCHDOG_MS = 240_000;
/** 视口放宽到 1600×900：xl 分栏（小程序页）与 lg 两列（邀请函页）都要在这个宽度下成立 */
const VW = 1600;
const VH = 900;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '\u2713' : '\u2717'} ${name}${extra ? ' \u00b7 ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-inv-'));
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
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', {
      expression: expr, awaitPromise: true, returnByValue: true, userGesture: true,
    }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  await send('Emulation.setDeviceMetricsOverride',
    { width: VW, height: VH, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);

  /** 一律「等到元素出现」再操作：dev server 首编译 + 水合期间点击是静默失败 */
  const waitFor = async (expr, timeoutMs = 60_000, label = '') => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if ((await ev(expr)) === true) return true;
      await sleep(500);
    }
    console.log(`  \u26a0 等待超时（${label}）`);
    return false;
  };

  await waitFor(`Boolean(document.querySelector('aside button[data-tab="invite"]'))`, 60_000, '侧边导航');

  // ================================================================ ① 邀请函：两列
  console.log('\n============ ① 邀请函页：预览独占右列 ============');
  await ev(`(() => { const b = document.querySelector('aside button[data-tab="invite"]'); if (b) b.click(); return 1; })()`);
  const okFrame = await waitFor(
    `Boolean(document.querySelector('[data-testid="invite-preview-frame"]'))`, 90_000, '预览画幅');

  check('预览画幅渲染出来了', okFrame);

  const boxes = await ev(`(() => {
    const aside = document.querySelector('[data-testid="invite-preview"]');
    const frame = document.querySelector('[data-testid="invite-preview-frame"]');
    if (!aside || !frame) return null;
    const left = aside.previousElementSibling;
    const r = (e) => { const b = e.getBoundingClientRect(); return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), b: Math.round(b.bottom), w: Math.round(b.width), h: Math.round(b.height) }; };
    return {
      aside: r(aside), left: left ? r(left) : null, frame: r(frame),
      asidePos: getComputedStyle(aside).position,
      asideText: (aside.innerText || '').slice(0, 60),
      viewportH: window.innerHeight,
    };
  })()`);

  if (!boxes) {
    check('拿到布局盒子', false);
  } else {
    check('预览在左列右侧（两列成立）',
      Boolean(boxes.left) && boxes.aside.l >= boxes.left.r - 4,
      `左列右=${boxes.left?.r} 预览左=${boxes.aside.l}`);
    check('预览与左列同排（不是掉到下方）',
      Boolean(boxes.left) && Math.abs(boxes.aside.t - boxes.left.t) < 240,
      `左列顶=${boxes.left?.t} 预览顶=${boxes.aside.t}`);
    check('右列 sticky（滚动时预览跟着）', boxes.asidePos === 'sticky', `position=${boxes.asidePos}`);
    check('右列不放别的卡片（无分享卡片文案）',
      boxes.asideText.indexOf('分享') < 0, JSON.stringify(boxes.asideText));
  }

  // ================================================================ ② 画幅按比例
  console.log('\n============ ② 预览画幅：按 390×844 缩放且不超一屏 ============');
  const ratio = boxes ? boxes.frame.w / boxes.frame.h : 0;
  const want = 390 / 844;
  check('画幅比例 = 390/844', Math.abs(ratio - want) < 0.02,
    `实际 ${ratio.toFixed(3)} 期望 ${want.toFixed(3)}（${boxes?.frame.w}×${boxes?.frame.h}）`);
  check('画幅高度不超过可用视口（不顶出滚动条）',
    Boolean(boxes) && boxes.frame.h <= boxes.viewportH - 60,
    `高=${boxes?.frame.h} 视口=${boxes?.viewportH}`);
  check('画幅在 768 高的屏上会缩小（不是写死 844）',
    Boolean(boxes) && boxes.frame.h < 844, `高=${boxes?.frame.h}`);

  // ================================================================ ③ 选图弹窗是列表
  console.log('\n============ ③ 选图弹窗：列表而不是九宫格 ============');
  const clicked = await ev(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.textContent.trim() === '更换');
    if (!b.length) return 0;
    b[0].click();
    return b.length;
  })()`);
  check('槽位「更换」按钮可点', clicked > 0, `按钮数=${clicked}`);

  const okList = await waitFor(
    `Boolean(document.querySelector('[data-testid="invite-picker-list"]'))`, 20_000, '选图列表');
  check('选图弹窗渲染出列表', okList);

  const listInfo = await ev(`(() => {
    const ul = document.querySelector('[data-testid="invite-picker-list"]');
    if (!ul) return null;
    const items = [...ul.querySelectorAll(':scope > li')];
    const rects = items.slice(0, 3).map((li) => { const b = li.getBoundingClientRect(); return { t: Math.round(b.top), w: Math.round(b.width) }; });
    const first = items[0]?.querySelector('[data-image-id]');
    return {
      count: items.length,
      rects,
      hasId: Boolean(first),
      text: (items[0]?.innerText || '').replace(/\\s+/g, ' ').slice(0, 60),
      imgFit: items[0] ? getComputedStyle(items[0].querySelector('img')).objectFit : null,
    };
  })()`);

  if (!listInfo || !listInfo.count) {
    check('列表里有条目', false, '图片库可能是空的');
  } else {
    check('列表有条目', listInfo.count > 0, `${listInfo.count} 项`);
    check('一行一项（纵向排列，不是网格）',
      listInfo.rects.length >= 2 && listInfo.rects[1].t > listInfo.rects[0].t + 24,
      JSON.stringify(listInfo.rects));
    check('列表行是整行宽（不是 1/3 格）',
      listInfo.rects[0].w > 400, `行宽=${listInfo.rects[0].w}`);
    check('每行带文件元信息', listInfo.hasId && /#\d+/.test(listInfo.text), listInfo.text);
    check('缩略图 object-contain（认图不裁图）', listInfo.imgFit === 'contain', `object-fit=${listInfo.imgFit}`);
  }
  await ev(`(() => { const b = [...document.querySelectorAll('button')].filter((x) => x.textContent.trim() === '关闭'); b[b.length - 1]?.click(); return 1; })()`);
  await sleep(400);

  // ================================================================ ④ 小程序页布局
  console.log('\n============ ④ 小程序页：子导航不铺满 + 两张卡并排 ============');
  await ev(`(() => { const b = document.querySelector('aside button[data-tab="mini"]'); if (b) b.click(); return 1; })()`);
  const okSub = await waitFor(`Boolean(document.querySelector('[data-testid="mini-subnav"]'))`, 60_000, '小程序子导航');
  check('小程序子导航渲染出来了', okSub);

  await waitFor(`Boolean(document.querySelector('[data-feature="shakeGame"]'))`, 30_000, '功能开关');
  const mini = await ev(`(() => {
    const nav = document.querySelector('[data-testid="mini-subnav"]');
    const parent = nav?.parentElement;
    const r = (e) => { const b = e.getBoundingClientRect(); return { l: Math.round(b.left), t: Math.round(b.top), r: Math.round(b.right), w: Math.round(b.width) }; };
    const cardOf = (title) => {
      const h = [...document.querySelectorAll('h3')].find((x) => x.textContent.includes(title));
      const card = h?.closest('div');
      return card ? r(card) : null;
    };
    return {
      nav: nav ? r(nav) : null,
      parent: parent ? r(parent) : null,
      toggle: Boolean(document.querySelector('[data-feature="shakeGame"]')),
      feature: cardOf('功能开关'),
      copy: cardOf('摇一摇页文案'),
    };
  })()`);

  check('子导航不铺满整行（宽度跟着内容走）',
    Boolean(mini.nav && mini.parent) && mini.nav.w < mini.parent.w - 40,
    `导航宽=${mini.nav?.w} 容器宽=${mini.parent?.w}`);
  check('功能开关仍可点（data-feature 落点没丢）', mini.toggle === true);
  check('两张卡宽屏并排（不是各占整行）',
    Boolean(mini.feature && mini.copy) &&
      Math.abs(mini.feature.t - mini.copy.t) < 80 && mini.copy.l > mini.feature.l + 80,
    `开关卡 l=${mini.feature?.l} t=${mini.feature?.t} / 文案卡 l=${mini.copy?.l} t=${mini.copy?.t}`);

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
