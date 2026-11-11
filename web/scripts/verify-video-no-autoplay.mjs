/**
 * 验收：媒体库 / 大屏控制视频列表**不会自动播放**（2026-11-08，第三轮：鸿蒙）。
 *
 * 前两轮都没修干净：先去 `#t=`、再加 `onPlay→pause()`，普通浏览器好了，
 * **鸿蒙浏览器（ArkWeb）照样自己播**，还带出系统播放器浮窗把操作面板盖住
 * （「还会自动播放，并且操作窗也被屏蔽了」）。
 *
 * 第三轮换根：缩略图不再把 `video` 留在页面上 —— 临时造一个离屏 `<video>` 拍下首帧
 * → `toDataURL` → 立刻 `pause()` + 摘 src + `load()` + 移除容器，React 只渲染 `<img>`。
 *
 * 断言：
 *   V1 列表里每个缩略都拿到了 poster 图（`data-video-thumb-state="poster"` + img 真有像素）
 *   V2 列表页里 **`<video>` 数量为 0**（3s 后再查一次仍是 0）⇒ 结构上不可能自动播
 *   V3 页面里没有任何带 `#t=` 的视频地址
 *   V4 鸿蒙/手机点开预览：视频停在 paused，且原生控件还在（能手动播）
 *   V5 桌面点开预览：照旧自动播（别把功能改没了）
 *   V6 `lib/touchDevice.ts` 的 UA 兜底认 OpenHarmony / ArkWeb（鸿蒙 NEXT 的 UA 不带 Android）
 *
 * 用法：node web/scripts/verify-video-no-autoplay.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9878);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** 鸿蒙 NEXT 浏览器的典型 UA：**没有 Android**，只有 OpenHarmony + ArkWeb（现场出问题的环境） */
const HARMONY_UA = 'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 Mobile';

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

// ---- ① 静态：鸿蒙 UA 兜底（不依赖浏览器行为的一条硬检查）----
const touchSrc = readFileSync(new URL('../src/lib/touchDevice.ts', import.meta.url), 'utf8');
check('V6 touchDevice 的 UA 兜底认 OpenHarmony / ArkWeb',
  /OpenHarmony/.test(touchSrc) && /ArkWeb/.test(touchSrc));

// ---- ② 拿 Token 与视频条数 ----
const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: 'test-admin-pwd' }),
})).json();
const token = login?.data?.token;
const mediaList = await (await fetch(`${API}/media/list?kind=video&page=1&size=50`, {
  headers: { Authorization: `Bearer ${token}` },
})).json();
const videoCount = Array.isArray(mediaList?.data) ? mediaList.data.length : 0;
console.log(`媒体库视频 ${videoCount} 条`);
if (!videoCount) {
  console.log('媒体库里没有视频，无法验收（先上传一段）');
  process.exit(3);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-noauto-'));
const edge = spawn(EDGE, [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  // ★ 故意放开自动播放策略：这样「没起播」是代码拦住的，而不是浏览器策略兜住的
  '--autoplay-policy=no-user-gesture-required',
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
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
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
const waitFor = async (expression, timeoutMs = 25000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await ev(expression)) return true;
    await sleep(200);
  }
  return false;
};
/**
 * 点一个元素。
 *
 * ★ 用页面内 `el.click()` 而不是 CDP 真实鼠标坐标：手机视口下左侧导航是抽屉/离屏的，
 * 量到的 rect 落在屏幕外，真实鼠标会点在别处（实测一直停在「概览」）。
 * 这些都是可点元素，`el.click()` 会正常冒泡到 React 的 onClick。
 */
const clickSelector = async (selector, nth = 0) => ev(`(() => {
  const el = document.querySelectorAll(${JSON.stringify(selector)})[${nth}];
  if (!el) return false;
  el.scrollIntoView({ block: 'center' });
  el.click();
  return true;
})()`);

/** 缩略图状态：拿到 poster 了吗、页面里还有没有 video */
const thumbStats = (scope = 'body') => ev(`(() => {
  const root = document.querySelector(${JSON.stringify(scope)}) || document.body;
  const thumbs = [...root.querySelectorAll('[data-video-thumb]')];
  return {
    thumbs: thumbs.length,
    posters: thumbs.filter((t) => t.getAttribute('data-video-thumb-state') === 'poster').length,
    failed: thumbs.filter((t) => t.getAttribute('data-video-thumb-state') === 'failed').length,
    posterImgs: thumbs.filter((t) => {
      const img = t.querySelector('img[data-video-poster]');
      return Boolean(img && img.complete && img.naturalWidth > 0);
    }).length,
    // ★ 取帧时会临时造离屏 <video>（挂在 [data-video-capture] 里），它不是「页面上的播放器」，
    //   数「页面里有没有能播的 video」时要把它们排除掉。
    videos: [...document.querySelectorAll('video')].filter((v) => !v.closest('[data-video-capture]')).length,
    captures: document.querySelectorAll('[data-video-capture]').length,
    fragSrc: [...document.querySelectorAll('video, source')]
      .map((el) => el.getAttribute('src') || '').filter((s) => s.includes('#t=')).length,
  };
})()`);

/** 等所有缩略都「取帧结束」（poster 或 failed），别让 loading 混进断言 */
const waitThumbsSettled = (scope, timeoutMs = 45000) => waitFor(
  `(() => {
    const root = document.querySelector(${JSON.stringify(scope)}) || document.body;
    const t = [...root.querySelectorAll('[data-video-thumb]')];
    return t.length > 0 && t.every((x) => x.getAttribute('data-video-thumb-state') !== 'loading');
  })()`,
  timeoutMs);

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });

  // ③ 鸿蒙 UA 走一遍（现场出问题的环境）
  await send('Network.setUserAgentOverride', { userAgent: HARMONY_UA, platform: 'Linux armv8l' });
  await send('Page.navigate', { url: `${WEB}/admin` });
  await sleep(1200);
  await ev(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)})`);
  await send('Page.navigate', { url: `${WEB}/admin` });
  await sleep(4000);

  console.log('\n① 鸿蒙 · 媒体库视频');
  await waitFor(`Boolean(document.querySelector('[data-tab="mediaLibrary"]'))`);
  await clickSelector('[data-tab="mediaLibrary"]');
  await waitFor(`Boolean(document.querySelector('[data-media-kind="video"]'))`);
  await clickSelector('[data-media-kind="video"]');
  const settled = await waitThumbsSettled('section');
  const media = await thumbStats('section');
  // 库里有两段本机解码不了的 HEVC 片（videoWidth 恒 0），它们只能显示 🎬 占位；
  // 所以判据是「有图的都真有像素 + 至少一半有图」，不要求 100%
  check('V1 媒体库缩略已拍到首帧（poster 图真有像素）',
    settled && media.posters > 0 && media.posterImgs === media.posters && media.posters >= Math.ceil(media.thumbs / 2),
    `${media.posters}/${media.thumbs} 张有图、${media.failed} 张占位`);
  check('V2 媒体库页面里没有任何可播 <video>（结构上无法自动播）',
    media.videos === 0, `${media.videos} 个（取帧宿主 ${media.captures} 个不计）`);
  check('V3 没有带 #t= 的视频地址', media.fragSrc === 0, `${media.fragSrc} 个`);
  writeFileSync(path.join(OUT, 'no-autoplay-harmony-media.png'),
    Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

  await sleep(3000);
  const media2 = await thumbStats('section');
  check('V2b 3s 后仍然 0 个 <video>（没有延迟挂回来）', media2.videos === 0, `${media2.videos} 个`);

  // ④ 点开预览：鸿蒙上不该自动播（这是页面里唯一的 video）
  await clickSelector('[data-video-thumb]');
  const dialogOpen = await waitFor(`Boolean(document.querySelector('[role="dialog"] video'))`, 15000);
  check('V4a 点缩略能打开预览弹窗（操作没被屏蔽）', dialogOpen);
  await sleep(1800);
  const mobilePreview = await ev(`(() => {
    const v = document.querySelector('[role="dialog"] video');
    return v ? { paused: v.paused, autoPlay: v.autoplay, t: Number(v.currentTime.toFixed(2)), controls: v.controls } : null;
  })()`);
  check('V4 鸿蒙/手机点开预览：不自动播', Boolean(mobilePreview) && mobilePreview.paused === true,
    JSON.stringify(mobilePreview));
  check('V4b 预览里保留原生控件（能手动播、能拉进度）',
    Boolean(mobilePreview) && mobilePreview.controls === true, String(mobilePreview?.controls));
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(600);

  console.log('\n② 鸿蒙 · 大屏控制视频卡');
  await clickSelector('[data-tab="screen"]');
  await waitFor(`Boolean(document.querySelector('[data-card="video"]'))`);
  await ev(`document.querySelector('[data-card="video"]').scrollIntoView({ block: 'center' })`);
  const inConsole = await waitFor(`document.querySelectorAll('[data-card="video"] [data-video-thumb]').length > 0`, 25000);
  if (!inConsole) {
    check('V2c 大屏控制视频卡里找到缩略', false, '视频卡为空或没有片子');
  } else {
    await waitThumbsSettled('[data-card="video"]');
    const con = await thumbStats('[data-card="video"]');
    check('V2c 大屏控制视频卡：缩略有 poster 且没有 <video>',
      con.thumbs > 0 && con.posters >= 1 && con.videos === 0,
      `${con.posters}/${con.thumbs} 张有图、${con.failed} 张占位，video ${con.videos} 个`);
    writeFileSync(path.join(OUT, 'no-autoplay-harmony-console.png'),
      Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  }

  console.log('\n③ 桌面 · 预览照旧自动播（别把功能改没了）');
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await send('Network.setUserAgentOverride', { userAgent: '' });
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${WEB}/admin` });
  await sleep(5000);
  await waitFor(`Boolean(document.querySelector('[data-tab="mediaLibrary"]'))`);
  await clickSelector('[data-tab="mediaLibrary"]');
  await waitFor(`Boolean(document.querySelector('[data-media-kind="video"]'))`);
  await clickSelector('[data-media-kind="video"]');
  await waitFor(`document.querySelectorAll('[data-video-thumb]').length > 0`, 30000);
  await clickSelector('[data-video-thumb]');
  await waitFor(`Boolean(document.querySelector('[role="dialog"] video'))`, 15000);
  await sleep(2500);
  const deskPreview = await ev(`(() => {
    const v = document.querySelector('[role="dialog"] video');
    return v ? { paused: v.paused, t: Number(v.currentTime.toFixed(2)), rs: v.readyState } : null;
  })()`);
  check('V5 桌面点开预览：视频自动播（未被误伤）',
    Boolean(deskPreview) && (deskPreview.paused === false || deskPreview.t > 0),
    JSON.stringify(deskPreview));
} finally {
  ws.close();
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
}
process.exit(fail === 0 ? 0 : 1);
