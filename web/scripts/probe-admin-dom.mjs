/** 探针：后台登录 + 打开大屏控制 Tab，把页面里「到底渲染了什么」dump 出来。 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB = 'http://127.0.0.1:3000';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9262;
const PWD = 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;

const profile = mkdtempSync(path.join(tmpdir(), 'edge-dump-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
setTimeout(() => { killTree(edge.pid); process.exit(3); }, 90000).unref();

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
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
  if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
  return r.result.value;
};

await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
await sleep(2000);
console.log('① 未注入 token 时：', await ev(`({ url: location.pathname, title: document.title, bodyLen: document.body.innerText.length, snippet: document.body.innerText.slice(0,120) })`));

await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
await sleep(3000);
console.log('② 注入后：', await ev(`({ url: location.pathname, nav: [...document.querySelectorAll('button,a')].map(e=>e.textContent.trim()).filter(t=>t&&t.length<12).slice(0,25) })`));

await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return !!b; })()`);
await sleep(3500);
console.log('③ 点大屏控制后：', await ev(`({
  tab: !!document.querySelector('[data-testid="screen-control-tab"]'),
  quick: !!document.querySelector('[data-card="quick"]'),
  bullet: !!document.querySelector('[data-testid="bullet-switch"]'),
  band: !!document.querySelector('[data-testid="screen-status-band"]'),
  err: (document.querySelector('nextjs-portal') || {}).innerText ? document.querySelector('nextjs-portal').innerText.slice(0,400) : 'no-overlay',
  bodyTail: document.body.innerText.slice(0, 300),
})`));

killTree(edge.pid);
