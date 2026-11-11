/**
 * 大屏实时预览卡「不再悬浮」验收（需 8899 后端 + 3000 前端）。
 *
 * 2026-11-11 按用户要求删掉了浮动（画中画）：预览恒在控制台网格里，不能拖、不记位置。
 * 本脚本把「删干净了」和「删过头了」两边都钉住：
 *   ① 卡片恒在网格内、`position: static`，不存在浮动按钮 / 尺寸档 / 位置记忆键；
 *   ② 「✕ 关闭预览」仍卸载 iframe，状态带与大屏声音总开关仍在；「▶ 开启预览」能装回来；
 *   ③ 预览静音按钮仍在（只静音本机预览，不影响现场）。
 *
 * 用法：node web/scripts/verify-preview-inline.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9273;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const WATCHDOG_MS = 180_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-pv-inline-'));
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
    { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);

  const waitFor = async (expr, timeoutMs = 60_000, label = '') => {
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
  await sleep(2500);

  // ---------------------------------------------------------------- ① 恒在网格内
  console.log('\n============ ① 预览卡恒在网格内，没有浮动入口 ============');
  const inline = await ev(`(() => {
    const c = document.querySelector('[data-card="preview"]');
    if (!c) return { err: '没有预览卡' };
    const cs = getComputedStyle(c);
    return {
      inGrid: Boolean(c.closest('[data-testid="screen-console-grid"]')),
      position: cs.position,
      hasFloatAttr: c.hasAttribute('data-floating'),
      floatBtn: Boolean(document.querySelector('[data-testid="preview-float-btn"]')),
      dragHandle: Boolean(document.querySelector('[data-preview-drag]')),
      posKey: (() => { try { return localStorage.getItem('wedding-admin-pv-pos'); } catch { return 'n/a'; } })(),
      sizeBtns: [...document.querySelectorAll('[data-card="preview"] button')]
        .map((b) => (b.textContent || '').trim())
        .filter((t) => t === '小' || t === '中' || t === '大'),
    };
  })()`);

  check('卡片仍在控制台网格里（没有被 portal 出去）',
    inline.inGrid === true, `inGrid=${inline.inGrid}`);
  check('卡片定位是 static（不是 fixed 悬浮态）',
    inline.position === 'static', `position=${inline.position}`);
  check('浮动按钮与拖动把手都不存在',
    inline.floatBtn === false && inline.dragHandle === false,
    `floatBtn=${inline.floatBtn} drag=${inline.dragHandle}`);
  check('不再写位置记忆键（wedding-admin-pv-pos）',
    inline.posKey === null, `posKey=${inline.posKey}`);
  check('不再有「小 / 中 / 大」浮动尺寸档',
    Array.isArray(inline.sizeBtns) && inline.sizeBtns.length === 0,
    JSON.stringify(inline.sizeBtns));

  // ---------------------------------------------------------------- ② 关闭 / 开启
  console.log('\n============ ② 关闭预览仍能卸载 iframe，开启能装回 ============');
  const stageBefore = await ev(`document.querySelectorAll('[data-preview-frame="1"]').length`);
  await ev(`(() => { document.querySelector('[data-testid="preview-close-btn"]').click(); return 1; })()`);
  await sleep(1200);
  const closed = await ev(`(() => {
    const c = document.querySelector('[data-card="preview"]');
    return {
      frames: document.querySelectorAll('[data-preview-frame="1"]').length,
      note: Boolean(document.querySelector('[data-testid="preview-closed-note"]')),
      band: Boolean(c && c.querySelector('[data-status="lifecycle"]')),
      muteSwitch: Boolean(document.querySelector('[data-testid="screen-master-mute"]')),
      open: c ? c.getAttribute('data-open') : null,
    };
  })()`);
  check('关闭前 iframe 存在', stageBefore === 1, `${stageBefore} 个`);
  check('关闭后 iframe 被卸载（预览通道断开）', closed.frames === 0, `${closed.frames} 个`);
  check('关闭后给出说明文案', closed.note === true);
  check('关闭后状态带与大屏声音开关仍在',
    closed.band === true && closed.muteSwitch === true,
    `band=${closed.band} mute=${closed.muteSwitch}`);

  await ev(`(() => { document.querySelector('[data-testid="preview-open-btn"]').click(); return 1; })()`);
  await waitFor(`document.querySelectorAll('[data-preview-frame="1"]').length === 1`, 20_000, '预览装回');
  const reopened = await ev(`(() => ({
    frames: document.querySelectorAll('[data-preview-frame="1"]').length,
    inGrid: Boolean(document.querySelector('[data-card="preview"]')?.closest('[data-testid="screen-console-grid"]')),
    position: getComputedStyle(document.querySelector('[data-card="preview"]')).position,
  }))()`);
  check('▶ 开启预览后 iframe 装回，且仍在网格内',
    reopened.frames === 1 && reopened.inGrid === true && reopened.position === 'static',
    JSON.stringify(reopened));

  // ---------------------------------------------------------------- ③ 预览静音
  console.log('\n============ ③ 预览静音按钮保留（只影响本机预览） ============');
  const muteBefore = await ev(`(() => {
    const b = [...document.querySelectorAll('[data-card="preview"] button')]
      .find((x) => (x.textContent || '').includes('预览'));
    return b ? b.textContent.trim() : null;
  })()`);
  await ev(`(() => {
    const b = [...document.querySelectorAll('[data-card="preview"] button')]
      .find((x) => (x.textContent || '').includes('预览'));
    if (b) b.click();
    return 1;
  })()`);
  await sleep(600);
  const muteAfter = await ev(`(() => {
    const b = [...document.querySelectorAll('[data-card="preview"] button')]
      .find((x) => (x.textContent || '').includes('预览'));
    return b ? b.textContent.trim() : null;
  })()`);
  check('预览静音按钮存在且可切换',
    Boolean(muteBefore) && Boolean(muteAfter) && muteBefore !== muteAfter,
    `${muteBefore} → ${muteAfter}`);

  console.log(`\n============ 结果：${pass} PASS / ${fail} FAIL ============`);
  process.exitCode = fail === 0 ? 0 : 1;
} finally {
  clearTimeout(watchdog);
  killTree(edge.pid);
}
