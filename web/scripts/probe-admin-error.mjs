/** 探针（含控制台抓包）：后台挂了的话，把浏览器里的报错原样捞出来。 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9263;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(path.join(tmpdir(), 'edge-err-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
setTimeout(() => { killTree(edge.pid); process.exit(3); }, 60000).unref();

for (let i = 0; ; i += 1) {
  try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* */ }
  if (i > 40) throw new Error('DevTools 未就绪');
  await sleep(250);
}
const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page').webSocketDebuggerUrl;
const ws = new WebSocket(wsUrl);
const logs = [];
let id = 0; const pending = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); return; }
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text).slice(0, 300));
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) {
    logs.push(m.params.type.toUpperCase() + ' ' + (m.params.args || []).map((a) => a.description || a.value).join(' | ').slice(0, 300));
  }
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') logs.push('LOG ' + m.params.entry.text + ' ' + (m.params.entry.url || ''));
});
await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
const send = (method, params = {}, sid) => new Promise((resolve, reject) => {
  const mid = ++id; pending.set(mid, { resolve, reject });
  const p = { id: mid, method, params }; if (sid) p.sessionId = sid; ws.send(JSON.stringify(p));
});

const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Runtime.enable', {}, sessionId);
await send('Log.enable', {}, sessionId);
await send('Page.enable', {}, sessionId);

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;

await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
await sleep(6000);
await send('Runtime.evaluate', {
  expression: `(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`,
}, sessionId);
await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
await sleep(6000);
const state = await send('Runtime.evaluate', {
  expression: `({ ready: document.readyState, scripts: document.scripts.length, rootHtml: (document.getElementById('__next') || document.body).innerHTML.length, text: document.body.innerText.slice(0,200) })`,
  returnByValue: true,
}, sessionId);
console.log('页面状态：', state.result.value);
console.log('\n控制台输出：');
console.log(logs.length ? logs.slice(0, 25).join('\n') : '（无错误）');

killTree(edge.pid);
