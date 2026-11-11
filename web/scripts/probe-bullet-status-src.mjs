/** 探针：后台自己拉一次 status，和 UI 渲染出来的各字段逐项比对，定位「谁在说谎」。 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB = 'http://127.0.0.1:3000';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9268;
const PWD = 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
const auth = { Authorization: `Bearer ${token}` };
const post = (p) => fetch(`${API}${p}`, { method: 'POST', headers: auth }).then((r) => r.json());
await post('/admin/api/screen/bullet-switch?enabled=true');

const profile = mkdtempSync(path.join(tmpdir(), 'edge-x-'));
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
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
  if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
  return r.result.value;
};

await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
await sleep(1200);
await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
await sleep(4000);
await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return 1; })()`);
await sleep(5000);

console.log('页面内直接拉 status：');
console.log(await ev(`(async () => {
  const r = await fetch('http://localhost:8899/admin/api/screen/status', { headers: { Authorization: 'Bearer ' + localStorage.getItem('wedding_admin_token') } });
  const j = await r.json();
  return { http: r.status, code: j.code, bulletEnabled: j.data && j.data.bulletEnabled, def: j.data && j.data.bulletEnabledDefault, online: j.data && j.data.online, lifecycle: j.data && j.data.lifecycle };
})()`));

console.log('\nUI 渲染出来的各状态徽标：');
console.log(await ev(`(() => {
  const out = {};
  document.querySelectorAll('[data-status]').forEach((c) => { out[c.dataset.status] = c.innerText.replace(/\\s+/g, ' '); });
  return out;
})()`));

console.log('\n弹幕行：', await ev(`(() => {
  const sw = document.querySelector('[data-testid="bullet-switch"]');
  return { aria: sw && sw.getAttribute('aria-checked'), text: (document.querySelector('[data-testid="bullet-state"]')||{}).textContent };
})()`));

await post('/admin/api/screen/bullet-switch?enabled=true');
killTree(edge.pid);
