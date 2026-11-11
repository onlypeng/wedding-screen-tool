/**
 * 验证大屏控制台的「等比自适应」—— 多分辨率下量：内容自然高、缩放系数、是否还需滚动。
 *
 * 与 measure-console-height.mjs 的区别：那个量的是「固定密度」在不同视口下的高度，
 * 这个量的是「同一套版式按视口等比缩放」之后的实际表现。
 *
 * 视口说明：headless 没有浏览器边框，所以额外测一组「减去约 130px 地址栏/标签页」的
 * 真实可用高度（1366×638 / 1920×950），这才是现场真实看到的情况。
 *
 * 用法：node web/scripts/measure-console-fit.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9238;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-fit-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

const FIT = `(() => {
  const sec = document.querySelector('[data-testid="screen-control-tab"]');
  const outer = document.querySelector('[data-testid="console-fit-outer"]');
  const inner = document.querySelector('[data-testid="console-fit-inner"]');
  const grid = document.querySelector('[data-testid="screen-console-grid"]');
  if (!sec || !outer || !inner) return { err: 'fit 容器未挂载（组件没生效？）' };
  const m = /scale\\(([0-9.]+)\\)/.exec(inner.style.transform || '');
  const scale = m ? Number(m[1]) : 1;
  const cols = grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length : 0;
  const r = sec.getBoundingClientRect();
  return {
    viewport: window.innerHeight,
    section: Math.round(r.height),
    docScroll: document.documentElement.scrollHeight,
    needScroll: Math.max(0, Math.round(document.documentElement.scrollHeight - window.innerHeight)),
    scale: Math.round(scale * 1000) / 1000,
    natural: inner.offsetHeight,
    cols,
    visualW: Math.round(inner.getBoundingClientRect().width),
    containerW: Math.round(outer.getBoundingClientRect().width),
  };
})()`;

const VIEWPORTS = [
  ['1366x768  (headless 满高)', 1366, 768],
  ['1366x638  (768p 真实可用)', 1366, 638],
  ['1280x590  (720p 真实可用)', 1280, 590],
  ['1920x1080 (headless 满高)', 1920, 1080],
  ['1920x950  (1080p 真实可用)', 1920, 950],
  ['2560x1310 (1440p 真实可用)', 2560, 1310],
];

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

  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(3000);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)});
                     localStorage.setItem('wedding-admin-pv-muted', '1'); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(6000);
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return 1; })()`);
  for (let i = 0; i < 40; i += 1) {
    if (await ev(`Boolean(document.querySelector('[data-card="quick"]'))`)) break;
    await sleep(800);
  }
  await sleep(4000);

  console.log('\n============ 大屏控制台 · 等比自适应实测 ============');
  console.log('视口                          自然高  缩放   实占高  需下滑  列数  视觉宽/容器宽');

  for (const [label, w, h] of VIEWPORTS) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, sessionId);
    await sleep(1600);
    const r = await ev(FIT);
    if (r?.err) {
      console.log(`${label}: 测量失败 ${r.err}`);
      continue;
    }
    const pad = (s, n) => String(s).padEnd(n);
    console.log(
      `${pad(label, 30)} ${pad(r.natural + 'px', 7)} ${pad('×' + r.scale, 6)} ${pad(r.section + 'px', 7)} ` +
      `${pad(r.needScroll + 'px', 7)} ${pad(r.cols, 5)} ${r.visualW}/${r.containerW}`
    );
  }

  // ---- 冒烟：缩放状态下「点得准」+ fixed 弹层没被 transform 污染 ----
  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 638, deviceScaleFactor: 1, mobile: false }, sessionId);
  await sleep(1600);
  const hit = await ev(`(() => {
    // 「刷新状态」已下放进现场快捷卡并改名为「⟳ 刷新」，按 testid 找更稳
    const btn = document.querySelector('[data-testid="tools-refresh"]');
    if (!btn) return { err: '找不到刷新按钮' };
    const r = btn.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { hit: btn === el || btn.contains(el), w: Math.round(r.width), h: Math.round(r.height) };
  })()`);
  await ev(`(() => { const b = document.querySelector('[data-testid="tools-password"]'); if (b) b.click(); return 1; })()`);
  await sleep(900);
  const modal = await ev(`(() => {
    const els = [...document.querySelectorAll('*')].filter(el => getComputedStyle(el).position === 'fixed' && el.getBoundingClientRect().width > 200);
    if (!els.length) return { err: '没弹出弹层' };
    const r = els[0].getBoundingClientRect();
    return { top: Math.round(r.top), left: Math.round(r.left), w: Math.round(r.width), h: Math.round(r.height), vw: window.innerWidth, vh: window.innerHeight };
  })()`);

  console.log('\n---- 冒烟（1366×638，缩放 ×0.843）----');
  if (hit?.err) console.log(`  命中测试：${hit.err}`);
  else console.log(`  命中测试：${hit.hit ? '通过' : '失败'}（按钮视觉尺寸 ${hit.w}×${hit.h}）`);
  if (modal?.err) console.log(`  弹层定位：${modal.err}`);
  else {
    const centered = Math.abs(modal.left + modal.w / 2 - modal.vw / 2) < 40 && modal.top >= 0 && modal.top + modal.h <= modal.vh + 4;
    console.log(`  弹层定位：${centered ? '正常' : '异常'}（${modal.w}×${modal.h} @ ${modal.left},${modal.top}，视口 ${modal.vw}×${modal.vh}）`);
  }

  console.log('\n说明：自然高 = 未缩放时的布局高度（同一版式，不随视口改变）；');
  console.log('      实占高 = 缩放后实际占据的高度；需下滑 = 0 即一屏装下。');
  console.log('====================================================');
} catch (err) {
  console.log('测量出错：', err instanceof Error ? err.message : err);
} finally {
  killTree(edge.pid);
  process.exit(0);
}
