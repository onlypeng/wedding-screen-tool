/**
 * 大屏公告条验收（需 8899 + 3000）。
 *
 * 2026-11-12 重做样式后，把四件事钉住：
 *   ① **图标与文字同基线**：图标中心 vs 文字第一行中线 ≤ 1.5px
 *      （旧版给文字预留两行，单行时图标实测比文字低 16.5px）；
 *   ② **单行不再被撑成两行高**：1600 宽下单行条高 ≤ 80px；
 *   ③ **长文有边界**：桌面最多 3 行、宽度不超 82vw；手机最多 5 行；
 *   ④ **手机字号有下限**：390 宽时 ≥ 13px（`--u` 此时只有 3.9px，不设下限会缩成 5px）。
 *
 * 用法：node web/scripts/verify-announce-banner.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9277;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const SHORT = '请各位来宾就座，婚礼即将开始';
const LONG = '请各位来宾尽快入座，婚礼将在十分钟后正式开始。为了保证拍摄效果，请您将手机调至静音，'
  + '并尽量不要在仪式进行中走动；带小朋友的家长请看护好孩子，感谢您的配合，祝大家今晚玩得开心。';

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
const push = (text) => fetch(`${API}/admin/api/screen/announce`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ text }),
});

const MEASURE = `(() => {
  const bar = document.querySelector('.announce-bar');
  if (!bar) return { err: 'no bar' };
  const icon = bar.querySelector('.announce-icon');
  const text = bar.querySelector('.announce-text');
  const cs = getComputedStyle(text);
  const cb = getComputedStyle(bar);
  const br = bar.getBoundingClientRect();
  const ir = icon.getBoundingClientRect();
  const tr = text.getBoundingClientRect();
  const lh = parseFloat(cs.lineHeight);
  return {
    hidden: bar.classList.contains('is-hidden') || getComputedStyle(bar).display === 'none',
    barH: Math.round(br.height),
    barW: Math.round(br.width),
    vw: window.innerWidth,
    fs: parseFloat(cb.fontSize),
    padL: parseFloat(cb.paddingLeft),
    padR: parseFloat(cb.paddingRight),
    lines: Math.round(tr.height / lh),
    lineClamped: text.scrollHeight > text.clientHeight + 1,
    iconCy: +(ir.top + ir.height / 2).toFixed(1),
    firstLineCy: +(tr.top + lh / 2).toFixed(1),
    dIcon: +((ir.top + ir.height / 2) - (tr.top + lh / 2)).toFixed(1),
    gap: Math.round(tr.left - ir.right),
  };
})()`;

const profile = mkdtempSync(path.join(tmpdir(), 'edge-ann-'));
const edge = spawn(EDGE, [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const watchdog = setTimeout(() => {
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
  process.exit(3);
}, 180_000);
watchdog.unref?.();

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* 等待 */ }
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
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  /* ---------------- 桌面 1600×900 ---------------- */
  console.log('\n===== ① 桌面 1600×900 =====');
  await send('Emulation.setDeviceMetricsOverride',
    { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
  await sleep(7000);

  await push(SHORT);
  await sleep(1200);
  const short = await ev(MEASURE);
  check('单行：图标中心与文字第一行中线对齐（≤1.5px）',
    Math.abs(short?.dIcon ?? 99) <= 1.5, `Δ=${short?.dIcon}px（图标 ${short?.iconCy} / 行中线 ${short?.firstLineCy}）`);
  check('单行：条高不再按两行占位（≤80px）', (short?.barH ?? 999) <= 80, `h=${short?.barH}px`);
  check('单行：行数 = 1', short?.lines === 1, `lines=${short?.lines}`);
  check('图标与文字间距 ≈ 0.5em', Math.abs((short?.gap ?? 0) - (short?.fs ?? 0) * 0.5) <= 4,
    `gap=${short?.gap}px / 0.5em=${((short?.fs ?? 0) * 0.5).toFixed(1)}px`);
  check('左右内边距对称（差 ≤2px）', Math.abs((short?.padL ?? 0) - (short?.padR ?? 0)) <= 2,
    `L=${short?.padL} R=${short?.padR}`);

  await push(LONG);
  await sleep(1200);
  const long = await ev(MEASURE);
  check('长文：最多 3 行（超出省略号截断）', (long?.lines ?? 9) <= 3, `lines=${long?.lines} clamped=${long?.lineClamped}`);
  check('长文：宽度不超 82vw', (long?.barW ?? 0) <= (long?.vw ?? 0) * 0.82 + 1,
    `${long?.barW} / ${long?.vw}`);
  check('长文：图标仍贴第一行', Math.abs(long?.dIcon ?? 99) <= 1.5, `Δ=${long?.dIcon}px`);

  /* ---------------- 手机 390×844 ---------------- */
  console.log('\n===== ② 手机 390×844 =====');
  await send('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, sessionId);
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
  await sleep(7000);
  await push(LONG);
  await sleep(1200);
  const mob = await ev(MEASURE);
  check('手机：字号有下限（≥13px，不随 --u 缩到 5px）', (mob?.fs ?? 0) >= 13, `fs=${mob?.fs}px`);
  check('手机：最多 5 行', (mob?.lines ?? 9) <= 5, `lines=${mob?.lines}`);
  check('手机：宽度不超 92vw', (mob?.barW ?? 0) <= (mob?.vw ?? 0) * 0.92 + 1, `${mob?.barW} / ${mob?.vw}`);
  check('手机：图标与第一行仍对齐', Math.abs(mob?.dIcon ?? 99) <= 1.5, `Δ=${mob?.dIcon}px`);

  /* ---------------- 清空 ---------------- */
  console.log('\n===== ③ 关闭公告 =====');
  await push('');
  await sleep(900);
  const cleared = await ev(MEASURE);
  check('清空后公告条隐藏', cleared?.hidden === true, JSON.stringify(cleared));
} finally {
  clearTimeout(watchdog);
  await push('').catch(() => undefined);
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}

console.log(`\n结果：${pass} 过 / ${fail} 败`);
process.exit(fail === 0 ? 0 : 1);
