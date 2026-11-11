/**
 * 探针：邀请函右列预览 iframe 为什么是白屏。
 *
 * 打印 iframe 的 src、contentWindow.location、readyState、body 文本长度，
 * 以及页面内所有失败请求（Network.loadingFailed）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9888);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LAN_IP = (() => {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) if (item.family === 'IPv4' && !item.internal) return item.address;
  }
  return '127.0.0.1';
})();
const WEB = process.env.SCREEN_WEB || `http://${LAN_IP}:3000`;

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: 'test-admin-pwd' }),
})).json();
const token = login?.data?.token;

const profile = mkdtempSync(path.join(tmpdir(), 'edge-prevdbg-'));
const edge = spawn(EDGE, [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
let wsUrl = null;
for (let i = 0; i < 80 && !wsUrl; i += 1) {
  try {
    const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    wsUrl = l.find((t) => t.type === 'page')?.webSocketDebuggerUrl ?? null;
  } catch { /* 等启动 */ }
  if (!wsUrl) await sleep(250);
}
const ws = new WebSocket(wsUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let seq = 0;
const pending = new Map();
const fails = [];
const logs = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'Network.loadingFailed') fails.push(`${m.params.type} ${m.params.errorText} ${m.params.blockedReason || ''}`);
  if (m.method === 'Runtime.consoleAPICalled') {
    logs.push('[console] ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200));
  }
  if (m.method === 'Runtime.exceptionThrown') {
    logs.push('[exception] ' + String(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 300));
  }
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
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) return { __err: r.exceptionDetails.text };
  return r.result?.value;
};
const click = async (sel) => ev(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
const waitFor = async (expr, ms = 25000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await ev(expr)) return true;
    await sleep(250);
  }
  return false;
};

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${WEB}/admin` });
  await sleep(1200);
  await ev(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)})`);
  await send('Page.navigate', { url: `${WEB}/admin` });
  await sleep(4000);
  await waitFor(`Boolean(document.querySelector('[data-tab="invite"]'))`);
  await click('[data-tab="invite"]');
  await waitFor(`Boolean(document.querySelector('[data-testid="invite-preview-frame"] iframe'))`);
  await sleep(6000);

  console.log(JSON.stringify(await ev(`(() => {
    const f = document.querySelector('[data-testid="invite-preview-frame"] iframe');
    if (!f) return { err: 'no iframe' };
    let doc = null;
    let href = '';
    let bodyLen = null;
    let title = '';
    try {
      doc = f.contentDocument;
      href = f.contentWindow.location.href;
      bodyLen = doc && doc.body ? doc.body.innerText.length : null;
      title = doc ? doc.title : '';
    } catch (e) {
      href = 'cross: ' + String(e && e.message);
    }
    const box = document.querySelector('[data-testid="invite-preview-frame"]');
    return {
      src: f.getAttribute('src'),
      srcLen: String(f.getAttribute('src') || '').length,
      href,
      title,
      bodyLen,
      transform: f.style.transform,
      iframeRect: f.getBoundingClientRect().width + 'x' + f.getBoundingClientRect().height,
      boxRect: box ? box.getBoundingClientRect().width + 'x' + box.getBoundingClientRect().height : null,
      ready: doc ? doc.readyState : null,
    };
  })()`), null, 1));

  console.log('\n失败请求：', fails.slice(0, 10).join(' | ') || '（无）');
  console.log('\nconsole/异常：', logs.slice(-8).join('\n') || '（无）');
} finally {
  ws.close();
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}
