/** 最小探针：后端固定为「开放」，全新打开页面，看 UI 到底显示什么。 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB = 'http://127.0.0.1:3000';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9266;
const PWD = 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
const auth = { Authorization: `Bearer ${token}` };
const st = async () => (await fetch(`${API}/admin/api/screen/status`, { headers: auth }).then((r) => r.json())).data;
const post = (p) => fetch(`${API}${p}`, { method: 'POST', headers: auth }).then((r) => r.json());

await post('/admin/api/screen/bullet-switch?enabled=true');
await sleep(400);
console.log('后端（导航前）：', (await st()).bulletEnabled);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-min-'));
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

for (let i = 0; i < 12; i += 1) {
  await sleep(1500);
  const ok = await ev(`!!document.querySelector('[data-testid="bullet-switch"]')`);
  const ui = await ev(`(() => {
    const sw = document.querySelector('[data-testid="bullet-switch"]');
    const chip = document.querySelector('[data-status="bullet"]');
    return { aria: sw ? sw.getAttribute('aria-checked') : 'missing', chip: chip ? chip.innerText.replace(/\\s+/g,' ') : 'missing' };
  })()`);
  const api = await st();
  console.log(`+${(i + 1) * 1.5}s  控件出现=${ok}  UI=${JSON.stringify(ui)}  后端=${api.bulletEnabled}`);
  if (!ok) {
    await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return !!b; })()`);
  }
}

await post('/admin/api/screen/bullet-switch?enabled=true');
killTree(edge.pid);
