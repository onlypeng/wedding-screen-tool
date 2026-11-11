/**
 * 量一量大屏控制台到底多高 —— 「紧凑密度」前后对比。
 *
 * 同一页面测两遍：先摘掉 `.console-dense`（= 改造前的标准密度），再加上它（= 紧凑密度），
 * 这样基线不受别的因素影响。两种视口各测一次：
 *   - 1366×768：婚礼现场最常见的笔记本（headless 无浏览器边框，实际还要再减约 130px）
 *   - 1920×1080：现场外接的大显示器
 *
 * 用法：node web/scripts/measure-console-height.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9237;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-measure-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

const MEASURE = `(() => {
  const sec = document.querySelector('[data-testid="screen-control-tab"]');
  const grid = document.querySelector('[data-testid="screen-console-grid"]');
  if (!sec) return { err: '没找到大屏控制 Tab' };
  const cards = {};
  document.querySelectorAll('[data-card]').forEach((el) => {
    cards[el.dataset.card] = Math.round(el.getBoundingClientRect().height);
  });
  const r = sec.getBoundingClientRect();
  const h = (sel) => {
    const el = document.querySelector(sel);
    return el ? Math.round(el.getBoundingClientRect().height) : 0;
  };
  return {
    viewport: window.innerHeight,
    section: Math.round(r.height),
    header: sec.firstElementChild ? Math.round(sec.firstElementChild.getBoundingClientRect().height) : 0,
    grid: grid ? Math.round(grid.getBoundingClientRect().height) : 0,
    previewStage: h('[data-preview-stage]'),
    statusBand: h('[data-testid="screen-status-band"]'),
    pageScroll: document.documentElement.scrollHeight,
    needScroll: Math.round(r.bottom - window.innerHeight),
    cards,
  };
})()`;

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

  // 打开后台并进入大屏控制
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

  const results = {};
  for (const [label, w, h] of [['1366x768', 1366, 768], ['1920x1080', 1920, 1080]]) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, sessionId);
    await sleep(1200);

    // ① 基线：摘掉紧凑密度
    await ev(`(() => { document.querySelector('[data-testid="screen-control-tab"]').classList.remove('console-dense'); return 1; })()`);
    await sleep(600);
    const before = await ev(MEASURE);

    // ② 紧凑：加回来
    await ev(`(() => { document.querySelector('[data-testid="screen-control-tab"]').classList.add('console-dense'); return 1; })()`);
    await sleep(600);
    const after = await ev(MEASURE);

    results[label] = { before, after };
  }

  // 试验：同一页面把网格临时改成 4 列（不落盘，只量一下会不会更矮）
  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false }, sessionId);
  await sleep(800);
  await ev(`(() => { const g = document.querySelector('[data-testid="screen-console-grid"]');
    g.style.gridTemplateColumns = 'repeat(4, minmax(0, 1fr))'; return 1; })()`);
  await sleep(800);
  const fourCols = await ev(MEASURE);

  console.log('\n================ 大屏控制台高度实测 ================');
  for (const [label, { before, after }] of Object.entries(results)) {
    if (before?.err || after?.err) {
      console.log(`${label}: 测量失败 ${before?.err || after?.err}`);
      continue;
    }
    console.log(`\n--- 视口 ${label}（视口高 ${after.viewport}px，真实浏览器还要再减约 130px 边框） ---`);
    console.log(`  标准密度：控制台高 ${before.section}px，页面总高 ${before.pageScroll}px，需向下滑 ${Math.max(0, before.needScroll)}px`);
    console.log(`  紧凑密度：控制台高 ${after.section}px，页面总高 ${after.pageScroll}px，需向下滑 ${Math.max(0, after.needScroll)}px`);
    console.log(`  省下 ${before.section - after.section}px（${Math.round((1 - after.section / before.section) * 100)}%）`);
    console.log(`  各卡高度（紧凑）：${Object.entries(after.cards).map(([k, v]) => `${k} ${v}`).join(' / ')}`);
    console.log(`  细分：页头 ${after.header} / 网格 ${after.grid} / 预览画面 ${after.previewStage} / 状态带 ${after.statusBand}`);
    console.log(`  细分（标准）：页头 ${before.header} / 网格 ${before.grid} / 预览画面 ${before.previewStage} / 状态带 ${before.statusBand}`);
    console.log(`  一屏装下：${after.needScroll <= 0 ? '是' : '否，还差 ' + after.needScroll + 'px'}`);
  }
  if (fourCols && !fourCols.err) {
    console.log(`\n--- 对照：1366x768 下改 4 列（仅试验，未落盘） ---`);
    console.log(`  紧凑密度：控制台高 ${fourCols.section}px，需向下滑 ${Math.max(0, fourCols.needScroll)}px`);
    console.log(`  各卡高度：${Object.entries(fourCols.cards).map(([k, v]) => `${k} ${v}`).join(' / ')}`);
  }

  console.log('\n====================================================');
} catch (err) {
  console.log('测量出错：', err instanceof Error ? err.message : err);
} finally {
  killTree(edge.pid);
  process.exit(0);
}
