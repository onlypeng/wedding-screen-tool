/**
 * 探针：抓「点开关 → 开放」这一下，页面到底收到了什么。
 *
 * 同时记录两路：
 *   - HTTP：所有 /screen/status 与 bullet-switch 的响应体（拿 URL + body）；
 *   - WS：所有 WebSocket 帧里带 bulletEnabled 的（code 20 控制台状态 / code 21 快照）。
 *
 * 目的：判断 UI 卡在「已静默」到底是①没发请求、②响应里就是 false、
 * 还是③响应是 true 但某个 WS 帧随后把它盖回 false。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB = 'http://127.0.0.1:3000';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9265;
const PWD = 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
const auth = { Authorization: `Bearer ${token}` };
const apiPost = (p) => fetch(`${API}${p}`, { method: 'POST', headers: auth }).then((r) => r.json());

const profile = mkdtempSync(path.join(tmpdir(), 'edge-net-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
setTimeout(() => { console.log('!! watchdog'); killTree(edge.pid); process.exit(3); }, 150000).unref();

const httpLog = [];
const wsLog = [];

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
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); return; }
    if (m.method === 'Network.webSocketFrameReceived') {
      const d = m.params?.response?.payloadData || '';
      if (/bulletEnabled/.test(d)) wsLog.push(`${Date.now() % 1000000} ← ${d.slice(0, 220)}`);
    }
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
  await send('Network.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  const waitFor = async (expr, timeout = 30000) => {
    const end = Date.now() + timeout;
    for (;;) { if (await ev(expr)) return true; if (Date.now() > end) return false; await sleep(400); }
  };

  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1500);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await waitFor(`!![...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制')`);
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return 1; })()`);
  await waitFor(`!!document.querySelector('[data-testid="bullet-switch"]')`);

  // 页面内抓 HTTP 响应体
  await ev(`(() => {
    window.__http = [];
    const orig = window.fetch;
    window.fetch = async function (...args) {
      const u = args[0];
      const url = typeof u === 'string' ? u : (u && u.url) ? u.url : String(u);
      const r = await orig.apply(this, args);
      try {
        if (/screen\\/status|bullet-switch|bullet-reset/.test(url)) {
          const c = r.clone();
          c.text().then((t) => window.__http.push({ url, status: r.status, body: (t || '').slice(0, 180) }));
        }
      } catch (e) { /* noop */ }
      return r;
    };
    return 1;
  })()`);

  await apiPost('/admin/api/screen/bullet-switch?enabled=true');
  await sleep(1000);
  await ev(`(() => { const b = document.querySelector('[data-testid="tools-refresh"]'); if (b) b.click(); return 1; })()`);
  await sleep(1500);

  const uiState = () => ev(`(() => {
    const sw = document.querySelector('[data-testid="bullet-switch"]');
    return { ui: sw ? sw.getAttribute('aria-checked') : 'missing' };
  })()`);

  console.log('基线 UI：', await uiState());

  // ---- 关闭（带确认）
  await ev(`(() => { document.querySelector('[data-testid="bullet-switch"]').click(); return 1; })()`);
  await sleep(600);
  await ev(`(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    const btn = d && [...d.querySelectorAll('button')].find((b) => b.textContent.includes('静默'));
    if (btn) btn.click();
    return 1;
  })()`);
  await sleep(2000);
  console.log('关闭后 UI：', await uiState());
  await ev(`(() => { window.__http.length = 0; return 1; })()`);
  wsLog.length = 0;

  // ---- 打开（不该有确认框）
  console.log('\n>>> 点击开关，期望直接变开放');
  await ev(`(() => { document.querySelector('[data-testid="bullet-switch"]').click(); return 1; })()`);
  await sleep(4000);
  console.log('打开后 UI：', await uiState());

  console.log('\n本阶段 HTTP（页面视角）：');
  const http = (await ev('window.__http') || []);
  console.log(http.length ? http.map((h) => `${h.status} ${h.url}\n     ${h.body}`).join('\n') : '（无）');

  console.log('\n本阶段 WS 帧（含 bulletEnabled）：');
  console.log(wsLog.length ? wsLog.join('\n') : '（无）');

  await apiPost('/admin/api/screen/bullet-switch?enabled=true');
} finally {
  await apiPost('/admin/api/screen/bullet-switch?enabled=true').catch(() => {});
  console.log('\n已还原为开放');
  killTree(edge.pid);
}
