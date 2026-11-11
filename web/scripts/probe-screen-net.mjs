/**
 * 抓 /screen 页的控制台报错与失败请求（判断「图片不显示」是不是加载失败）。
 * 用法：node web/scripts/probe-screen-net.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const URL_PATH = process.env.SCREEN_PATH || '/screen';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9335);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(path.join(tmpdir(), 'edge-sn-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
process.on('exit', () => killTree(edge.pid));

async function target() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const p = list.find((t) => t.type === 'page');
      if (p) return p.webSocketDebuggerUrl;
    } catch { /* noop */ }
    await sleep(200);
  }
  throw new Error('no target');
}
const ws = new WebSocket(await target());
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
const events = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id) {
    const p = pending.get(m.id);
    if (p) { pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
    return;
  }
  events.push(m);
};
const send = (method, params = {}) => new Promise((res, rej) => {
  seq += 1; pending.set(seq, { res, rej });
  ws.send(JSON.stringify({ id: seq, method, params }));
});

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');
await send('Network.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: `${WEB}${URL_PATH}` });
await sleep(12000);

const failed = events
  .filter((e) => e.method === 'Network.loadingFailed')
  .map((e) => e.params);
const resp = events
  .filter((e) => e.method === 'Network.responseReceived')
  .map((e) => ({ url: e.params.response.url, status: e.params.response.status }))
  .filter((r) => r.status >= 400 || /image|media|screen|config/.test(r.url));
const logs = events
  .filter((e) => e.method === 'Runtime.consoleAPICalled')
  .map((e) => `${e.params.type}: ${(e.params.args || []).map((a) => a.value ?? a.description ?? '').join(' ')}`)
  .slice(-40);
const exceptions = events
  .filter((e) => e.method === 'Runtime.exceptionThrown')
  .map((e) => e.params.exceptionDetails?.exception?.description || e.params.exceptionDetails?.text);

console.log('--- 失败请求 ---');
console.log(JSON.stringify(failed.slice(0, 20), null, 2));
console.log('--- 关键响应 ---');
console.log(JSON.stringify(resp.slice(0, 40), null, 2));
console.log('--- 控制台 ---');
console.log(logs.join('\n'));
console.log('--- 异常 ---');
console.log(exceptions.join('\n') || '(无)');

ws.close();
killTree(edge.pid);
process.exit(0);
