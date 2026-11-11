/** 探针：从页面加载起就抓 WS 里所有带 bulletEnabled 的帧，看服务端到底推的什么值。 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB = 'http://127.0.0.1:3000';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9267;
const PWD = 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
const auth = { Authorization: `Bearer ${token}` };
const st = async () => (await fetch(`${API}/admin/api/screen/status`, { headers: auth }).then((r) => r.json())).data;
const post = (p) => fetch(`${API}${p}`, { method: 'POST', headers: auth }).then((r) => r.json());

await post('/admin/api/screen/bullet-switch?enabled=true');
await sleep(300);
console.log('导航前后端：', (await st()).bulletEnabled);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-frame-'));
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
const frames = [];
let id = 0; const pending = new Map();
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); return; }
  if (m.method === 'Network.webSocketFrameReceived') {
    const d = m.params?.response?.payloadData || '';
    if (/bulletEnabled/.test(d)) {
      let mark = '';
      try {
        const j = JSON.parse(d);
        mark = `code=${j.code}`;
        if (j.code === 20) mark += ` bulletEnabled=${JSON.parse(j.data).bulletEnabled}`;
        else if (j.code === 21) mark += ` overlay=${JSON.parse(j.data).overlay?.bulletEnabled}`;
      } catch { mark = 'parse-fail'; }
      frames.push(`t=${Date.now() % 1000000} ${mark}`);
    }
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
const ev = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
  if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
  return r.result.value;
};

await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
await sleep(1200);
await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
await sleep(5000);
await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return 1; })()`);
await sleep(6000);

const ui = await ev(`(() => {
  const sw = document.querySelector('[data-testid="bullet-switch"]');
  return sw ? sw.getAttribute('aria-checked') : 'missing';
})()`);
console.log('UI：', ui, ' 后端：', (await st()).bulletEnabled);
console.log('\nWS 帧（取前 20 条）：');
console.log(frames.slice(0, 20).join('\n') || '（无）');
console.log(`\n共 ${frames.length} 条`);

await post('/admin/api/screen/bullet-switch?enabled=true');
killTree(edge.pid);
