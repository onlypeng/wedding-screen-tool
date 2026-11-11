/**
 * 诊断：大屏各文字浮层在「文字长短变化」时的尺寸波动。
 *
 * 目的：找出哪些浮层会因为文字出现/变长而改变自身尺寸（进而「打乱」画面）。
 * 用法：node web/scripts/diagnose-screen-text-space.mjs（需 3000 前端 + 8899 后端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9261;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let token = '';
try {
  token = (await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: 'test-admin-pwd' }) })).json())?.data?.token ?? '';
} catch { /* 下面报错 */ }
if (!token) {
  console.log('SKIP  拿不到管理员 token');
  process.exit(2);
}
const A = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const post = (p, body) =>
  fetch(`${API}${p}`, { method: 'POST', headers: A, body: body ? JSON.stringify(body) : undefined })
    .then((r) => r.json()).catch(() => null);
const get = (p) => fetch(`${API}${p}`, { headers: A }).then((r) => r.json()).catch(() => null);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-text-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

const RECT = (sel) => `(() => {
  const el = document.querySelector(${JSON.stringify(sel)});
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  return {
    w: +r.width.toFixed(1), h: +r.height.toFixed(1),
    top: +r.top.toFixed(1), left: +r.left.toFixed(1),
    lines: Math.round(r.height / (parseFloat(cs.lineHeight) || 1)),
    whiteSpace: cs.whiteSpace, overflowWrap: cs.overflowWrap,
    minH: cs.minHeight, maxH: cs.maxHeight,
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
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride',
    { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
  for (let i = 0; i < 40; i += 1) {
    if (await ev(`Boolean(document.querySelector('.screen-root'))`)) break;
    await sleep(400);
  }
  await sleep(2500);

  // ---------------- 公告条：短文本 vs 长文本 ----------------
  console.log('===== 公告条（.announce-bar）=====');
  for (const [label, text] of [
    ['短（6 字）', '请入座'],
    ['中（20 字）', '请各位亲友入座，婚礼即将开始'],
    ['长（62 字）', '请各位亲友入座，婚礼即将开始。请将手机调至静音，谢谢配合。仪式将在十分钟后正式开始，请还未入座的宾客尽快就座。'],
  ]) {
    await post(`/admin/api/screen/announce?text=${encodeURIComponent(text)}`);
    await sleep(1200);
    const r = await ev(RECT('.announce-bar'));
    console.log(`  ${label.padEnd(12)} →`, JSON.stringify(r));
  }
  await post('/admin/api/screen/announce?text=');
  await sleep(800);

  // ---------------- 中奖名单：名字 / 奖项长短不一 ----------------
  console.log('\n===== 中奖名单（.winner-panel / .winner-grid / .winner-card / .winner-name）=====');
  for (const [label, items] of [
    ['名字都很短', [
      { userName: '张三', prizeName: '一等奖' },
      { userName: '李四', prizeName: '一等奖' },
      { userName: '王五', prizeName: '一等奖' },
    ]],
    ['名字长短混杂（含长名 / 长奖项）', [
      { userName: '张三', prizeName: '一等奖' },
      { userName: '欧阳娜娜·斯图亚特·冯·霍恩海姆', prizeName: '特等大奖（由新人共同抽取并现场颁发）' },
      { userName: '李四', prizeName: '三等奖' },
      { userName: '王五', prizeName: '参与奖' },
    ]],
  ]) {
    await post('/admin/api/screen/show-winners', items);
    await sleep(1200);
    const panel = await ev(RECT('.winner-panel'));
    const grid = await ev(RECT('.winner-grid'));
    const cards = await ev(`[...document.querySelectorAll('.winner-card')].map((el) => {
      const r = el.getBoundingClientRect();
      return { w: +r.width.toFixed(1), h: +r.height.toFixed(1), top: +r.top.toFixed(1) };
    })`);
    const names = await ev(`[...document.querySelectorAll('.winner-name')].map((el) => +el.getBoundingClientRect().height.toFixed(1))`);
    console.log(`  ${label}`);
    console.log('    panel :', JSON.stringify(panel));
    console.log('    grid  :', JSON.stringify(grid));
    console.log('    cards :', JSON.stringify(cards));
    console.log('    name高:', JSON.stringify(names));
  }
  await post('/admin/api/screen/show-winners', []);
  await sleep(600);

  // ---------------- 只为量「预留空间」现状的静态元素 ----------------
  console.log('\n===== 其他文字浮层（当前尺寸，看是否需要预留）=====');
  const others = await ev(`(() => {
    const mk = (html) => { const b = document.createElement('div'); b.id = '__t'; b.style.cssText =
      'position:absolute;left:-9999px;top:0;visibility:hidden;'; document.querySelector('.screen-root').appendChild(b);
      b.innerHTML = html; return b; };
    const box = mk('<div class="video-gate"><span class="video-gate-card"><span class="video-gate-icon">🔇</span><span class="video-gate-text">点击屏幕任意位置开启声音</span></span></div>'
      + '<div class="carousel-offline"><span class="carousel-offline-dot"></span><span>网络已断开 · 正在重连</span></div>'
      + '<div class="pw-gate"><div class="pw-card"><div class="pw-icon">🔒</div><h1 class="pw-title">现场大屏</h1><p class="pw-sub">此大屏已开启密码保护</p></div></div>');
    const out = {};
    ['video-gate-card', 'video-gate-text', 'carousel-offline', 'pw-card', 'pw-title', 'pw-sub'].forEach((c) => {
      const el = box.querySelector('.' + c);
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      out[c] = { w: +r.width.toFixed(1), h: +r.height.toFixed(1), minW: cs.minWidth, minH: cs.minHeight,
                 whiteSpace: cs.whiteSpace, lines: Math.round(r.height / (parseFloat(cs.lineHeight) || 1)) };
    });
    box.remove();
    return out;
  })()`);
  for (const [k, v] of Object.entries(others ?? {})) console.log(`  ${k.padEnd(20)}`, JSON.stringify(v));
} finally {
  try { ws.close(); } catch { /* 忽略 */ }
  killTree(edge.pid);
  await sleep(400);
}
