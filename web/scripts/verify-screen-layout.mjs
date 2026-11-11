#!/usr/bin/env node
/**
 * 大屏控制页 · 通栏（full-bleed）专项验收。
 *
 * 2026-10-24：大屏控制页原来被 AdminShell 的 `max-w-7xl` 居中收边，1920 屏下
 * 两侧各约 300px 纯空白。本脚本钉住「screen Tab 通栏、其余 Tab 不收边」。
 * （自由布局/可调网格的交互验收在 verify-screen-grid-layout.mjs。）
 *
 * 跑法：node scripts/verify-screen-layout.mjs（需 8899 + 3000 都在跑）
 */

import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB_BASE = process.env.WEB_BASE || 'http://127.0.0.1:3000';
const PWD = 'test-admin-pwd';
const PORT = 9413;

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

// ---------------------------------------------------------------- ① 静态规则
console.log('\n① 静态规则');
{
  const shell = read('src/components/admin/AdminShell.tsx');
  check('AdminShell：screen Tab 进 FULL_BLEED 集合', /FULL_BLEED_TABS\s*=\s*new Set<AdminTab>\(\['screen'\]\)/.test(shell));
  check('AdminShell：full-bleed 分支去掉 max-w（w-full px-3）',
    /FULL_BLEED_TABS\.has\(activeTab\) \? 'w-full px-3' : CONTAINER_CLASS/.test(shell));
  check('AdminShell：其余 Tab 仍走 CONTAINER_CLASS（不影响别的页面）',
    /CONTAINER_CLASS = 'mx-auto w-full max-w-7xl/.test(shell));

  const tab = read('src/components/admin/ScreenControlTab.tsx');
  check('ScreenControlTab：固定布局（ScreenConsoleGrid + CardSlot，无自由/可调布局引用）',
    /<ScreenConsoleGrid>/.test(tab) && /<CardSlot/.test(tab) &&
      !/import.*FreeLayoutCanvas/.test(tab) && !/import.*GridLayoutGrid/.test(tab));
  check('ScreenControlTab：不再用 ConsoleFitScale 等比缩放（它就是两侧大空白 + 字太小的根因）',
    !/import ConsoleFitScale/.test(tab) && !/<ConsoleFitScale/.test(tab));

  const grid = read('src/components/admin/screen/ScreenConsoleGrid.tsx');
  // 2026-11-03：卡片合并成 6 张后收回 3 列（6 张放进 4 列必然每行空 1 格）。
  check('ScreenConsoleGrid：最大 3 列（6 张卡 2 × 3 正好填满，不再有 4 列牌坊）',
    /min-\[1240px\]:grid-cols-3/.test(grid) && !/grid-cols-4/.test(grid));

  // 自由布局的产物必须真的不在磁盘上（防「删了引用没删文件」）
  const fs = await import('node:fs');
  const gone = ['FreeLayoutCanvas.tsx', 'DraggablePanel.tsx'].every(
    (f) => !fs.existsSync(path.join(ROOT, 'src/components/admin/screen', f)),
  );
  check('自由布局组件文件已删除（FreeLayoutCanvas / DraggablePanel）', gone);
}

// ---------------------------------------------------------------- ② CDP 实测
console.log('\n② 真实页面');

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = mkdtempSync(path.join(tmpdir(), 'edge-bleed-'));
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
    { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sid);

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

  // ---- a. full-bleed：大屏控制页的 main 不吃 max-w-7xl
  await ev(`document.querySelector('[data-tab="screen"]').click()`);
  const bleed = await waitFor(`(() => {
    const main = document.querySelector('main[data-full-bleed]');
    if (!main) return false;
    const cs = getComputedStyle(main);
    return cs.maxWidth === 'none' && main.getBoundingClientRect().width > window.innerWidth - 300;
  })()`, 'a: full-bleed 生效');
  check('a：大屏控制页通栏（main max-width:none 且接近全宽）', bleed === true);

  // 对照：切到概览，max-w-7xl 仍在（只治大屏控制，不动别人）
  await ev(`document.querySelector('[data-tab="overview"]').click()`);
  await sleep(2500);
  const other = await ev(`(() => {
    const main = document.querySelector('main[data-full-bleed="0"]');
    return main ? getComputedStyle(main).maxWidth : '(n/a)';
  })()`);
  check('a2：概览页仍是 max-w-7xl（full-bleed 只作用于大屏控制）',
    other === '1280px' || other === '80rem', `max-width=${other}`);
  await ev(`document.querySelector('[data-tab="screen"]').click()`);
  await sleep(1500);

  // ---- b. 工具条只剩网格说明 + 重置（自由模式入口已移除）
  const toolbar = await ev(`(() => {
    const bar = document.querySelector('[data-testid="layout-toolbar"]');
    return {
      exists: !!bar,
      noFreeBtn: !document.querySelector('[data-testid="layout-mode-free"]'),
      fixedTag: (bar ? bar.textContent : '').includes('固定布局'),
      hasAnyLayoutBtn: !!document.querySelector('[data-testid="layout-edit"], [data-testid="layout-done"], [data-testid="grid-layout-reset"]'),
    };
  })()`);
  check('b：工具条无「自由」入口（已移除）', toolbar.noFreeBtn === true);
  check('b：工具条只剩「固定布局」标记，没有任何布局调整按钮（2026-10-27 恢复固定布局）',
    toolbar.fixedTag === true && toolbar.hasAnyLayoutBtn === false, JSON.stringify(toolbar));

  // ---- c. 宽度用满 + 3 列 + 1080p 一屏
  await send('Emulation.setDeviceMetricsOverride',
    { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sid);
  await sleep(1800);
  const wide = await ev(`(() => {
    const grid = document.querySelector('[data-testid="screen-console-grid"]');
    if (!grid) return null;
    const r = grid.getBoundingClientRect();
    const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean);
    return {
      cols: cols.length,
      colW: Math.round(parseFloat(cols[0])),
      gridW: Math.round(r.width),
      left: Math.round(r.left),
      vw: window.innerWidth,
      ratio: Math.round((r.width / window.innerWidth) * 100) / 100,
      scrollH: document.documentElement.scrollHeight,
      vh: window.innerHeight,
    };
  })()`);
  check('c：1920px 下是 3 列', wide && wide.cols === 3, JSON.stringify(wide));
  check('c：网格宽度铺满内容区（≥ 屏宽 85%，两侧只剩导航 + 12px 内边距）',
    !!wide && wide.ratio >= 0.85 && wide.left <= 240, wide ? `ratio=${wide.ratio} left=${wide.left}` : '');
  check('c：1920×1080 一屏放下（不出现竖向滚动）',
    !!wide && wide.scrollH <= wide.vh + 2, wide ? `scrollH=${wide.scrollH} vh=${wide.vh}` : '');
  check('c：每列宽度足够容纳缩略图（≥260px）', !!wide && wide.colW >= 260, `colW=${wide?.colW}`);
} finally {
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}

console.log(`\n结果：${pass} 过 / ${fail} 败`);
if (fail > 0) {
  console.log('失败项：');
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
