/** 探针：顺着 React fiber 往上找，把 ScreenControlTab 传给卡片的 ctx.status 原样读出来。 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB = 'http://127.0.0.1:3000';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9269;
const PWD = 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
const auth = { Authorization: `Bearer ${token}` };
const post = (p) => fetch(`${API}${p}`, { method: 'POST', headers: auth }).then((r) => r.json());
await post('/admin/api/screen/bullet-switch?enabled=true');

const profile = mkdtempSync(path.join(tmpdir(), 'edge-fiber-'));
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

const dump = await ev(`(() => {
  const all = [...document.querySelectorAll('[data-testid="bullet-switch"]')];
  const out = all.map((el) => {
    const fkey = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    let f = el[fkey];
    let props = null;
    let comp = null;
    let depth = 0;
    while (f && depth < 30) {
      const p = f.memoizedProps;
      if (p && p.ctx) { props = p.ctx; comp = (f.type && (f.type.displayName || f.type.name)) || 'anon'; break; }
      f = f.return; depth += 1;
    }
    const s = props && props.status;
    return {
      aria: el.getAttribute('aria-checked'),
      dataOn: el.dataset.on,
      comp,
      statusType: s === null ? 'null' : Array.isArray(s) ? 'array' : typeof s,
      statusBullet: s ? String(s.bulletEnabled) : 'n/a',
      keySample: s && typeof s === 'object' ? Object.keys(s).slice(0, 24) : null,
      ownPropsBullet: el[fkey] && el[fkey].memoizedProps ? String(el[fkey].memoizedProps['aria-checked']) : 'n/a',
    };
  });
  const chips = [...document.querySelectorAll('[data-status="bullet"]')].map((c) => ({
    text: c.innerText.replace(/\\s+/g, ' '),
    visible: !!(c.offsetWidth || c.offsetHeight),
    card: c.closest('[data-card]') ? c.closest('[data-card]').dataset.card : 'none',
  }));
  return { count: all.length, switches: out, chips };
})()`);

console.log('RAW:', JSON.stringify(dump).slice(0,1500));
console.log('每个实例：', JSON.stringify(dump.switches, null, 2));
console.log('\n弹幕徽标：', JSON.stringify(dump.chips, null, 2));

await post('/admin/api/screen/bullet-switch?enabled=true');
killTree(edge.pid);
