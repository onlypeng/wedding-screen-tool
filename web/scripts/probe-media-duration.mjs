/**
 * 用浏览器解码媒体，读出**真实时长**，与库里登记的 `media.duration_ms` 对比。
 * 用法：node web/scripts/probe-media-duration.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9380);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(path.join(tmpdir(), 'edge-md-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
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
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
};
const send = (method, params = {}) => new Promise((res, rej) => {
  seq += 1; pending.set(seq, { res, rej });
  ws.send(JSON.stringify({ id: seq, method, params }));
});
const evalJs = async (e) => (await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true })).result?.value;

await send('Page.enable');
await send('Runtime.enable');
await send('Page.navigate', { url: 'about:blank' });

const list = await (await fetch(`${API}/media/list?type=video`)).json();
const rows = [];
for (const v of list.data ?? []) {
  const d = await evalJs(`new Promise((res) => {
    const el = document.createElement('video');
    el.preload = 'metadata';
    el.src = ${JSON.stringify(`http://127.0.0.1:8899${v.url}`)};
    const done = (ok) => res({ ok, dur: Number.isFinite(el.duration) ? Math.round(el.duration * 1000) : -1 });
    el.addEventListener('loadedmetadata', () => done(true), { once: true });
    el.addEventListener('error', () => done(false), { once: true });
    setTimeout(() => done(false), 15000);
  })`);
  rows.push({ id: v.id, name: (v.name || v.filename).slice(0, 28), size: v.fileSize, db: v.durationMs ?? v.duration_ms, real: d?.dur, ok: d?.ok });
}
console.log('id  库内时长(s)  实际时长(s)  偏差     文件MB  名称');
for (const r of rows) {
  const db = r.db > 0 ? (r.db / 1000).toFixed(1) : '未登记';
  const real = r.real > 0 ? (r.real / 1000).toFixed(1) : '解码失败';
  const diff = r.db > 0 && r.real > 0 ? ((r.real - r.db) / 1000).toFixed(1) + 's' : '-';
  console.log(`${String(r.id).padEnd(4)}${String(db).padEnd(12)}${String(real).padEnd(12)}${String(diff).padEnd(9)}${(r.size / 1048576).toFixed(1).padEnd(8)}${r.name}`);
}
ws.close();
killTree(edge.pid);
process.exit(0);
