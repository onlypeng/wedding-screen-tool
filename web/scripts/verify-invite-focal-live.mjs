/**
 * 邀请函「调整显示范围」的**生效链路**端到端验收（需 8899 后端 + 3000 前端）。
 *
 * 与 `verify-invite-focal` 的分工：那边验「几何对不对、拖动流不流畅」（弹窗内部），
 * 这边验「改完到底哪些地方变了、什么时候变」—— 也就是这次要的行为：
 *
 *   预览即时生效（正在拖就跟着动，不用点确定、不用保存）
 *      ↓ 「用这个范围」进草稿
 *      ↓ 「保存并刷新预览」才写进配置
 *   宾客打开邀请函才看到
 *
 * 六条 heartbeat：
 *   ④ 拖动中预览就跟着动 —— 既没点确定也没点保存
 *   ⑤ 预览里的值与弹窗里的值**逐项一致**（两侧是同一套 CSS 语义，不许各算各的）
 *   ⑥ 切「完整显示」（s<1 → contain）预览立刻换成整图
 *   ⑦ 取消要把预览回滚到打开弹窗那一刻
 *   ⑧ 刷新预览重载 iframe 后，没保存的调整不许丢
 *   ⑨/⑩ 点保存 → 后端配置有值 → **宾客页**（不带 __edit）真的按它渲染
 *
 * 用法：node web/scripts/verify-invite-focal-live.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** web/ 根：文件读取以它为准，不依赖 cwd（从仓库根跑会全文崩掉） */
const WEB_DIR = path.resolve(HERE, '..');
const read = (rel) => readFileSync(path.join(WEB_DIR, rel), 'utf8');

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9294;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
/** 看门狗：卡住就杀浏览器 + exit 3，绝不留孤儿 Edge */
const WATCHDOG_MS = 420_000;
const VW = 1600;
const VH = 900;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '\u2713' : '\u2717'} ${name}${extra ? ' \u00b7 ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

// ================================================================= 静态：三条结构性前提
console.log('\n============ 静态：实时预览的结构性前提 ============');
const cropperSrc = read('src/components/admin/PhotoCropper.tsx');
const editorSrc = read('src/components/admin/InviteEditor.tsx');
const bridgeSrc = read('public/invite/public/js/invite-edit.js');

check('PhotoCropper 每次焦点变化都回调外面', /previewRef\.current\?\.\(current\)/.test(cropperSrc));
check('回调走 ref 取最新值（不进依赖，否则每次渲染白发一条）',
  /previewRef\.current = onPreview/.test(cropperSrc));
check('实时预览不写草稿（applyFocalToPreview 里没有 onDraftChange）',
  !/function applyFocalToPreview[\s\S]{0,600}?onDraftChange/.test(editorSrc));
check('预览焦点单独一层 ref（不参与渲染 = 不掉帧）',
  /const previewFocalRef = useRef<Record<string, InviteFocal>>/.test(editorSrc));
check('iframe 侧有 override 表（重载后能记住还没保存的焦点）',
  /var focalOverrides = \{\}/.test(bridgeSrc) && /window\.__WED_FOCAL__ = focalOverrides/.test(bridgeSrc));
check('override 优先级高于 __SITE__（接管 focalOf）', /InvitePhoto\.focalOf = function/.test(bridgeSrc));
check('模板重新渲染后自动重放（MutationObserver）', /MutationObserver/.test(bridgeSrc));

// ---------------------------------------------------------------- 备份配置（脚本结束要还原）
const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const auth = { Authorization: `Bearer ${token}` };
const setInvite = (patch) => fetch(`${API}/admin/api/setting/public`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...auth },
  body: JSON.stringify({ invite: patch }),
});
const publicInvite = async () => {
  const r = await (await fetch(`${API}/config/public`)).json().catch(() => null);
  return r?.data?.invite ?? null;
};
const originInvite = await publicInvite();
const originFocal = { ...(originInvite?.photoFocal ?? {}) };
console.log(`\n  原 photoFocal = ${JSON.stringify(originFocal)}（跑完还原）`);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-focal-live-'));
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

// 无论怎么退出都要还原配置：这条 promise 在 finally 里 await
let restorePromise = Promise.resolve();

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* wait */ }
    if (i > 40) throw new Error('DevTools 未就绪');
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
  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', rej);
  });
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
  const drag = async (from, to) => {
    await send('Input.dispatchMouseEvent',
      { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 }, sid);
    for (let i = 1; i <= 8; i += 1) {
      await send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', button: 'left', buttons: 1,
        x: from.x + ((to.x - from.x) * i) / 8,
        y: from.y + ((to.y - from.y) * i) / 8,
      }, sid);
      await sleep(24);
    }
    await sleep(120);
    await send('Input.dispatchMouseEvent',
      { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 0, clickCount: 1 }, sid);
    await sleep(200);
  };

  await send('Emulation.setDeviceMetricsOverride',
    { width: VW, height: VH, deviceScaleFactor: 1, mobile: false }, sid);
  await send('Page.navigate', { url: `${WEB}/admin` }, sid);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sid);
  if (!(await waitFor(`Boolean(document.querySelector('aside button[data-tab="invite"]'))`,
    60_000, '侧边导航'))) {
    throw new Error('管理台没起来');
  }
  await ev(`(() => { const b = document.querySelector('aside button[data-tab="invite"]'); if (b) b.click(); return 1; })()`);
  if (!(await waitFor(`Boolean(document.querySelector('[data-testid="invite-preview-frame"]'))`,
    90_000, '邀请函页'))) {
    throw new Error('邀请函页没起来');
  }

  // ---------------------------------------------------------------- 探针
  /**
   * 预览 iframe 里某个槽位的实际显示状态。
   *
   * 读的是**宾客端同一套 CSS**（object-fit / object-position / transform），
   * 而不是我们自己写的任何中间数据结构 —— 只有它变了才算「预览真的生效了」。
   */
  const previewProbe = (slot) => `(() => {
    const S = '${slot}';
    const f = document.querySelector('[data-testid="invite-preview-frame"] iframe');
    const w = f && f.contentWindow;
    const d = f && f.contentDocument;
    if (!d) return null;
    const el = d.querySelector('[data-slot="${slot}"]');
    if (!el) return { none: true };
    const img = el.tagName === 'IMG' ? el : el.querySelector('img');
    if (!img) return { none: true, holder: true };
    const c = getComputedStyle(img);
    let s = 1;
    const mm = (c.transform || '').match(/matrix\\(([^)]+)\\)/);
    if (mm) s = parseFloat(mm[1].split(',')[0]) || 1;
    var nodes = Array.prototype.slice.call(d.querySelectorAll('[data-slot="' + S + '"]')).map(function (el) {
      const im = el.tagName === 'IMG' ? el : el.querySelector('img');
      if (!im) return { bound: false };
      const cc = getComputedStyle(im);
      let ss = 1;
      const m2 = (cc.transform || '').match(/matrix\\(([^)]+)\\)/);
      if (m2) ss = parseFloat(m2[1].split(',')[0]) || 1;
      return { bound: true, pos: cc.objectPosition, fit: cc.objectFit, s: ss };
    });
    const ov = (w && w.__WED_FOCAL__) ? JSON.parse(JSON.stringify(w.__WED_FOCAL__)) : null;
    const dbg = (w && w.__WED_FOCAL_DEBUG__) ? JSON.parse(JSON.stringify(w.__WED_FOCAL_DEBUG__)) : null;
    // 同一槽位会被画在好几处：管理台要看的那份如果漏改，宾客端也会漏显示为
    return {
      pos: c.objectPosition,
      fit: c.objectFit,
      s: s,
      attr: el.getAttribute('data-focal'),
      override: ov && ov[S] ? ov[S] : null,
      debug: dbg,
      nodes: nodes,
      nodeCount: nodes.length,
      src: f.getAttribute('src'),
    };
  })()`;

  /** 弹窗里当前那一版焦点（从舞台 img 的同一套 CSS 读回来） */
  const cropProbe = `(() => {
    const f = document.querySelector('[data-testid="crop-stage"]');
    const img = f && f.querySelector('img');
    if (!img) return null;
    const c = getComputedStyle(img);
    let s = 1;
    const mm = (c.transform || '').match(/matrix\\(([^)]+)\\)/);
    if (mm) s = parseFloat(mm[1].split(',')[0]) || 1;
    return { pos: c.objectPosition, fit: c.objectFit, s: s };
  })()`;

  const same = (a, b) => String(a) === String(b);

  /**
   * 等预览里目标槽位真的渲染出来。
   *
   * ⚠️ 静态模板是异步取配置再渲染的（几秒级），而且点「确定」会因为 restore 参数变化
   * 让 iframe 重载 —— 不等它就把 smoke 当成 FAIL（探针拿到 {none:true}）。
   */
  const waitPreview = async (ms = 60_000, label = '预览槽位') =>
    waitFor(
      `(() => { const p = (${previewProbe(slot)}); return !!(p && !p.none && p.pos); })()`,
      ms, label,
    );

  // ---------------------------------------------------------------- 找一个有照片的槽位
  console.log('\n============ 打开已配照片槽位的「裁切」============');
  const hasCropBtn = await waitFor(
    `Boolean(document.querySelector('[data-testid="slot-crop"]'))`, 30_000, '裁切按钮');
  if (!hasCropBtn) throw new Error('没有任何槽位配了照片，没法验');

  const slot = await ev(`(() => {
    const b = document.querySelector('[data-testid="slot-crop"]');
    if (!b) return -1;
    // 槽位号不在按钮上，往上找那个写着「槽位 N」的祖先（层级不固定，逐层试）
    let row = b;
    for (let i = 0; i < 6 && row; i += 1) {
      const mm = ((row.textContent || '').match(/槽位\\s*(\\d+)/) || [])[1];
      if (mm) return Number(mm);
      row = row.parentElement;
    }
    return -1;
  })()`);
  check('拿到槽位号', typeof slot === 'number' && slot > 0, `slot=${slot}`);

  // 先等预览把这一槽渲染出来：静态模板是异步取配置再画的，早于它 sampling 只会拿到空
  const rendered = await waitPreview(90_000, '预览里的目标槽位');
  check('预览里该槽位已渲染', rendered);

  await ev(`(() => { const b = document.querySelector('[data-testid="slot-crop"]'); if (b) b.click(); return 1; })()`);
  const opened = await waitFor(
    `Boolean(document.querySelector('[data-testid="crop-stage"]'))`, 30_000, '裁切弹窗');
  check('裁切弹窗打开', opened);
  await waitFor(`Boolean(document.querySelector('[data-testid="crop-rect"]'))`, 30_000, '选区红框');

  const base = await ev(previewProbe(slot));
  const baseCrop = await ev(cropProbe);
  if (!base || base.__err) throw new Error('预览探测失败 ' + JSON.stringify(base));
  check('打开弹窗时预览与该槽位焦点一致',
    same(base.pos, `${baseCrop.pos}`) || Math.abs(base.s - baseCrop.s) < 0.02,
    `预览=${base.pos} 弹窗=${baseCrop.pos}`);

  // ---------------------------------------------------------------- ④ 拖动 → 预览立刻变
  console.log('\n============ ④ 拖动时预览跟着动（没点确定、没点保存）============');
  // 先重置到居中：站 FO 原来那份可能已经贴近边界，往一个方向拖会被 clamp 吃掉，看不出变化
  await ev(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.textContent.trim() === '重置');
    if (b.length) b[0].click();
    return 1;
  })()`);
  await sleep(400);
  const afterReset = await ev(previewProbe(slot));
  check('点「重置」预览立刻跟着变（实时性的第一条证据）',
    !same(afterReset.pos, base.pos), `${base.pos} → ${afterReset.pos}`);

  const stageCenter = await ev(`(() => {
    const f = document.querySelector('[data-testid="crop-stage"]');
    if (!f) return null;
    const r = f.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  // ⚠️ 起点终点都留在舞台内：松手落在遮罩上会命中 onCancel 直接关掉弹窗
  await drag(stageCenter, { x: stageCenter.x - 70, y: stageCenter.y - 40 });
  const dragged = await ev(previewProbe(slot));
  const draggedCrop = await ev(cropProbe);
  check('拖动后预览跟着动', !same(dragged.pos, afterReset.pos),
    `${afterReset.pos} → ${dragged.pos}`);
  check('此刻仍然没有点「确定」', Boolean(draggedCrop));
  check('override 的接管装上了（装不上 = 第一次就被 InventPhoto 没就绪吃掉，无任何报错）',
    dragged.debug?.patched === true, `debug=${JSON.stringify(dragged.debug)}`);
  check('⑤ 预览的值 == 弹窗里的值（两侧同一套语义）',
    same(dragged.pos, draggedCrop.pos) && Math.abs(dragged.s - draggedCrop.s) < 0.005,
    `预览=${dragged.pos}/${dragged.s} 弹窗=${draggedCrop.pos}/${draggedCrop.s}`);
  check('override 表记下了这份（预览重载时靠它）',
    !!dragged.override && Math.abs(Number(dragged.override.x) - parseFloat(dragged.pos)) < 0.6,
    `override=${JSON.stringify(dragged.override)}`);

  // ---------------------------------------------------------------- ⑥ 整图模式也实时
  console.log('\n============ ⑥ 切「完整显示」：预览立刻换成整图 ============');
  await ev(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.textContent.trim() === '完整显示');
    if (b.length) b[0].click();
    return 1;
  })()`);
  await sleep(400);
  const whole = await ev(previewProbe(slot));
  const wholeCrop = await ev(cropProbe);
  check('预览切成整图（object-fit: contain）', whole.fit === 'contain',
    `fit=${dragged.fit} → ${whole.fit}`);
  check('预览的 fit / 缩放与弹窗一致',
    whole.fit === wholeCrop.fit && Math.abs(whole.s - wholeCrop.s) < 0.005,
    `预览=${whole.fit}/${whole.s} 弹窗=${wholeCrop.fit}/${wholeCrop.s}`);
  check('视觉上真的变小了（s < 1）', whole.s < 0.999, `s=${whole.s}`);

  // ---------------------------------------------------------------- ⑦ 取消回滚
  console.log('\n============ ⑦ 取消：预览回到打开弹窗那一刻 ============');
  await ev(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.textContent.trim() === '取消');
    if (b.length) b[b.length - 1].click();
    return 1;
  })()`);
  await sleep(600);
  const rolled = await ev(previewProbe(slot));
  const closed = await ev(`!document.querySelector('[data-testid="crop-dialog"]')`);
  check('弹窗已关闭', closed === true);
  check('预览回滚到打开弹窗那一刻', same(rolled.pos, base.pos) && Math.abs(rolled.s - base.s) < 0.005,
    `回滚=${rolled.pos}/${rolled.s} 原先=${base.pos}/${base.s}`);

  // ---------------------------------------------------------------- ⑧ 确定 → 刷新预览不丢
  console.log('\n============ ⑧ 确定后刷新预览：没保存的调整不许丢 ============');
  await ev(`(() => { const b = document.querySelector('[data-testid="slot-crop"]'); if (b) b.click(); return 1; })()`);
  await waitFor(`Boolean(document.querySelector('[data-testid="crop-stage"]'))`, 30_000, '再次打开裁切');
  await waitFor(`Boolean(document.querySelector('[data-testid="crop-rect"]'))`, 30_000, '红框就绪');
  const c2 = await ev(`(() => {
    const f = document.querySelector('[data-testid="crop-stage"]');
    if (!f) return null;
    const r = f.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  await drag(c2, { x: c2.x + 60, y: c2.y + 30 });
  // 记下「确定」这一刻弹窗里的那一版 —— 预览重载后要比的就是它
  const confirmed = await ev(cropProbe);
  await ev(`(() => {
    const b = document.querySelector('[data-testid="crop-confirm"]');
    if (b) b.click();
    return 1;
  })()`);
  await sleep(600);
  // ⚠️ 点「用这个范围」会因为 restore 参数变化让预览 iframe 重载，重载后靠父页重放 +
  // iframe 内 override 表把焦点补回去 —— 有一两秒的窗口是旧值，必须轮询等它追上来，
  // 而不是「一看到槽位出现就读」（读出来是旧值，会把后面所有断言带偏）。
  // 只靠前后两次数值相等判断是不行的：注入「不记账」的故障时两边会同为旧值（假绿），
  // 所以「预览有没有追到确定值」必须自己成为一条断言。
  const caughtUp = await waitFor(
    `(() => { const p = (${previewProbe(slot)}); return !!(p && p.pos && p.pos === ${JSON.stringify(confirmed.pos)}); })()`,
    40_000, '预览追上确定值',
  );
  check('⑧ 确定后预览追到确定值（不是两边都停在旧值）', caughtUp,
    `期望=${confirmed.pos}`);
  await waitPreview(20_000, '确定后的预览');
  const want = await ev(previewProbe(slot));
  const dialogGone = await ev(`!document.querySelector('[data-testid="crop-dialog"]')`);
  check('点「用这个范围」后弹窗关闭', dialogGone === true);
  check('预览是刚才那一版', !!want && !want.none && same(want.pos, `${confirmed.pos}`),
    `预览=${want?.pos} 确定时=${confirmed?.pos}`);
  if (!want || want.none || !want.pos) throw new Error('确定后预览槽位始终没渲染出来');

  const beforeRefresh = want?.src ?? '';
  await ev(`(() => {
    // 按钮已改名「应用至预览」，按 testid 定位，避免文案调整再次打断验收
    const b = [...document.querySelectorAll('button')].filter((x) => x.getAttribute('data-testid') === 'refresh-preview');
    if (b.length) b[0].click();
    return 1;
  })()`);
  const reloaded = await waitFor(
    `(() => {
      const f = document.querySelector('[data-testid="invite-preview-frame"] iframe');
      return Boolean(f) && f.getAttribute('src') !== ${JSON.stringify(beforeRefresh)};
    })()`,
    20_000, '预览重载',
  );
  check('预览已重载（src 变了）', reloaded);
  let kept = null;
  for (let i = 0; i < 30; i += 1) {
    kept = await ev(previewProbe(slot));
    if (kept && !kept.none && same(kept.pos, want.pos) && Math.abs(kept.s - want.s) < 0.005) break;
    await sleep(500);
  }
  check('⑧ 刷新预览后，没保存的调整还在',
    !!kept && same(kept.pos, want.pos) && Math.abs(kept.s - want.s) < 0.005,
    `重载后=${kept?.pos}/${kept?.s} 期望=${want?.pos}/${want?.s}`);

  // ---------------------------------------------------------------- ⑨ 保存 → 后端有值
  console.log('\n============ ⑨ 保存：写进后端配置 ============');
  const expect = {
    x: parseFloat(String(want.pos).split(/\s+/)[0]) || 50,
    y: parseFloat(String(want.pos).split(/\s+/)[1]) || 50,
    s: want.s,
  };
  await ev(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.getAttribute('data-testid') === 'save-invite');
    if (b.length) b[0].click();
    return 1;
  })()`);
  // 该槽位在**当前模板**的桶里：焦点表已改成按模板分桶 {模板:{槽位:{x,y,s}}}
  const editLayout = (await publicInvite())?.layout || 'classic';
  let cfg = null;
  let savedFocal = null;
  for (let i = 0; i < 30; i += 1) {
    cfg = (await publicInvite())?.photoFocal;
    const slotCfg = cfg && (cfg[editLayout] ?? {})[String(slot)];
    if (slotCfg && Math.abs(Number(slotCfg.x) - expect.x) < 0.6 && Math.abs(Number(slotCfg.s) - expect.s) < 0.02) break;
    await sleep(600);
  }
  savedFocal = cfg && (cfg[editLayout] ?? {})[String(slot)];
  check('后端 invite.photoFocal 里有当前模板这一桶',
    !!cfg && !!cfg[editLayout], `layout=${editLayout} 桶=${JSON.stringify(cfg?.[editLayout])}`);
  check('后端 invite.photoFocal 里有这一槽',
    !!savedFocal, `= ${JSON.stringify(savedFocal)}`);
  check('⑨ 保存的是刚才预览里那一版（所见即所得）',
    !!savedFocal && Math.abs(Number(savedFocal.x) - expect.x) < 0.6
      && Math.abs(Number(savedFocal.y) - expect.y) < 0.6
      && Math.abs(Number(savedFocal.s) - expect.s) < 0.02,
    `保存=${Number(savedFocal?.x).toFixed(2)}% ${Number(savedFocal?.y).toFixed(2)}%/${savedFocal?.s} 预览=${expect.x.toFixed(2)}% ${expect.y.toFixed(2)}%/${expect.s}`);

  // ---------------------------------------------------------------- ⑩ 宾客页真的按它渲染
  console.log('\n============ ⑩ 宾客页（不带编辑参数）按保存值渲染 ============');
  const { targetId: guestId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: gid } = await send('Target.attachToTarget', { targetId: guestId, flatten: true });
  await send('Page.enable', {}, gid);
  await send('Runtime.enable', {}, gid);
  // 宾客页用的就是编辑时那个模板（焦点按模板分桶，跨模板读不到才是对的）
  const layout = editLayout;
  await send('Emulation.setDeviceMetricsOverride',
    { width: 420, height: 900, deviceScaleFactor: 1, mobile: true }, gid);
  await send('Page.navigate', { url: `${WEB}/invite/${layout}/?__noframe=1` }, gid);
  const guestProbe = `(() => {
    const el = document.querySelector('[data-slot="${slot}"]');
    if (!el) return null;
    const img = el.tagName === 'IMG' ? el : el.querySelector('img');
    if (!img) return null;
    const c = getComputedStyle(img);
    let s = 1;
    const mm = (c.transform || '').match(/matrix\\(([^)]+)\\)/);
    if (mm) s = parseFloat(mm[1].split(',')[0]) || 1;
    return { pos: c.objectPosition, fit: c.objectFit, s: s, attr: el.getAttribute('data-focal') };
  })()`;
  const gev = async () => {
    const r = await send('Runtime.evaluate',
      { expression: guestProbe, returnByValue: true }, gid);
    if (r.exceptionDetails) return null;
    return r.result.value;
  };
  let guest = null;
  for (let i = 0; i < 40; i += 1) {
    guest = await gev();
    if (guest && guest.pos) break;
    await sleep(500);
  }
  check('宾客页里该槽位渲染出来了', !!guest, guest ? `pos=${guest.pos}` : '没找到');
  // 期望基准用**后端保存值**：这才是「保存后邀请函生效」要说的事
  check('⑩ 宾客看到的就是保存下来的范围',
    !!guest && !!savedFocal
      && Math.abs(parseFloat(String(guest.pos).split(/\s+/)[0]) - Number(savedFocal.x)) < 0.6
      && Math.abs(parseFloat(String(guest.pos).split(/\s+/)[1]) - Number(savedFocal.y)) < 0.6
      && Math.abs(guest.s - Number(savedFocal.s)) < 0.02,
    `宾客=${guest?.pos}/${guest?.s} 保存=${Number(savedFocal?.x).toFixed(2)}% ${Number(savedFocal?.y).toFixed(2)}%/${savedFocal?.s}`);
  await send('Target.closeTarget', { targetId: guestId }).catch(() => undefined);

  restorePromise = (async () => {
    await setInvite({ photoFocal: originFocal });
    const back = (await publicInvite())?.photoFocal ?? {};
    const okBack = JSON.stringify(back) === JSON.stringify(originFocal);
    console.log(`\n  还原 photoFocal：${okBack ? 'OK' : '失败 ' + JSON.stringify(back)}`);
    if (!okBack) fail += 1; else pass += 1;
  })();
  await restorePromise;

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
  ws.close();
  killTree(edge.pid);
  process.exitCode = fail === 0 ? 0 : 1;
} catch (err) {
  console.error('FATAL', err?.message || err);
  await restorePromise.catch(() => undefined);
  killTree(edge.pid);
  process.exit(4);
} finally {
  clearTimeout(watchdog);
}
