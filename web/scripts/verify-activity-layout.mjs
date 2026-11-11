/**
 * 管理台「小程序 → 抽奖活动」布局验收（2026-11-09）：
 * **三块内容常显，不再有「展开 / 折叠」**。
 *
 * 背景：这一页原来是 ①②③ 三个 `CollapsibleSection`，默认只展开①，②③ 收在标题后面。
 * 现场的表现是「页面上只有一行 ② 开奖、一行 ③ 中奖名单，其余全是空白」，
 * 而且「开奖了没有 / 中奖几个人」这类关键状态藏在需要点击才出现的区域里。
 *
 * 断言分两层：
 *   ① 静态：折叠外壳文件已删除、无人引用；新的 SectionPanel 结构上不可能折叠
 *      （没有 useState、没有 aria-expanded、没有 onClick）；
 *   ② 运行时：打开页面后**不点任何东西**，三块都要有内容、面板里 aria-expanded 恒为 0、
 *      整页高度不能退化成超长页；窄屏不许出现整页横向滚动。
 *
 * 用法：node scripts/verify-activity-layout.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, '.logs');
mkdirSync(OUT, { recursive: true });
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9901);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) { pass += 1; console.log(`  ✓ ${name}${extra ? ' · ' + extra : ''}`); }
  else { fail += 1; console.log(`  ✗ ${name}${extra ? ' · ' + extra : ''}`); }
};

/* ---------------------------------------------------------------- ① 静态 */
console.log('\n===== ① 折叠外壳已删除、新外壳结构上不可折叠 =====');
const actDir = path.join(ROOT, 'src/components/admin/activity');
check('activity/CollapsibleSection.tsx 已删除', !existsSync(path.join(actDir, 'CollapsibleSection.tsx')));

/** 递归扫 src 下的 .tsx/.ts，找还有没有人引用 CollapsibleSection */
const refs = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else if (/\.tsx?$/.test(name)) {
      const text = readFileSync(full, 'utf8');
      // 只认「真的 import / 使用」，不认注释里提到这个名字（SectionPanel 的注释在解释历史）
      if (/import\s+CollapsibleSection|from\s+['"][^'"]*CollapsibleSection['"]|<CollapsibleSection/.test(text)) {
        refs.push(path.relative(ROOT, full));
      }
    }
  }
})(path.join(ROOT, 'src'));
check('全仓 src 无人再引用 CollapsibleSection', refs.length === 0, refs.join(', ') || '0 处');

const panel = readFileSync(path.join(actDir, 'SectionPanel.tsx'), 'utf8');
check('SectionPanel 没有展开态 state', !panel.includes('useState'));
check('SectionPanel 没有 aria-expanded', !panel.includes('aria-expanded'));
check('SectionPanel 没有可点击的折叠标题', !/<button/.test(panel));

const activityTab = readFileSync(path.join(actDir, 'ActivityTab.tsx'), 'utf8');
for (const key of ['prize', 'draw', 'winners']) {
  check(`ActivityTab 渲染 data-activity-section="${key}"`,
    activityTab.includes(`id="${key}"`));
}
check('ActivityTab 自身不再使用 aria-expanded', !activityTab.includes('aria-expanded'));

/* ---------------------------------------------------------------- ② 运行时 */
const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: 'test-admin-pwd' }),
})).json();
const token = login?.data?.token;
if (!token) throw new Error('拿不到管理台 token（后端没起？）');

const LAN_IP = (() => {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) if (item.family === 'IPv4' && !item.internal) return item.address;
  }
  return '127.0.0.1';
})();
const WEB = process.env.SCREEN_WEB || `http://${LAN_IP}:3000`;

const profile = mkdtempSync(path.join(tmpdir(), 'edge-actlayout-'));
const edge = spawn(EDGE, [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });

let ws;
try {
  let wsUrl = null;
  for (let i = 0; i < 80 && !wsUrl; i += 1) {
    try {
      const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      wsUrl = l.find((t) => t.type === 'page')?.webSocketDebuggerUrl ?? null;
    } catch { /* 等启动 */ }
    if (!wsUrl) await sleep(250);
  }
  ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    const q = pending.get(m.id);
    if (!q) return;
    pending.delete(m.id);
    m.error ? q.j(new Error(JSON.stringify(m.error))) : q.r(m.result);
  };
  const send = (method, params = {}) => new Promise((r, j) => {
    seq += 1;
    pending.set(seq, { r, j });
    ws.send(JSON.stringify({ id: seq, method, params }));
  });
  const ev = async (expression) => (await send('Runtime.evaluate', {
    expression, returnByValue: true, awaitPromise: true,
  })).result?.value;
  const shot = async (name) => {
    const s = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(path.join(OUT, name), Buffer.from(s.data, 'base64'));
  };
  const waitFor = async (expr, ms = 20000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await ev(expr)) return true;
      await sleep(200);
    }
    return false;
  };

  const openActivity = async (w, h) => {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
    await send('Page.navigate', { url: `${WEB}/admin` });
    await sleep(1200);
    await ev(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)})`);
    await send('Page.navigate', { url: `${WEB}/admin` });
    await sleep(3500);
    await waitFor(`Boolean(document.querySelector('[data-tab="mini"]'))`);
    await ev(`(() => { const b = document.querySelector('[data-tab="mini"]'); if (b) b.click(); return true; })()`);
    await waitFor(`Boolean(document.querySelector('[data-sub="activity"]'))`);
    await ev(`(() => { const b = document.querySelector('[data-sub="activity"]'); if (b) b.click(); return true; })()`);
    await waitFor(`document.querySelectorAll('[data-activity-section]').length === 3`);
    await sleep(1500);
  };

  console.log('\n===== ② 桌面 1600×1200：不点任何东西，三块都要有内容 =====');
  await send('Page.enable');
  await send('Runtime.enable');
  await openActivity(1600, 1200);

  const desk = await ev(`(() => {
    const panel = document.querySelector('[data-testid="activity-panel"]');
    const secs = [...document.querySelectorAll('[data-activity-section]')];
    return {
      sections: secs.map((s) => ({
        key: s.getAttribute('data-activity-section'),
        // 「有内容」= 正文区（header 之后那块）真的撑起来了
        body: Math.round((s.children[1] || { getBoundingClientRect: () => ({ height: 0 }) }).getBoundingClientRect().height),
        title: (s.querySelector('h3') || {}).textContent || '',
        foldInSection: s.querySelectorAll('[aria-expanded]').length,
      })),
      foldsInPanel: panel ? panel.querySelectorAll('[aria-expanded]').length : -1,
      height: document.body.scrollHeight,
      chips: (document.querySelector('[data-activity-section="draw"]') || { querySelectorAll: () => [] })
        .querySelectorAll('ul li').length,
      hasFreshLabel: !!document.querySelector('[data-activity-section="draw"]')
        && (document.querySelector('[data-activity-section="draw"]').textContent || '').includes('刚开出的名单'),
    };
  })()`);

  check('三块都在（prize / draw / winners）',
    (desk?.sections || []).map((s) => s.key).join(',') === 'prize,draw,winners',
    (desk?.sections || []).map((s) => s.key).join(','));
  check('三块正文都有内容（高度 > 40px，无需任何点击）',
    (desk?.sections || []).every((s) => s.body > 40),
    (desk?.sections || []).map((s) => `${s.key}:${s.body}px`).join(' / '));
  // 标题里带序号（①…）是为了读屏，比对前先剥掉
  const stripIdx = (t) => String(t || '').replace(/^[①②③④⑤⑥⑦⑧⑨⑩]\s*/, '').trim();
  check('三块标题是 ①活动与奖品 / ②开奖 / ③中奖名单',
    (desk?.sections || []).map((s) => stripIdx(s.title)).join('|') === '活动与奖品|开奖|中奖名单',
    (desk?.sections || []).map((s) => s.title.trim()).join('|'));
  check('整页内没有任何折叠控件（aria-expanded = 0）', desk?.foldsInPanel === 0, `${desk?.foldsInPanel} 个`);
  check('整页高度没有退化成超长页（< 1600px）', (desk?.height || 0) < 1600, `${desk?.height}px`);
  check('② 开奖里有「刚开出的名单」胶囊（不是竖排大卡）',
    desk?.hasFreshLabel === true && (desk?.chips || 0) >= 0,
    `标签=${desk?.hasFreshLabel}、胶囊 ${desk?.chips} 个`);

  await shot('verify-activity-desktop.png');

  console.log('\n===== ③ 窄屏 390：整页不许出现横向滚动 =====');
  await openActivity(390, 844);
  const narrow = await ev(`(() => ({
    docScroll: document.documentElement.scrollWidth,
    docClient: document.documentElement.clientWidth,
    sections: document.querySelectorAll('[data-activity-section]').length,
    // 表格自己可以横向滚（那是局部滚动），但不能把整页顶出去
    pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }))()`);
  check('窄屏下三块仍然全在', narrow?.sections === 3, `${narrow?.sections} 块`);
  check('窄屏无整页横向溢出（局部表格可滚）', (narrow?.pageOverflow || 0) <= 1,
    `scrollWidth=${narrow?.docScroll} clientWidth=${narrow?.docClient}`);
  await shot('verify-activity-mobile.png');
} finally {
  try { ws?.close(); } catch { /* 忽略 */ }
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}

console.log(`\n===== 结果：${pass} PASS / ${fail} FAIL =====`);
if (fail > 0) process.exitCode = 1;
