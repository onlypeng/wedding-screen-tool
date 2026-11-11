/**
 * 端到端验收：大屏的「媒体播完」完全由服务端说了算，且**过期上报不会带偏权威状态**。
 *
 * 两幕，各自盯一个真实故障：
 *
 *   **第一幕（需要现场没有任何大屏在线）** —— 只开控制台预览窗、没开现场大屏时，
 *   预览窗上行按设计被丢弃，于是没有任何上报者。若「播完」依赖上报，歌会卡在最后一秒、
 *   控制台进度条一路涨过时长。做法：传一首 3 秒音频 → 推成背景音乐 → 等 7 秒看播放头是否自己回到开头。
 *   （若有现场大屏在线，本幕自动跳过——那时无法证明「无人上报」，结论不成立。）
 *
 *   **第二幕（连一块真实大屏）** —— 两件事：
 *     ① **过期上报不能带偏**：屏是异步跟上服务端的。刚推新曲子时，某块屏可能还在放上一份，
 *        它上报的 duration/current 说的都是上一份。修之前实测：刚推 3 秒的曲子，
 *        快照里 duration 立刻变成上一首的 232.05 秒、播放头跳到片尾，然后来回拉锯。
 *     ② **同一首重播后客户端要重新对齐**：歌单常只有一首，播完是「url 不变的从头重播」。
 *        前端若只按 url 变化对齐播放头，就发现不了：audio 会永远停在 ended，
 *        既不出声还持续上报旧播放头。做法：推一首 3 秒的曲子，看这 12 秒里它是否反复重播。
 *
 * 用法：node web/scripts/verify-screen-timeline.mjs   （需 8899 后端 + 3000 前端在跑）
 * 退出码：0 全通过；2 有断言失败
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9225;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
let skips = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '   ' + detail : ''}`);
  if (!ok) failures += 1;
}
function skip(name, why = '') {
  console.log(`SKIP  ${name}${why ? '   ' + why : ''}`);
  skips += 1;
}

let token = '';
async function call(p, init = {}) {
  const headers = { ...(init.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { code: res.status, msg: text.slice(0, 120) };
  }
}
/** 控制类端点都是 POST：写成 GET 会 405，而且**静默什么也没发生**（本脚本第一版就栽在这） */
const post = (p, init = {}) => call(p, { ...init, method: 'POST' });

/** 读权威快照（HTTP 出口以字符串下发，需再解析一层） */
async function snapshot() {
  const res = await call('/config/screen-state');
  const raw = res?.data?.snapshot;
  if (!raw) return null;
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
}
const musicOf = async () => (await snapshot())?.music ?? null;

/** 造一个最小可用的 WAV（44 字节头 + 静音数据） */
function wavBytes(seconds) {
  const sampleRate = 8000;
  const dataLen = sampleRate * seconds * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataLen, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataLen, 40);
  return buf;
}

async function uploadShortTrack() {
  const form = new FormData();
  form.append('file', new File([wavBytes(3)], 'verify-timeline.wav', { type: 'audio/wav' }));
  form.append('durationMs', '3000');
  const res = await post('/media/upload', { body: form });
  return res?.data?.id ?? null;
}

const login = await call('/manage/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) });
token = login?.data?.token || '';
if (!token) {
  console.log(`SKIP  拿不到管理员 Token（${JSON.stringify(login).slice(0, 160)}）`);
  process.exit(2);
}
const status0 = await call('/admin/api/screen/status');
const onlineAtStart = status0?.data?.online ?? -1;

// ======================================================================
//  第一幕：没有任何大屏在线时，歌单也要能自己走完
// ======================================================================
console.log('===== 第一幕：不开任何大屏，验服务端自推进 =====');
if (onlineAtStart !== 0) {
  skip('第一幕整体跳过', `当前有 ${onlineAtStart} 块屏在线，无法证明「无人上报」；关掉大屏/预览面板后重跑`);
} else {
  const mediaId = await uploadShortTrack();
  check('3 秒测试音频上传成功（时长随上传入库）', Number.isInteger(mediaId), `id=${mediaId}`);
  if (Number.isInteger(mediaId)) {
    const url = `/media/raw/${mediaId}.wav`;
    await post(`/admin/api/screen/music?url=${encodeURIComponent(url)}&name=${encodeURIComponent('验收·3秒')}`);
    await sleep(700);
    const pushed = await musicOf();
    check('推送后快照里就是这首', pushed?.url === url, `url=${pushed?.url}`);
    check('服务端自己知道时长（无需大屏上报）', Math.round(pushed?.duration ?? 0) === 3,
      `duration=${pushed?.duration}`);
    const positionedAt0 = pushed?.positionedAt ?? 0;

    console.log('--- 等 7 秒（3 秒的曲子早该放完），期间没有任何屏上报 ---');
    await sleep(7000);
    const after = await musicOf();
    const pos = after?.position ?? -1;
    check('播放头已回到开头（服务端自己判定播完并重播）', pos >= 0 && pos < 3,
      `position=${Number(pos).toFixed(2)}`);
    check('定位时刻前移（确实重新起播过）', (after?.positionedAt ?? 0) > positionedAt0);
    check('仍在播放态（不是停在末尾）', after?.playing === true);

    await post('/admin/api/screen/music?url=');
    await post(`/media/delete?id=${mediaId}`);
    const list = await call('/media/list');
    const clean = !(list?.data || []).some((m) => m.id === mediaId);
    console.log(`[收尾] 已停止推送、删除测试音频 ${mediaId}：${clean ? '干净' : '仍有残留'}`);
  }
}

// ======================================================================
//  第二幕：连一块真实大屏
// ======================================================================
console.log('\n===== 第二幕：连一块真实大屏，验过期上报与同曲重播 =====');

const profile = mkdtempSync(path.join(tmpdir(), 'edge-timeline-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });

/** 收尾用的「优雅关闭页面」回调：直接 kill 浏览器会让服务端留下幽灵会话（没有关闭帧） */
let closePage = null;
let mediaId = null;
try {
  for (let i = 0; ; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break;
    } catch { /* 继续等 */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }

  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
    .find((t) => t.type === 'page').webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
  let msgId = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    }
  });
  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', rej);
  });
  const send = (method, params = {}, sessionId) => {
    const id = ++msgId;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      const payload = { id, method, params };
      if (sessionId) payload.sessionId = sessionId;
      ws.send(JSON.stringify(payload));
    });
  };

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
  closePage = async () => {
    try {
      // 先离开页面 → 浏览器发出 WebSocket 关闭帧 → 服务端正常清理会话。
      // 直接 kill 浏览器则没有关闭帧，服务端会一直显示「1 台大屏在线」。
      await send('Page.navigate', { url: 'about:blank' }, sessionId);
      await sleep(700);
    } catch { /* 忽略 */ }
    ws.close();
  };

  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval 失败');
    return r.result.value;
  };
  const READ_AUDIO = `(() => { const a = document.querySelector('audio');
    return a ? { src: a.getAttribute('src') || '', current: a.currentTime, paused: a.paused, ended: a.ended } : null; })()`;

  // 等页面真的渲染出来并开始播（Next dev 首次编译较慢）
  let rendered = 0;
  for (let i = 0; i < 60; i += 1) {
    rendered = await evaluate(`document.querySelectorAll('.carousel-slide').length`);
    if (rendered > 0) break;
    await sleep(1000);
  }
  check('大屏页已渲染', rendered > 0, `slides=${rendered}`);

  let online = 0;
  for (let i = 0; i < 30; i += 1) {
    online = (await call('/admin/api/screen/status'))?.data?.online ?? 0;
    if (online >= 1) break;
    await sleep(1000);
  }
  check('现场大屏已连上', online >= 1, `online=${online}`);

  // ---------- ① 过期上报不能带偏：推一首 3 秒的曲子 ----------
  mediaId = await uploadShortTrack();
  check('3 秒测试音频上传成功', Number.isInteger(mediaId), `id=${mediaId}`);
  const url = `/media/raw/${mediaId}.wav`;
  await post(`/admin/api/screen/music?url=${encodeURIComponent(url)}&name=${encodeURIComponent('验收·3秒')}`);
  await sleep(1500);

  const m1 = await musicOf();
  check('推送后快照的 url 就是这首', m1?.url === url, `url=${m1?.url}`);
  check('时长为这首自己的 3 秒（没有被其他屏的过期上报改写成上一首的长度）',
    Math.abs((m1?.duration ?? 0) - 3) < 1.2, `duration=${m1?.duration}`);
  check('播放头没被过期上报拽到片尾', (m1?.position ?? 999) < 3.5,
    `position=${Number(m1?.position).toFixed(2)}`);

  // ---------- ② 同曲重播：3 秒一首，12 秒内应反复从头播 ----------
  console.log('--- 观察 12 秒：这首只有 3 秒，url 不变，服务端会反复从头重播 ---');
  // 注意：快照里的 position 是「定位点」而非「当前秒数」（当前值由客户端按
  // position + 流逝时间推算），所以正在播时它恒为 0，看它证明不了任何事。
  // 真正能证明「重播了」的是**定位时刻被重置**：每次从头重播都会把 positionedAt 拨到当下。
  const anchors = new Set();
  const clientStates = [];
  for (let i = 0; i < 8; i += 1) {
    const m = await musicOf();
    if (m?.positionedAt) anchors.add(m.positionedAt);
    clientStates.push(await evaluate(READ_AUDIO));
    await sleep(1500);
  }

  const clientRestarts = clientStates.filter((s) => s && s.current < 2.5).length;
  const clientPlaying = clientStates.filter((s) => s && s.paused === false).length;
  const clientEndedStuck = clientStates.filter((s) => s && s.ended === true && s.paused === true).length;
  const clientSwitched = clientStates.filter((s) => s && s.src.includes(String(mediaId))).length;

  check('服务端确实在反复重播（定位时刻被重置多次）', anchors.size >= 3,
    `观察到 ${anchors.size} 次重置（3 秒的曲子 / 12 秒观察）`);
  check('大屏 <audio> 切到了这首新曲子', clientSwitched >= 1, `${clientSwitched}/8 次采样命中`);
  check('大屏也跟着反复重播（同曲重播后重新对齐）', clientRestarts >= 2,
    `audio 回到开头 ${clientRestarts}/8 次`);
  check('大屏一直在播（不是在 ended 的哑巴状态里停着）',
    clientPlaying >= 4 && clientEndedStuck <= 1,
    `在播 ${clientPlaying}/8 次，停在 ended ${clientEndedStuck}/8 次`);
} catch (err) {
  check(`第二幕执行异常：${err instanceof Error ? err.message : err}`, false);
} finally {
  // 优雅关闭页面：直接 kill 浏览器会让服务端留下「幽灵会话」（没有关闭帧），
  // 之后控制台会一直显示「1 台大屏在线」，反而干扰排查
  if (closePage) await closePage();
  await post('/admin/api/screen/music?url=');
  if (Number.isInteger(mediaId)) await post(`/media/delete?id=${mediaId}`);
  console.log(`[收尾] 已停止推送、删除测试音频 ${mediaId}`);

  edge.kill();
  await sleep(800);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* 忽略 */ }
}

console.log(`\n===== 结果：${failures === 0 ? '全部通过' : failures + ' 项失败'}${skips ? `（${skips} 项跳过）` : ''} =====`);
process.exit(failures === 0 ? 0 : 2);
