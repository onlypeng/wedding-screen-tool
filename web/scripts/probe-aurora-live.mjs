/**
 * 探针：极光背景**到底装配了没有**。
 *
 * 起因：`shot-fx.mjs` 体检里 aurora 一栏是 `均值亮度 0.5 · DOM kind=none`，
 * 而同一次运行里其它样式都正常装配 —— 说明极光这条分支在运行时**没走到**。
 * 本探针不看亮度，只回答三个问题：
 *   ① `.bgfx` 的 `data-bg-kind` 实际是什么；
 *   ② 极光专属节点（`.aurora-veil2` / `.aurora-blob`）在不在树里；
 *   ③ 若不在，页面上的 `.bgfx` 上究竟是哪个类名。
 *
 * 用法：node web/scripts/probe-aurora-live.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB = 'http://127.0.0.1:3000';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9291;
const PWD = 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) { console.log('SKIP 拿不到 token'); process.exit(2); }
const auth = { Authorization: `Bearer ${token}` };
const postJson = (p, body) => fetch(`${API}${p}`, {
  method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
}).then((r) => r.json());
const origin = await (await fetch(`${API}/admin/api/setting/public`, { headers: auth })).json();

const profile = mkdtempSync(path.join(tmpdir(), 'edge-aurora-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
const watchdog = setTimeout(() => { console.log('!! watchdog'); killTree(edge.pid); process.exit(3); }, 120000);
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
  await send('Console.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false }, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  // 收集页面控制台报错（组件抛错时 React 会把整棵子树卸载 → 看起来就是「没渲染」）
  const consoleMsgs = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Runtime.consoleAPICalled') {
      const t = (m.params.args || []).map((a) => a.value ?? a.description).join(' ');
      if (/error|Error|Warning|警告/.test(t)) consoleMsgs.push(t.slice(0, 300));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      consoleMsgs.push('EXC ' + (m.params.exceptionDetails?.exception?.description || '').slice(0, 300));
    }
  });

  await postJson('/admin/api/setting/public', { screen: { background: 'aurora' } });
  await sleep(600);
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);

  /**
   * 等到**背景真的装配成 aurora**（不是固定 sleep）。
   *
   * 曾经固定 `sleep(4000)` 就直接量，结果 `.bgfx` 数是 0 —— 后来查明那是
   * SSR 首帧的 `stars` 兜底（`StarBackground` 只渲 `<canvas class="stars-canvas">`，
   * **没有 `.bgfx` 包装**），client 配置还没落地。固定 sleep 在 dev 模式
   * 首次编译时必然不够，必须按条件轮询。
   */
  let settled = null;
  for (let i = 0; i < 60; i += 1) {
    await sleep(500);
    const s = await ev(`(() => {
      const r = document.querySelector('[data-bg-kind]');
      return r ? r.dataset.bgKind : null;
    })()`);
    if (s === 'aurora') { settled = s; break; }
    if (i === 59) settled = s;
  }
  console.log('背景装配结果：', settled, `（期望 aurora；null=只有 stars 兜底）`);
  await sleep(800);

  const info = await ev(`(() => {
    const all = [...document.querySelectorAll('.bgfx')];
    const root = document.querySelector('.bgfx[data-bg-kind]');
    const cs = root ? getComputedStyle(root) : null;
    const v2 = document.querySelector('.aurora-veil2');
    const blob = document.querySelector('.aurora-blob');
    const bgAfter = root ? getComputedStyle(root, '::after') : null;
    return {
      bgfxCount: all.length,
      rootExists: Boolean(root),
      dataKind: root ? root.dataset.bgKind : null,
      cls: root ? root.className : null,
      veil2: document.querySelectorAll('.aurora-veil2').length,
      blobs: document.querySelectorAll('.aurora-blob').length,
      veil2Anim: v2 ? getComputedStyle(v2).animationName : null,
      blobBlur: blob ? getComputedStyle(blob).filter : null,
      blobOpacity: blob ? getComputedStyle(blob).opacity : null,
      bgAfterImage: bgAfter ? bgAfter.backgroundImage.slice(0, 120) : null,
      bgTint: cs ? cs.getPropertyValue('--bgfx-tint').trim() : null,
      veilBeforeFilter: root ? getComputedStyle(root, '::before').filter : null,
      veilBeforeOpacity: root ? getComputedStyle(root, '::before').opacity : null,
    };
  })()`);
  console.log('页面探针：', JSON.stringify(info, null, 2));
  if (consoleMsgs.length) {
    console.log('\n控制台报错（前 8 条）：');
    consoleMsgs.slice(0, 8).forEach((m) => console.log('  - ' + m));
  } else {
    console.log('\n控制台无报错');
  }
} catch (e) {
  console.error('脚本异常：', e);
  process.exitCode = 3;
} finally {
  clearTimeout(watchdog);
  try {
    await postJson('/admin/api/setting/public', { screen: { background: origin?.data?.screen?.background ?? 'stars' } });
    console.log('已还原背景');
  } catch { /* ignore */ }
  killTree(edge.pid);
}
