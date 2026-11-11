/**
 * 探针：单独打开高德选点页，看「地点搜索」这条链到底断在哪。
 *
 * 直接在 iframe 页里（不走管理台）：
 *   ① AMap 脚本是否就绪、key 是否被拒；
 *   ② AMap.plugin 加载 AutoComplete / PlaceSearch / Geocoder 成功没；
 *   ③ 手动跑一次 AutoComplete + PlaceSearch，看返回码与 tips 内容（有没有 location）；
 *   ④ 截图。
 *
 * 用法：node web/scripts/probe-amap-search.mjs [关键词]
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9870);
const KEYWORD = process.argv[2] || '西湖国宾馆';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LAN_IP = (() => {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) if (item.family === 'IPv4' && !item.internal) return item.address;
  }
  return '127.0.0.1';
})();
const WEB = process.env.SCREEN_WEB || `http://${LAN_IP}:3000`;
const OUT = path.resolve(process.cwd(), '.logs');
mkdirSync(OUT, { recursive: true });

const pub = await (await fetch(`${API}/config/public`)).json();
const key = pub?.data?.map?.amapKey || '';
console.log('amapKey =', key ? `${key.slice(0, 6)}…(${key.length})` : '(空)');
console.log('coords  =', pub?.data?.map?.longitude, pub?.data?.map?.latitude, 'zoom', pub?.data?.map?.zoom);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-amap-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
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
const netLog = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'Network.responseReceived') {
    const u = m.params.response.url;
    if (/amap\.com/.test(u)) netLog.push(`${m.params.response.status} ${u.slice(0, 150)}`);
  }
  if (m.method === 'Network.requestWillBeSent') {
    const u = m.params.request.url;
    if (/amap\.com/.test(u)) netLog.push(`→ ${u.slice(0, 150)}`);
  }
  if (m.method === 'Runtime.consoleAPICalled') {
    const txt = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
    if (/amap|AMap|SCODE|search|地点/i.test(txt)) netLog.push(`[console] ${txt.slice(0, 160)}`);
  }
  if (m.method === 'Log.entryAdded') {
    const t = m.params.entry.text || '';
    if (/amap/i.test(t)) netLog.push(`[log] ${t.slice(0, 160)}`);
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
  if (r.exceptionDetails) return { __err: r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || '') };
  return r.result?.value;
};

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${WEB}/invite/amap-picker.html?key=${encodeURIComponent(key)}` });
  await sleep(8000);

  console.log('\n== ① 页面状态 ==');
  console.log(JSON.stringify(await ev(`(() => {
    const api = window.__pickerApi;
    return {
      amap: typeof window.AMap,
      version: window.AMap && window.AMap.version,
      refused: window.__mapRefusedReason || '',
      state: api ? api.getState() : null,
      mapText: (document.getElementById('map').innerText || '').slice(0, 200),
    };
  })()`)));

  console.log('\n== ② plugin 加载 ==');
  console.log(JSON.stringify(await ev(`(async () => {
    if (!window.AMap) return { err: 'no AMap' };
    const names = ['AMap.AutoComplete', 'AMap.PlaceSearch', 'AMap.Geocoder'];
    try {
      await new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('plugin timeout 6s')), 6000);
        window.AMap.plugin(names, () => { clearTimeout(t); res(); });
      });
      return { ok: true, has: names.map((n) => typeof eval('window.' + n)) };
    } catch (e) { return { ok: false, err: String(e && e.message || e) }; }
  })()`)));

  console.log('\n== ③ 直接跑 AutoComplete ==');
  console.log(JSON.stringify(await ev(`(async () => {
    try {
      const ac = new window.AMap.AutoComplete({ city: '全国' });
      const r = await new Promise((res) => {
        const t = setTimeout(() => res({ timeout: true }), 8000);
        ac.search(${JSON.stringify(KEYWORD)}, (status, result) => { clearTimeout(t); res({ status, result }); });
      });
      if (r.timeout) return { timeout: true };
      const raw = (() => { try { return typeof r.result === 'string' ? r.result : JSON.stringify(r.result); } catch (e) { return String(r.result); } })();
      const tips = (r.result && r.result.tips) || [];
      return {
        status: r.status,
        info: r.result && r.result.info,
        count: tips.length,
        raw: String(raw).slice(0, 300),
        first3: tips.slice(0, 3).map((t) => ({
          name: t.name, district: t.district, adcode: t.adcode,
          loc: t.location ? [t.location.getLng(), t.location.getLat()] : null,
        })),
      };
    } catch (e) { return { err: String(e && e.message || e) }; }
  })()`)));

  console.log('\n== ④ PlaceSearch ==');
  console.log(JSON.stringify(await ev(`(async () => {
    try {
      const ps = new window.AMap.PlaceSearch({ pageSize: 8, pageIndex: 1 });
      const r = await new Promise((res) => {
        const t = setTimeout(() => res({ timeout: true }), 8000);
        ps.search(${JSON.stringify(KEYWORD)}, (status, result) => { clearTimeout(t); res({ status, result }); });
      });
      if (r.timeout) return { timeout: true };
      const raw = (() => { try { return typeof r.result === 'string' ? r.result : JSON.stringify(r.result); } catch (e) { return String(r.result); } })();
      const pois = (r.result && r.result.poiList && r.result.poiList.pois) || [];
      return {
        status: r.status,
        info: r.result && r.result.info,
        count: pois.length,
        raw: String(raw).slice(0, 300),
        first3: pois.slice(0, 3).map((p) => ({
          name: p.name, address: p.address,
          loc: p.location ? [p.location.getLng(), p.location.getLat()] : null,
        })),
      };
    } catch (e) { return { err: String(e && e.message || e) }; }
  })()`)));

  console.log('\n== ⑤ __pickerApi.search 端到端（父页面视角）==');
  console.log(JSON.stringify(await ev(`(async () => {
    window.__mapPickerBus = {
      onSearchResults: (list) => { window.__got = list; },
      onError: (m) => { window.__gotErr = m; },
    };
    const ok = window.__pickerApi.search(${JSON.stringify(KEYWORD)});
    await new Promise((r) => setTimeout(r, 5000));
    return { returned: ok, got: window.__got, err: window.__gotErr || null };
  })()`)));

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(OUT, 'amap-picker.png');
  writeFileSync(file, Buffer.from(shot.data, 'base64'));
  console.log('\n截图', file);

  console.log('\n== amap 网络（前 30 条）==');
  console.log(netLog.slice(0, 30).join('\n') || '(没有 amap 请求)');
} finally {
  ws.close();
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}
