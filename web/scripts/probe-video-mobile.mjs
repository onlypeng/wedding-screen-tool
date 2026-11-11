/**
 * 诊断大屏视频在**手机 UA** 下的播放行为（为「一直重复循环开头」取证）。
 *
 * 做法：手机 UA + 手机视口打开 /screen → 通过后台接口推视频 → 每 250ms 采一次
 * `<video>.currentTime / paused / ended / readyState`，同时采一次服务端快照的
 * `video{position,positionedAt,seq,playing}`。回放头**往回跳**（比前一采样小 0.5s 以上）
 * 就是「重复开头」的铁证，并打印当时双方的值。
 *
 * 用法：node web/scripts/probe-video-mobile.mjs
 * 结束会自动停止推流（收摊）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9370);
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LAN_IP = (() => {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) if (item.family === 'IPv4' && !item.internal) return item.address;
  }
  return '127.0.0.1';
})();
const WEB = process.env.SCREEN_WEB || `http://${LAN_IP}:3000`;

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) { console.log('SKIP 无 token'); process.exit(2); }
const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
const stopVideo = () => fetch(`${API}/admin/api/screen/video-ctrl?action=stop`, { method: 'POST', headers: auth });
await stopVideo();

const profile = mkdtempSync(path.join(tmpdir(), 'edge-vm-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
process.on('exit', () => { killTree(edge.pid); });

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
await send('Network.enable');
await send('Emulation.setUserAgentOverride', { userAgent: UA, platform: 'Linux armv8l' });
await send('Emulation.setDeviceMetricsOverride', {
  width: 390, height: 844, deviceScaleFactor: 2, mobile: true, screenWidth: 390, screenHeight: 844,
});
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
await send('Page.navigate', { url: `${WEB}/screen` });
await sleep(6000);

// 推视频（接口是 @RequestParam，不是 JSON body —— 用 body 会被当成空 url ⇒ 变成「收起视频」）
const list = await (await fetch(`${API}/media/list?type=video`)).json();
const wantId = process.env.VIDEO_ID ? Number(process.env.VIDEO_ID) : null;
const v = (wantId ? list.data?.find((x) => x.id === wantId) : null) ?? list.data?.[0];
if (!v) { console.log('SKIP 没有视频'); process.exit(2); }
const LOOP = process.env.VIDEO_LOOP === '1';
console.log('推视频:', v.id, v.name, v.url, 'loop=', LOOP);
const pushQs = new URLSearchParams({
  url: v.url, name: v.name || v.filename, mode: 'full', loop: LOOP ? 'true' : 'false',
  muted: 'true', pauseMusic: 'false',
});
const pushRes = await fetch(`${API}/admin/api/screen/video?${pushQs}`, { method: 'POST', headers: auth });
console.log('推流返回:', pushRes.status, (await pushRes.text()).slice(0, 120));
// 后端会按 media.duration_ms 自己判定「播完」，先把它打出来，便于判断是不是时长登记偏短
const media = await (await fetch(`${API}/media/list?type=video`)).json();
const meta = (media.data || []).find((x) => x.id === v.id);
console.log('库里登记时长(ms):', meta?.durationMs ?? meta?.duration_ms ?? '(字段未下发)', ' 文件大小:', meta?.fileSize);

const SAMPLE = `(() => {
  const el = document.querySelector('video.video-layer');
  if (!el) return null;
  return {
    t: Math.round(el.currentTime * 100) / 100,
    paused: el.paused,
    ended: el.ended,
    rs: el.readyState,
    dur: Number.isFinite(el.duration) ? Math.round(el.duration * 10) / 10 : -1,
    loop: el.loop,
    muted: el.muted,
    src: (el.getAttribute('src') || '').slice(-26),
  };
})()`;

const snaps = [];
let last = null;
let resets = 0;
for (let i = 0; i < 60; i += 1) {
  await sleep(500);
  const s = await evalJs(SAMPLE);
  let st = null;
  try {
    const r = await (await fetch(`${API}/config/screen-state`)).json();
    // 注意：`snapshot` 是一段 **JSON 字符串**（后端 snapshotJson() 内联），不是对象
    const raw = r?.data?.snapshot;
    const snapObj = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const vv = snapObj?.video;
    st = vv ? {
      pos: Number(Number(vv.position).toFixed(2)),
      dur: Number(vv.duration),
      seq: vv.seq,
      playing: vv.playing,
      visible: vv.visible,
      loop: vv.loop,
    } : null;
  } catch { /* noop */ }
  const reset = last && s && s.t + 0.5 < last.t;
  if (reset) resets += 1;
  snaps.push({ i, ...s, server: st, reset });
  if (reset) console.log(`  ↺ 回跳 #${resets}: ${last.t}s → ${s.t}s  server=${JSON.stringify(st)}`);
  last = s;
  if (i === 30) console.log('   ... 15s 采样点');
}
if (process.env.DEBUG_ALL === '1') {
  console.log('\n全部采样:');
  for (const s of snaps) {
    console.log(`  ${String(s.i).padStart(2)} t=${String(s.t).padStart(6)} ${s.reset ? '↺' : ' '} srv.pos=${s.server?.pos ?? '-'}`);
  }
}
console.log('\ntimeline（每 2s 抽一条）:');
for (const s of snaps) {
  if (s.i % 4 !== 0) continue;
  console.log(`  ${String(s.i).padStart(2)} t=${String(s.t).padStart(6)} dur=${String(s.dur).padStart(7)} paused=${s.paused ? 'Y' : 'n'} rs=${s.rs} loop=${s.loop} srv=${s.server ? `pos=${s.server.pos} dur=${s.server.dur} vis=${s.server.visible}` : '-'}`);
}
console.log(`\n回跳次数（15s 内）: ${resets}`);
await stopVideo();
ws.close();
killTree(edge.pid);
process.exit(0);
