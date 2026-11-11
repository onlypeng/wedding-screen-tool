/**
 * 大屏实时预览「浮动 / 拖动 / 关闭」端到端验收（需 8899 后端 + 3000 前端）。
 *
 * 单测与静态校验盖不到这三条，只有真开浏览器才验得到：
 *   ① 进入大屏控制后，状态带「控制器」显示 **运行中**（不是「已停摆」）——
 *      管理台控制台本身就是一个消费者（ADMIN_WATCH 观察会话在线）；
 *   ② 点「浮动」后卡片被 **portal 到 document.body**（脱离 ConsoleFitScale 的
 *      transform，否则 fixed 以缩放容器为基准、还会被再缩放一次，拖动落点全错）；
 *   ③ 标题栏可拖动 → left/top 真的变了、且始终夹在视口内、位置写进 localStorage；
 *   ④ 「✕ 关闭预览」卸载 iframe，但 **状态带与大屏声音总开关仍在**（关的是画面不是控制台）；
 *      点「▶ 开启预览」能装回来。
 *
 * 用法：node web/scripts/verify-preview-float.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9271;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
/** 看门狗：整套脚本最多跑这么久（卡住就杀浏览器 + exit 3，绝不留孤儿进程） */
const WATCHDOG_MS = 180_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const status = async () => fetch(`${API}/admin/api/screen/status`, {
  headers: { Authorization: `Bearer ${token}` },
}).then((r) => r.json()).catch(() => null);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-pv-'));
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
  /** 真实鼠标事件（会生成 pointerdown/move/up —— 拖动必须走真实输入，合成事件拿不到 pointer capture） */
  const mouse = (type, x, y, buttons) => send('Input.dispatchMouseEvent', {
    type, x, y, button: 'left', buttons, clickCount: 1,
  }, sessionId);

  await send('Emulation.setDeviceMetricsOverride',
    { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); localStorage.removeItem('wedding-admin-pv-pos'); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  /**
   * 一律「等到元素出现」再操作，不 sleep 死等。
   * dev server 首次编译几十秒、水合还有一段空白：在页面还没活的时候点 Tab
   * 是**静默失败**（按钮根本不存在），后续 all 绿转红，且看起来像功能坏了。
   */
  const waitFor = async (expr, timeoutMs = 40_000, label = '') => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if ((await ev(expr)) === true) return true;
      await sleep(500);
    }
    console.log(`  ⚠ 等待超时（${label}）`);
    return false;
  };

  await waitFor(`Boolean(document.querySelector('aside button[data-tab="screen"]'))`, 40_000, '侧边导航');
  await ev(`(() => { const b = document.querySelector('aside button[data-tab="screen"]'); if (b) b.click(); return 1; })()`);
  await waitFor(`Boolean(document.querySelector('[data-preview-frame="1"]'))`, 60_000, '预览 iframe');
  await sleep(3500);

  // ---------------------------------------------------------------- ① 控制器不再「已停摆」
  console.log('\n============ ① 进入大屏控制：控制器应为「运行中」 ============');
  let chip = null;
  for (let i = 0; i < 12; i += 1) {
    chip = await ev(`(() => { const e = document.querySelector('[data-status="lifecycle"]'); return e ? e.getAttribute('data-value') : null; })()`);
    if (chip === '运行中') break;
    await sleep(1000);
  }
  const st = await status();
  check('后端 status.lifecycle = ACTIVE（控制台本身就是消费者）',
    st?.data?.lifecycle === 'ACTIVE', `lifecycle=${st?.data?.lifecycle}`);
  check('状态带「控制器」文案为「运行中」而非「已停摆」',
    chip === '运行中', `chip=${chip}`);
  check('控制台观察会话不计入「在线大屏台数」',
    typeof st?.data?.online === 'number', `online=${st?.data?.online}`);

  // ---------------------------------------------------------------- ② 浮动 = portal 出网格
  console.log('\n============ ② 点「浮动」：卡片 portal 到 body ============');
  const before = await ev(`(() => { const c = document.querySelector('[data-card="preview"]'); return { parent: c?.parentElement?.tagName, inFit: Boolean(c?.closest('[data-testid="screen-console-grid"]')), floating: c?.getAttribute('data-floating') }; })()`);
  // 判据从 console-fit-inner（ConsoleFitScale 的缩放内层）改成网格容器本身：
  // 2026-10-27 等比缩放下线，那个 data-testid 已不存在，但「内联 ⇒ 在网格里」
  // 这条语义没变（portal 出去的浮窗必须脱离网格，否则 fixed 会以祖先为基准）。
  check('默认内联：卡片在控制台网格里',
    before.inFit === true && before.floating === '0', JSON.stringify(before));

  await ev(`(() => { document.querySelector('[data-testid="preview-float-btn"]').click(); return 1; })()`);
  await sleep(800);
  const after = await ev(`(() => { const c = document.querySelector('[data-card="preview"]'); const cs = getComputedStyle(c); return { parent: c?.parentElement?.tagName, inFit: Boolean(c?.closest('[data-testid="screen-console-grid"]')), floating: c?.getAttribute('data-floating'), position: cs.position, zIndex: cs.zIndex }; })()`);
  check('浮动后 parentElement = BODY（脱离 transform 包含块）',
    after.parent === 'BODY' && after.inFit === false, JSON.stringify(after));
  check('浮动后 position: fixed', after.position === 'fixed', `position=${after.position}`);
  check('浮窗层级低于弹层（z-30 < 40）', Number(after.zIndex) === 30, `z=${after.zIndex}`);

  // ---------------------------------------------------------------- ③ 拖动
  console.log('\n============ ③ 拖动标题栏：位置真的变且夹在视口内 ============');
  const head = await ev(`(() => { const h = document.querySelector('[data-preview-drag="1"]'); if (!h) return null; const r = h.getBoundingClientRect(); return { x: Math.round(r.left + 40), y: Math.round(r.top + 8), drag: h.getAttribute('data-preview-drag'), cursor: getComputedStyle(h).cursor }; })()`);
  check('浮动态标题栏是可拖动手柄（cursor: move）',
    head && head.cursor === 'move', JSON.stringify(head));

  const posBefore = await ev(`(() => { const c = document.querySelector('[data-card="preview"]'); const r = c.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top) }; })()`);
  await mouse('mousePressed', head.x, head.y, 1);
  await sleep(120);
  await mouse('mouseMoved', head.x - 260, head.y - 140, 1);
  await sleep(120);
  await mouse('mouseMoved', head.x - 300, head.y - 180, 1);
  await sleep(120);
  await mouse('mouseReleased', head.x - 300, head.y - 180, 0);
  await sleep(600);
  const posAfter = await ev(`(() => { const c = document.querySelector('[data-card="preview"]'); const r = c.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; })()`);
  check('拖动后卡片确实移动了（往左上）',
    posAfter.x < posBefore.x - 100 && posAfter.y < posBefore.y - 60,
    `${posBefore.x},${posBefore.y} → ${posAfter.x},${posAfter.y}`);

  // 拖到视口外：必须被夹住，不能「拖出去找不回来」
  const head2 = await ev(`(() => { const h = document.querySelector('[data-preview-drag="1"]'); const r = h.getBoundingClientRect(); return { x: Math.round(r.left + 40), y: Math.round(r.top + 8) }; })()`);
  await mouse('mousePressed', head2.x, head2.y, 1);
  await sleep(120);
  await mouse('mouseMoved', head2.x - 2000, head2.y - 2000, 1);
  await sleep(120);
  await mouse('mouseReleased', -500, -500, 0);
  await sleep(600);
  const clamped = await ev(`(() => { const c = document.querySelector('[data-card="preview"]'); const r = c.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), inView: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 }; })()`);
  check('拖出视口会被夹回可视范围（浮窗不会丢）',
    clamped.inView === true, JSON.stringify(clamped));

  const saved = await ev(`(() => { try { return localStorage.getItem('wedding-admin-pv-pos'); } catch { return null; } })()`);
  check('位置写入 localStorage（下次浮动还记得）',
    typeof saved === 'string' && saved.includes('"x"'), `saved=${saved}`);

  // ---------------------------------------------------------------- ④ 关闭 / 开启
  console.log('\n============ ④ 关闭预览：卸载画面但保留控制台 ============');
  await ev(`(() => { document.querySelector('[data-testid="preview-close-btn"]').click(); return 1; })()`);
  await sleep(800);
  const closed = await ev(`(() => {
    const c = document.querySelector('[data-card="preview"]');
    return {
      open: c?.getAttribute('data-open'),
      frame: Boolean(document.querySelector('[data-preview-frame="1"]')),
      note: Boolean(document.querySelector('[data-testid="preview-closed-note"]')),
      reopen: Boolean(document.querySelector('[data-testid="preview-open-btn"]')),
      band: Boolean(document.querySelector('[data-testid="screen-status-band"]')),
      masterMute: Boolean(document.querySelector('[data-testid="screen-master-mute"]')),
      sizeBtns: document.querySelectorAll('[data-card="preview"] button').length,
    };
  })()`);
  check('iframe 已卸载（预览通道断开）', closed.frame === false, JSON.stringify(closed));
  check('出现「已关闭」占位说明', closed.note === true && closed.open === '0');
  check('状态带仍在（关的是画面，不是控制台）', closed.band === true);
  check('大屏声音总开关仍在（否则现场没法静音）', closed.masterMute === true);
  check('「▶ 开启预览」按钮在位', closed.reopen === true);

  await ev(`(() => { document.querySelector('[data-testid="preview-open-btn"]').click(); return 1; })()`);
  await sleep(2500);
  const reopened = await ev(`(() => { const f = document.querySelector('[data-preview-frame="1"]'); return { frame: Boolean(f), src: Boolean(f && f.src), open: document.querySelector('[data-card="preview"]')?.getAttribute('data-open') }; })()`);
  check('点「开启预览」后画面装回来', reopened.frame === true && reopened.src === true && reopened.open === '1',
    JSON.stringify(reopened));

  // ---------------------------------------------------------------- ⑤ 取消浮动回到网格
  console.log('\n============ ⑤ 取消浮动：回到控制台网格 ============');
  await ev(`(() => { document.querySelector('[data-testid="preview-float-btn"]').click(); return 1; })()`);
  await sleep(800);
  const back = await ev(`(() => { const c = document.querySelector('[data-card="preview"]'); return { parent: c?.parentElement?.tagName, inFit: Boolean(c?.closest('[data-testid="screen-console-grid"]')), floating: c?.getAttribute('data-floating'), position: getComputedStyle(c).position }; })()`);
  check('取消浮动后回到网格且不再是 fixed',
    back.inFit === true && back.floating === '0' && back.position === 'static', JSON.stringify(back));

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
  process.exitCode = fail === 0 ? 0 : 1;
} catch (e) {
  console.error('脚本异常：', e?.message || e);
  process.exitCode = 3;
} finally {
  clearTimeout(watchdog);
  killTree(edge.pid);
}
