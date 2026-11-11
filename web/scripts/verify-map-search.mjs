/**
 * 验收：邀请函「婚礼地点」的地点搜索 / 取当前地点名（2026-11-08）。
 *
 * 背景：真机上搜不出东西。根因是高德 Key 的**服务平台**类型 —— JS API 的
 * `AMap.AutoComplete / PlaceSearch` 只认「Web端(JS API)」Key，本项目那把是
 * 「Web 服务」类型，插件一搜就回 `USERKEY_PLAT_NOMATCH`（地图本身照常渲染，
 * 所以现场看着「地图好好的，就是搜不了」）。
 *
 * 修法：搜索与逆地理改由服务端 `/admin/api/map/**` 走 REST（同一把 Key 的正当用法），
 * 前端失败再退回地图页内的 JS 搜索（百度那头正相反：浏览器 AK 调 REST 会 240）。
 *
 * 断言：
 *   M1 地图 iframe 就绪（状态行不是「加载中/失败」）
 *   M2 搜「西湖国宾馆」能出结果，且结果里带「西湖」
 *   M3 状态行说明找到了几个（不再是「搜索中…」卡住）
 *   M4 点第一条结果后：经度/纬度被回填成该 POI 的坐标、地点名被填上、地图标记跟着走
 *   M5 「取当前地点名」能解析出名字（或明确说没解析出来，但不报错）
 *   M6 服务端两个端点：鉴权被保护（无 Token 401）、空关键词给业务负码
 *
 * 用法：node web/scripts/verify-map-search.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9872);
const KEYWORD = process.env.MAP_KEYWORD || '西湖国宾馆';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  ✓ ${name}${detail ? `  （${detail}）` : ''}`); }
  else { fail += 1; console.log(`  ✗ ${name}${detail ? `  （${detail}）` : ''}`); }
}

const LAN_IP = (() => {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) if (item.family === 'IPv4' && !item.internal) return item.address;
  }
  return '127.0.0.1';
})();
const WEB = process.env.SCREEN_WEB || `http://${LAN_IP}:3000`;
const OUT = path.resolve(process.cwd(), '.logs');
mkdirSync(OUT, { recursive: true });

// ---- ① 服务端契约（不走页面，先钉白盒） ----
console.log('① 服务端端点');
const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: 'test-admin-pwd' }),
})).json();
const token = login?.data?.token;
const auth = { Authorization: `Bearer ${token}` };
const noToken = await fetch(`${API}/admin/api/map/search?keyword=x`);
check('M6a 地点搜索要 ADMIN Token（无 Token 401）', noToken.status === 401, `status=${noToken.status}`);
const emptyKeyword = await (await fetch(`${API}/admin/api/map/search?keyword=`, { headers: auth })).json();
check('M6b 空关键词给业务负码而不是 500', emptyKeyword.code !== 200 && Boolean(emptyKeyword.msg),
  `code=${emptyKeyword.code} msg=${emptyKeyword.msg}`);
const apiSearch = await (await fetch(`${API}/admin/api/map/search?keyword=${encodeURIComponent(KEYWORD)}`, { headers: auth })).json();
check('M0 服务端搜索能返回地点', apiSearch.code === 200 && Array.isArray(apiSearch.data) && apiSearch.data.length > 0,
  `code=${apiSearch.code} ${Array.isArray(apiSearch.data) ? `${apiSearch.data.length} 条` : apiSearch.msg}`);

// ---- ② 真实页面 ----
const profile = mkdtempSync(path.join(tmpdir(), 'edge-mapsearch-'));
const edge = spawn(EDGE, [
  // ★ 这里**不加** --disable-gpu：高德 v2 是 WebGL 渲染，禁掉 GPU 后地图只剩灰底
  // （瓦片不画、但标记与搜索都正常），截图会让人误以为「地图坏了」。
  '--headless=new', '--no-first-run', '--no-default-browser-check',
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
/** 打开后，服务端搜索请求一律失败（用来反证「退回地图页内搜索」这条兜底） */
let failMapSearch = false;
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.method === 'Fetch.requestPaused') {
    const reqId = m.params.requestId;
    if (failMapSearch) void send('Fetch.failRequest', { requestId: reqId, errorReason: 'Failed' });
    else void send('Fetch.continueRequest', { requestId: reqId });
    return;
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
  if (r.exceptionDetails) return { __err: r.exceptionDetails.text };
  return r.result?.value;
};
/** 轮询到条件成立（不写死 sleep，页面/网络快慢都要吃得住） */
const waitFor = async (expression, timeoutMs = 15000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await ev(expression)) return true;
    await sleep(200);
  }
  return false;
};
/** 真点击（React 的 onClick 要 pointer 事件，直接 el.click() 有时拿不到） */
const clickSelector = async (selector) => {
  const box = await ev(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  if (!box) return false;
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: box.x, y: box.y, button: 'left', clickCount: 1 });
  return true;
};

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1100, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${WEB}/admin` });
  await sleep(1500);
  await ev(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)})`);
  await send('Page.navigate', { url: `${WEB}/admin` });
  await sleep(4000);

  console.log('\n② 真实页面');
  await waitFor(`Boolean(document.querySelector('[data-tab="invite"]'))`, 20000);
  await clickSelector('[data-tab="invite"]');
  await waitFor(`Boolean(document.querySelector('[data-invite-tab="map"]'))`, 20000);
  await clickSelector('[data-invite-tab="map"]');
  check('M1a 切到「地图」页签，选点器出现',
    await waitFor(`Boolean(document.querySelector('[data-map-search-input]'))`, 15000));

  const ready = await waitFor(
    `(() => { const s = document.querySelector('[data-map-status]'); return !!s && /地图已就绪/.test(s.textContent); })()`,
    20000);
  check('M1b 地图 iframe 就绪（状态行不再是加载中/失败）', ready,
    String(await ev(`(document.querySelector('[data-map-status]')||{}).textContent || ''`)));

  // 输入关键词（键盘输入，让 React 的 onChange 正常收到）
  await clickSelector('[data-map-search-input]');
  await send('Input.insertText', { text: KEYWORD });
  await clickSelector('[data-map-search-btn]');
  const gotList = await waitFor(`Boolean(document.querySelector('[data-map-results] [data-map-result]'))`, 20000);
  const titles = gotList ? await ev(`[...document.querySelectorAll('[data-map-result]')].map((el) => el.getAttribute('data-map-result'))`) : [];
  check('M2 搜「' + KEYWORD + '」能出结果', gotList && titles.length > 0, `${titles.length} 条：${titles.slice(0, 3).join(' / ')}`);
  check('M2b 结果与关键词相关（含「西湖」）', (titles || []).some((t) => String(t).includes('西湖')),
    (titles || []).slice(0, 2).join(' / '));

  const statusAfterSearch = await ev(`(document.querySelector('[data-map-status]')||{}).textContent || ''`);
  check('M3 状态行给出「找到 N 个地点」（不再卡在「搜索中…」）',
    /找到 \d+ 个地点/.test(String(statusAfterSearch)), String(statusAfterSearch).slice(0, 60));

  // 点第一条结果
  const first = apiSearch.data[0];
  await clickSelector('[data-map-results] [data-map-result]');
  await sleep(600);
  const lng = Number(await ev(`(document.querySelector('[data-map-lng]')||{}).value || 0`));
  const lat = Number(await ev(`(document.querySelector('[data-map-lat]')||{}).value || 0`));
  check('M4a 点结果后经度被回填成该地点坐标',
    Math.abs(lng - first.lng) < 1e-4, `${lng} vs ${first.lng}`);
  check('M4b 点结果后纬度被回填成该地点坐标',
    Math.abs(lat - first.lat) < 1e-4, `${lat} vs ${first.lat}`);
  const placeName = String(await ev(`(document.querySelector('[data-map-place-name]')||{}).value || ''`));
  check('M4c 地点名自动填成选中的那一条', placeName.includes('西湖') || placeName === first.name,
    `「${placeName}」`);
  const marker = await ev(`(() => {
    const f = document.querySelector('iframe[title="地图选点"]');
    try { return f && f.contentWindow.__pickerApi ? f.contentWindow.__pickerApi.getState().point : null; } catch (e) { return null; }
  })()`);
  check('M4d 地图标记也移到了该坐标',
    Boolean(marker) && Math.abs(marker.lng - first.lng) < 1e-3 && Math.abs(marker.lat - first.lat) < 1e-3,
    JSON.stringify(marker));

  // 取当前地点名
  await clickSelector('[data-map-reverse-btn]');
  const reverseOk = await waitFor(
    `(() => { const s = document.querySelector('[data-map-status]'); return !!s && /当前地点：|没解析出地点名/.test(s.textContent); })()`,
    20000);
  check('M5 「取当前地点名」有明确结果（解析出名字或明确说解析不出，不报错）', reverseOk,
    String(await ev(`(document.querySelector('[data-map-status]')||{}).textContent || ''`)).slice(0, 70));

  /* ---- M7 兜底链路：服务端搜索不可用时，必须真的去调地图页内的 JS 搜索 ----
     这是给「另一类 Key」留的路（百度的浏览器 AK 调 REST 会回 240），
     只断言「状态行说了什么」不够 —— 直接在 iframe 里给 search 打计数钩子，
     并把服务端请求人为打死，看它有没有被调到。 */
  await ev(`(() => {
    const f = document.querySelector('iframe[title="地图选点"]');
    if (!f || !f.contentWindow.__pickerApi) return false;
    window.__pickerSearchCalls = 0;
    const api = f.contentWindow.__pickerApi;
    if (!api.__wrapped) {
      const origin = api.search.bind(api);
      api.search = (kw) => { window.__pickerSearchCalls += 1; return origin(kw); };
      api.__wrapped = true;
    }
    return true;
  })()`);
  await send('Fetch.enable', { patterns: [{ urlPattern: '*admin/api/map/search*', requestStage: 'Request' }] });
  failMapSearch = true;
  await clickSelector('[data-map-search-input]');
  await send('Input.selectAll', {}).catch(() => undefined);
  await ev(`(() => {
    const el = document.querySelector('[data-map-search-input]');
    el.focus(); el.select();
    return true;
  })()`);
  await send('Input.insertText', { text: '外滩' });
  await clickSelector('[data-map-search-btn]');
  const fallbackHit = await waitFor(`Number(window.__pickerSearchCalls || 0) > 0`, 12000);
  const fallbackStatus = String(await ev(`(document.querySelector('[data-map-status]')||{}).textContent || ''`));
  check('M7 服务端搜索不可用时退回地图页内 JS 搜索（未静默失败）', fallbackHit,
    `调用次数=${await ev('Number(window.__pickerSearchCalls || 0)')} 状态「${fallbackStatus.slice(0, 40)}」`);
  failMapSearch = false;
  await send('Fetch.disable', {});

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(OUT, 'map-search.png');
  writeFileSync(file, Buffer.from(shot.data, 'base64'));
  console.log(`\n截图：${file}`);
} finally {
  ws.close();
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
}
process.exit(fail === 0 ? 0 : 1);
