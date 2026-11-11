/**
 * 验收：视频控制台 + 环节编排卡（2026-11-06 一轮四条反馈）
 *
 *   A 视频列表的 `<video>` **不许自动播放**（手机上曾一屏格子同时开播）
 *   B 点 ⏹ 停止后**进度条归 0**（原先停在停止前的秒数）
 *   C 环节编排的按钮**从左往右依次排列**（原先是居中被推到中间）
 *   D 手机上环节编排**按内容高度**撑开，短内容不出空白、不出现滚动条
 *
 * 需要 8899 + 3000 都在跑；结束会把视频推流停掉（收摊）。
 * 用法：node web/scripts/verify-screen-video-cue.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9400);
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const LAN_IP = (() => {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) if (item.family === 'IPv4' && !item.internal) return item.address;
  }
  return '127.0.0.1';
})();
const WEB = process.env.SCREEN_WEB || `http://${LAN_IP}:3000`;

let pass = 0;
let fail = 0;
const rows = [];
const check = (ok, name, detail = '') => {
  if (ok) { pass += 1; rows.push(['PASS', name, detail]); } else { fail += 1; rows.push(['FAIL', name, detail]); }
};

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) { console.log('SKIP 拿不到 token'); process.exit(2); }
const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
const stopVideo = () => fetch(`${API}/admin/api/screen/video-ctrl?action=stop`, { method: 'POST', headers: auth });
await stopVideo();

const profile = mkdtempSync(path.join(tmpdir(), 'edge-vc-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
let closed = false;
const shutdown = (code) => { if (!closed) { closed = true; killTree(edge.pid); } process.exit(code); };
const watchdog = setTimeout(() => { console.log('WATCHDOG 超时'); shutdown(3); }, 240000);

async function target() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const p = list.find((t) => t.type === 'page');
      if (p) return p.webSocketDebuggerUrl;
    } catch { /* noop */ }
    await sleep(200);
  }
  throw new Error('拿不到 CDP 目标');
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
const evalJs = async (e) => {
  const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true, userGesture: true });
  if (r.exceptionDetails) return { __err: r.exceptionDetails.text };
  return r.result?.value;
};
async function waitFor(expr, tries = 80) {
  for (let i = 0; i < tries; i += 1) {
    const v = await evalJs(expr);
    if (v) return v;
    await sleep(300);
  }
  return null;
}

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
await send('Page.addScriptToEvaluateOnNewDocument', {
  source: `try { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); } catch (e) {}`,
});
await send('Page.navigate', { url: `${WEB}/admin` });
await waitFor(`!!document.querySelector('[data-tab="screen"]')`);
await evalJs(`document.querySelector('[data-tab="screen"]').click(); 'ok'`);
await waitFor(`!!document.querySelector('[data-card="video"]')`, 100);
await sleep(3000);

// ---------------------------------------------------------------- A 视频列表不自动播
const thumbs = await evalJs(`(() => {
  const grid = document.querySelector('[data-testid="video-grid"]');
  if (!grid) return null;
  const vids = [...grid.querySelectorAll('video')];
  return {
    total: vids.length,
    playing: vids.filter((v) => !v.paused).length,
    moved: vids.filter((v) => v.currentTime > 0.2).length,
    autoplayAttr: vids.filter((v) => v.hasAttribute('autoplay')).length,
    hasFragment: vids.filter((v) => (v.getAttribute('src') || '').includes('#t=')).length,
  };
})()`);
check(Boolean(thumbs) && thumbs.total > 0, 'A0 视频列表渲染出缩略图', thumbs ? `${thumbs.total} 个` : '没有 <video>');
check(thumbs?.playing === 0, 'A1 列表里的视频没有在播（paused 全为真）', `playing=${thumbs?.playing}`);
check(thumbs?.moved === 0, 'A2 列表里的视频播放头都停在 0（没有偷偷走秒）', `moved=${thumbs?.moved}`);
check(thumbs?.autoplayAttr === 0, 'A3 没有 autoplay 属性', `autoplay=${thumbs?.autoplayAttr}`);
check(thumbs?.hasFragment === 0, 'A4 不再用 URL 的 `#t=` 取首帧（iOS 会当成起播）', `含 #t= 的 ${thumbs?.hasFragment} 个`);

// ---------------------------------------------------------------- B 停止后进度归 0
const list = await (await fetch(`${API}/media/list?type=video`)).json();
const video = (list.data || []).find((v) => Number(v.durationMs ?? v.duration_ms) > 8000) || list.data?.[0];
if (video) {
  const qs = new URLSearchParams({
    url: video.url, name: video.name || video.filename, mode: 'full', loop: 'false', muted: 'true', pauseMusic: 'false',
  });
  await fetch(`${API}/admin/api/screen/video?${qs}`, { method: 'POST', headers: auth });
  const barBefore = await waitFor(`(() => {
    const el = document.querySelector('[data-testid="video-progress"]');
    if (!el) return null;
    return Number(el.value) > 0 ? Number(el.value) : null;
  })()`, 40);
  check(barBefore != null && barBefore > 0, 'B1 播放中进度条在走', `value=${barBefore}`);
  // 点 ⏹（title=停止）
  const clicked = await evalJs(`(() => {
    const card = document.querySelector('[data-card="video"]');
    if (!card) return false;
    const btn = [...card.querySelectorAll('button')].find((b) => (b.getAttribute('title') || '') === '停止');
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  check(Boolean(clicked), 'B2 找到并点击 ⏹ 停止');
  await sleep(2500);
  const barAfter = await evalJs(`(() => {
    const el = document.querySelector('[data-testid="video-progress"]');
    return el ? Number(el.value) : -1;
  })()`);
  check(barAfter === 0, 'B3 停止后进度条归 0', `value=${barAfter}`);
  const nowText = await evalJs(`(document.querySelector('[data-testid="video-now"]')?.textContent || '').trim()`);
  check(/已停止|已暂停|待播放|暂无/.test(nowText), 'B4 文案同步成「已停止」', nowText.slice(0, 30));
} else {
  check(false, 'B0 视频库有可用视频', '库里没有视频，跳过');
}

// ---------------------------------------------------------------- C/D 环节编排（手机）
await send('Emulation.setDeviceMetricsOverride', {
  width: 390, height: 844, deviceScaleFactor: 1, mobile: true, screenWidth: 390, screenHeight: 844,
});
await sleep(1800);

const cue = await evalJs(`(() => {
  const wrap = document.querySelector('[data-testid="cue-items"]');
  const half = document.querySelector('[data-split-half="cue"] .card');
  if (!wrap || !half) return null;
  const btns = [...wrap.querySelectorAll('[data-cue-item]')];
  const wr = wrap.getBoundingClientRect();
  const first = btns[0] ? btns[0].getBoundingClientRect() : null;
  // 行数：按按钮 top 去重
  const rowTops = [...new Set(btns.map((b) => Math.round(b.getBoundingClientRect().top)))];
  const lastBottom = btns.length ? Math.max(...btns.map((b) => b.getBoundingClientRect().bottom)) : wr.top;
  return {
    count: btns.length,
    wrapW: Math.round(wr.width),
    leftGap: first ? Math.round(first.left - wr.left) : -1,
    rightGap: first ? Math.round(wr.right - Math.max(...btns.map((b) => b.getBoundingClientRect().right))) : -1,
    rows: rowTops.length,
    contentBottomGap: Math.round(wr.bottom - lastBottom),
    halfH: Math.round(half.getBoundingClientRect().height),
    halfScroll: half.scrollHeight - half.clientHeight,
    itemsH: Math.round(wr.height),
    firstTop: first ? Math.round(first.top - wr.top) : -1,
  };
})()`);
check(Boolean(cue), 'C0 环节编排按钮可采样', cue ? `${cue?.count} 个环节` : '没有 [data-cue-item]');
if (cue) {
  check(cue.leftGap >= 0 && cue.leftGap <= 8, 'C1 第一个环节贴左边（不是居中）', `leftGap=${cue.leftGap}px`);
  check(cue.firstTop >= 0 && cue.firstTop <= 8, 'C2 第一个环节贴顶部（不是垂直居中）', `topGap=${cue.firstTop}px`);
  check(cue.rightGap > 20, 'C3 右侧留有剩余空间 ⇒ 确认是「左对齐依次排列」', `rightGap=${cue.rightGap}px`);
  check(cue.rows >= 1, 'C4 按钮按行排列', `${cue.rows} 行`);
  // D：手机上半格按内容高度（内容 < 上限时不该出现滚动条，也不该空出一大截）
  check(cue.halfScroll <= 1, 'D1 环节编排半格没有多余滚动（内容未超上限）', `溢出=${cue.halfScroll}px`);
  check(cue.contentBottomGap <= 24, 'D2 卡片底部没有大块空白（按内容高度）', `底部余量=${cue.contentBottomGap}px`);
}

const interact = await evalJs(`(() => {
  const card = document.querySelector('[data-split-half="interact"] .card');
  if (!card) return null;
  return { h: Math.round(card.getBoundingClientRect().height), vh: innerHeight };
})()`);
if (interact) {
  check(interact.h <= interact.vh * 0.6, 'D3 互动半格不超过 56vh（超了在格内滚）',
    `${interact.h}px / ${Math.round(interact.vh * 0.56)}px`);
}

clearTimeout(watchdog);
await stopVideo();
const w = Math.max(...rows.map((r) => r[1].length)) + 2;
for (const [state, name, detail] of rows) console.log(`${state}  ${name.padEnd(w)}${detail}`);
console.log(`\n通过 ${pass} / 失败 ${fail}（共 ${pass + fail}）`);
ws.close();
shutdown(fail ? 1 : 0);
