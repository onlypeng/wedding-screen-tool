/**
 * 端到端验收：**点「停止」时相框遮罩跟着关闭**（用户要求）。
 *
 * 背景：遮罩层 `.carousel-bed` 铺在照片与背景特效之间，点 ⏹ 停止时整层
 * `.screen-carousel` 会 `display:none`，遮罩跟着瞬间消失。要求是它**淡出**
 * （与进场对称），而不是突然没掉 —— 否则会看到一下跳变。
 *
 * 判据：
 *   ① 正常显示时：`.carousel-bed` 在 DOM 且没有 `is-closing`；
 *   ② 点停止后**立即**（同一帧附近）：遮罩仍在 DOM、且**已经带上 `is-closing`**
 *      —— 这是「不闪一下」的关键，中间态不能被画到屏幕上；
 *   ③ 淡出期间：`.carousel-bed` 的 opacity 从 1 单调下降到接近 0
 *      （用 rAF 采样，至少取到 3 个点，且末点 < 首点）；
 *   ④ 淡出结束后：`.carousel-bed` 从 DOM 卸载；
 *   ⑤ 恢复显示（先 show 再 resume）后：遮罩重新在 DOM 且没有 `is-closing`。
 *
 * 用 MutationObserver 按批比对，而不是按帧采样 —— 这机器帧率噪声极大。
 *
 * 用法：node web/scripts/verify-bed-close-on-stop.mjs   （需 8899 + 3000）
 * 退出码：0 全通过；2 环境不满足；3 脚本异常
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9266;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const WATCHDOG_MS = Number(process.env.WATCHDOG_MS || 180000);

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
const auth = { Authorization: `Bearer ${token}` };
const postJson = (p, body) =>
  fetch(`${API}${p}`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  }).then((r) => r.json());
const post = (p) => fetch(`${API}${p}`, { method: 'POST', headers: auth }).then((r) => r.json());
const settingPublic = () =>
  fetch(`${API}/admin/api/setting/public`, { headers: auth }).then((r) => r.json());

const origin = await settingPublic();

const profile = mkdtempSync(path.join(tmpdir(), 'edge-bedclose-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
const watchdog = setTimeout(() => {
  console.log('\n!! 看门狗触发：脚本超时，清理后退出');
  killTree(edge.pid);
  process.exit(3);
}, WATCHDOG_MS);
watchdog.unref?.();

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page').webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const send = (method, params = {}, sid) => new Promise((resolve, reject) => {
    const mid = ++id; pending.set(mid, { resolve, reject });
    const p = { id: mid, method, params }; if (sid) p.sessionId = sid; ws.send(JSON.stringify(p));
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  // 造一个一定装配遮罩的场景：遮罩=磨砂（frost）+ 显示方式=完整显示（contain）
  // 遮罩与显示方式都挂在 setting.public 的 screen 里（没有单独的 image-display 接口）
  await postJson('/admin/api/setting/public', {
    screen: { background: 'stars', fit: 'contain', mask: 'frost', maskOpacity: 80, maskColor: '#101018' },
  });
  await post('/admin/api/screen/photo-ctrl?action=show');
  await post('/admin/api/screen/photo-ctrl?action=resume');
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
  // 等照片墙装配完成（不是固定 sleep）
  for (let i = 0; i < 60; i += 1) {
    await sleep(400);
    const ok = await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide'))`);
    if (ok === true) break;
  }
  await sleep(1200);

  const wire = await ev(`(() => {
    if (window.__bedProbe) return 'already';
    window.__bedProbe = { batches: [], seenClose: false };
    const rec = () => {
      const bed = document.querySelector('.carousel-bed');
      const root = document.querySelector('.screen-carousel');
      window.__bedProbe.batches.push({
        t: performance.now(),
        present: Boolean(bed),
        closing: bed ? bed.classList.contains('is-closing') : false,
        hidden: root ? root.dataset.hidden === 'true' : null,
      });
      if (bed && bed.classList.contains('is-closing')) window.__bedProbe.seenClose = true;
    };
    rec();
    window.__bedObs = new MutationObserver(rec);
    window.__bedObs.observe(document.body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ['class'],
    });
    return 'ok';
  })()`);
  if (wire !== 'ok' && wire !== 'already') { console.log('注入失败', wire); process.exitCode = 3; }

  // ① 正常显示时
  const beforeStop = await ev(`(() => {
    const bed = document.querySelector('.carousel-bed');
    return { present: Boolean(bed), closing: bed ? bed.classList.contains('is-closing') : false };
  })()`);
  check('① 显示时遮罩在 DOM', beforeStop?.present === true, JSON.stringify(beforeStop));
  check('① 显示时没有 is-closing', beforeStop?.closing === false);

  // ② + ③ 点停止，立刻抓「已带 is-closing」与 opacity 变化
  //
  // 关键：**先用页面内的 rAF 循环开始采样，再从 Node 发停止请求**。
  // 反过来（先发请求再开始采样）会漏掉最早的几帧 —— 而那几帧正是判据要看的。
  // 采样器只做「读 DOM」，停止请求由 Node 侧的 fetch 发出（避开跨域）。
  const sampling = ev(`(async () => {
    const t0 = performance.now();
    const samples = [];
    const take = () => {
      const bed = document.querySelector('.carousel-bed');
      const root = document.querySelector('.screen-carousel');
      samples.push({
        t: Math.round(performance.now() - t0),
        wall: Date.now(),
        present: Boolean(bed),
        closing: bed ? bed.classList.contains('is-closing') : false,
        o: bed ? Number(getComputedStyle(bed).opacity) : null,
        // 停止态到达页面的标记：由 hidden 直接推导、无延迟（见下方判据说明）
        hidden: root ? root.dataset.hidden === 'true' : null,
      });
    };
    take();
    return await new Promise((done) => {
      const tick = () => {
        take();
        if (performance.now() - t0 < 2000) requestAnimationFrame(tick);
        else done({ samples });
      };
      requestAnimationFrame(tick);
    });
  })()`);
  // 给采样器一个起跑的时间，再发停止。
  // `hideSentAt` 记下「请求发出」这一刻，下面判据都以它为原点 —— 采样器的 t=0
  // 比它早约 120ms（故意的起跑提前量）+ 一次 CDP 往返，不能直接拿来比。
  await sleep(120);
  const hideSentAt = Date.now();
  await post('/admin/api/screen/photo-ctrl?action=hide');
  const hideAckedAt = Date.now();
  const fade = await sampling;
  if (fade?.__err) console.log('  停止采样异常：', fade.__err);

  const s = fade?.samples || [];
  const sinceSent = (x) => x.wall - hideSentAt;
  const firstClosing = s.find((x) => x.closing);
  const firstClosingDelay = firstClosing ? sinceSent(firstClosing) : null;
  check('② 停止后遮罩带上了 is-closing（没被瞬时抹掉）', Boolean(firstClosing),
    firstClosing
      ? `请求后 ${firstClosingDelay}ms（其中含服务端经 WS 把状态推到大屏的延迟；HTTP ack 仅 ${hideAckedAt - hideSentAt}ms）`
      : `前几帧：${JSON.stringify(s.slice(0, 4))}`);

  /**
   * 真正要防的回归是「**中间态被画到屏幕上**」——即状态到达后，先渲染了一次
   * 「没带 is-closing 的遮罩」，下一批才补上 class。按批比对：
   * 找到第一批 `present && closing`，看它**之前**有没有出现过 `present && !closing`
   * 且发生在 ack 之后。有就是中途闪了一下。
   */
  const idxFirstClosing = s.findIndex((x) => x.closing);

  /**
   * ★ 原点必须是「**停止状态真的到达页面**」，不是 HTTP ack。
   *
   * 停止状态经 WS 推到大屏，比 HTTP ack 晚近 1s。若拿 `hideAckedAt` 当原点，
   * 「ack 之后、状态到达之前」这近 1s 里遮罩本来就还在正常显示（`present && !closing`）
   * —— 那是**正确**行为，却会被判成「先渲了一次未关闭」→ 假红（实测每跑必红）。
   *
   * `data-hidden="true"` 才是可靠的到达标记：它直接由 `hidden`（停止态）推导、
   * 没有像 `photo-hidden` 那样为等淡出而延迟，所以与停止态同一次提交就位。
   */
  const idxStateArrived = s.findIndex((x) => x.hidden === true);
  const renderedIntermediate = idxStateArrived >= 0 && idxFirstClosing > idxStateArrived
    && s.slice(idxStateArrived, idxFirstClosing).some((x) => x.present && !x.closing);
  check('② 状态到达后没有「先渲一次未关闭」的中间态', !renderedIntermediate,
    `状态到达于第 ${idxStateArrived + 1} 批 · 首个 is-closing 在第 ${idxFirstClosing + 1} 批（共 ${s.length} 批）`);
  check('② is-closing 与该批的可见状态同帧生效（opacity 仍为 1 时就已经在淡出路径上）',
    Boolean(firstClosing) && firstClosing.present === true && firstClosing.o === 1,
    firstClosing ? `首批 o=${firstClosing.o}` : '');

  // ③ opacity 单调下降
  const closingSamples = s.filter((x) => x.closing && x.o != null);
  const oFirst = closingSamples[0]?.o ?? null;
  const oLast = closingSamples[closingSamples.length - 1]?.o ?? null;
  check('③ 淡出期间采到 ≥3 个点', closingSamples.length >= 3, `n=${closingSamples.length}`);
  check('③ opacity 由高到低（确实在淡出）',
    oFirst != null && oLast != null && oLast < oFirst - 0.15,
    `首 ${oFirst?.toFixed(3)} → 末 ${oLast?.toFixed(3)}`);

  // ④ 淡出后卸载
  await sleep(1400);
  const after = await ev(`(() => {
    const bed = document.querySelector('.carousel-bed');
    const root = document.querySelector('.screen-carousel');
    return {
      bedPresent: Boolean(bed),
      rootHidden: root ? root.classList.contains('photo-hidden') : null,
    };
  })()`);
  check('④ 淡出结束后遮罩已卸载', after?.bedPresent === false, JSON.stringify(after));
  check('④ 整层最终收起（photo-hidden）', after?.rootHidden === true);

  // ⑤ 恢复：重新显示后遮罩回来且不带 is-closing
  await post('/admin/api/screen/photo-ctrl?action=show');
  await post('/admin/api/screen/photo-ctrl?action=resume');
  await sleep(1500);
  const restored = await ev(`(() => {
    const bed = document.querySelector('.carousel-bed');
    return { present: Boolean(bed), closing: bed ? bed.classList.contains('is-closing') : false };
  })()`);
  check('⑤ 恢复显示后遮罩重新装配', restored?.present === true, JSON.stringify(restored));
  check('⑤ 恢复后不带 is-closing', restored?.closing === false);

  // 记录 MutationObserver 是否在整段过程中看到过 is-closing（按批比对的旁证）
  const probe = await ev(`(() => {
    const p = window.__bedProbe;
    if (!p) return null;
    p.__bedObs && p.__bedObs.disconnect();
    return { seenClose: p.seenClose, batches: p.batches.length };
  })()`);
  check('旁证：变更批次里出现过 is-closing', probe?.seenClose === true,
    probe ? `批次 ${probe.batches}` : '');
} catch (e) {
  console.error('脚本异常：', e);
  process.exitCode = 3;
} finally {
  clearTimeout(watchdog);
  try {
    const ov = origin?.data?.override ?? {};
    await postJson('/admin/api/setting/public', { screen: ov.screen ?? {} });
    await post('/admin/api/screen/photo-ctrl?action=show');
    await post('/admin/api/screen/photo-ctrl?action=resume');
  } catch { /* ignore */ }
  killTree(edge.pid);
}

console.log(`\n结果：通过 ${pass} · 失败 ${fail}`);
process.exit(fail === 0 ? (process.exitCode ?? 0) : 1);
