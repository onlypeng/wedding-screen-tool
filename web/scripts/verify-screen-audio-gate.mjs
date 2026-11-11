/**
 * 验证大屏声音的两层静音：
 *   ① **总开关**（`screen.masterMute`，预览卡「大屏声音」）= 全场静音，音乐 + 视频都哑；
 *   ② **音乐静音**（`screen.musicMute`，音乐控制台喇叭）= **只掐背景音乐**，视频照常出声。
 *
 * 背景：这两个开关历史上被混为一谈过（一度以为「放两个会让人困惑」而把音乐那个删了）。
 * 现场其实是两个场景：
 *   - 总开关 —— 致辞 / 突发状况，一键让**全场**没声音；
 *   - 音乐静音 —— 要放一段带声的视频、不想背景音乐叠在上面（视频声照常）。
 * 所以**两个都要有**，且互不串味（音乐静音绝不能把视频也掐了）。
 *
 * 判据（在真实 /screen 页面上量，不看实现细节）：
 *   ① **音乐**：总开关关 → `<audio>.muted === true`；开 → false；
 *   ② **视频**：总开关关 → `<video>.muted === true`；开 → false（**视频也必须没声**）；
 *   ③ **不打断播放**：整个开关来回切的过程中，`<audio>.currentTime` **不回退**
 *      （允许前进；判据是「不能跳回 0 附近」）；
 *   ④ **音频元素仍然挂载**：静音不等于把源拆掉（拆了再开就要重头播，进度就丢了）；
 *   ⑤ **两个入口都在**：预览卡 `#screenMasterMuteToggle` + 音乐控制台
 *      `[data-testid="music-mute-btn"]`（**都必须在**，它们是两个东西）；
 *   ⑥ **音乐静音不串味**：只开 `musicMute` 时 `<audio>.muted === true` 而
 *      `<video>.muted === false`（视频不受影响）—— 这是「两个开关不是一回事」的铁证。
 *
 * 用法：node web/scripts/verify-screen-audio-gate.mjs   （需 8899 后端 + 3000 前端）
 *
 * ⚠️ 页面内注入的脚本一律用普通字符串拼接/单引号，**注释里绝不写反引号**
 *    （模板字符串会被提前闭合，报 SyntaxError;本项目已踩过三次）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9271;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = [];

/** 所有判据都走它：拉一次 /screen 页面内的声音状态 */
const PROBE = `(() => {
  const audio = document.querySelector('audio');
  const video = document.querySelector('video');
  return {
    hasAudio: Boolean(audio),
    hasVideo: Boolean(video),
    audioMuted: audio ? audio.muted : null,
    videoMuted: video ? video.muted : null,
    audioCurrent: audio ? audio.currentTime : null,
    audioPaused: audio ? audio.paused : null,
    audioHasSrc: audio ? Boolean(audio.getAttribute('src')) : null,
    videoHasSrc: video ? Boolean(video.getAttribute('src')) : null,
  };
})()`;

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token');
  process.exit(2);
}
const auth = { Authorization: `Bearer ${token}` };
const setCfg = (patch) =>
  fetch(`${API}/admin/api/setting/public`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ screen: patch }),
  });
const pub0 = await (await fetch(`${API}/config/public`)).json().catch(() => null);
const screen0 = pub0?.data?.screen ?? {};

/** 当前有哪些歌（歌单或单曲）—— 没歌就测不出「音乐静音」 */
const audioCount = await (await fetch(`${API}/admin/api/media/list?kind=audio`, { headers: auth }))
  .json().then((r) => (Array.isArray(r?.data) ? r.data.length : 0)).catch(() => 0);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-audiogate-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

/** 看门狗：机器过载时 DevTools 可能连得上却永不回包，脚本会无限挂住 */
const WATCHDOG_MS = Number(process.env.WATCHDOG_MS || 180000);
const watchdog = setTimeout(() => {
  console.error(`[watchdog] ${WATCHDOG_MS}ms 内没跑完 —— 强制结束（不留孤儿浏览器）`);
  killTree(edge.pid);
  process.exit(3);
}, WATCHDOG_MS);

try {
  for (let i = 0; ; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(2500) })).ok) break;
    } catch { /* wait */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
    .find((t) => t.type === 'page').webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const send = (method, params = {}, sid) => {
    const mid = ++id;
    return new Promise((resolve, reject) => {
      pending.set(mid, { resolve, reject });
      const p = { id: mid, method, params };
      if (sid) p.sessionId = sid;
      ws.send(JSON.stringify(p));
    });
  };
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);

  // 先开总开关（= 出声），并把音乐推起来 —— 否则「静音不打断播放」无从判定
  await setCfg({ masterMute: false, intervalSeconds: 60, mask: 'blur', template: 'frame', fit: 'contain' });
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
  for (let i = 0; i < 40; i += 1) {
    await sleep(400);
    if (await ev(`Boolean(document.querySelector('audio') || document.querySelector('video'))`)) break;
  }
  // 起播音乐（走带 resume）：没有曲目时后端会返回失败，但音频元素仍在
  await fetch(`${API}/admin/api/screen/music-ctrl?action=resume`, { method: 'POST', headers: auth }).catch(() => undefined);
  await sleep(2500);

  const base = await ev(PROBE);
  if (!base || base.__err) throw new Error(`探针失败：${JSON.stringify(base)}`);
  console.log(`挂载情况：audio=${base.hasAudio}（有源=${base.audioHasSrc}）· video=${base.hasVideo}（有源=${base.videoHasSrc}）· 曲库 ${audioCount} 首`);

  // ---------------------------------------------------------------- ① 音乐静音
  if (!base.hasAudio) {
    console.log('\n============ ① 音乐：总开关关 → audio 静音 ============');
    console.log('  SKIP  页面上没有 <audio>（音乐组件未挂载）');
  } else {
    console.log('\n============ ① 音乐：总开关关 → audio 静音 ============');
    const before = await ev(PROBE);
    await setCfg({ masterMute: true });
    await sleep(1600);
    const after = await ev(PROBE);
    const pass = after.audioMuted === true;
    console.log(`  masterMute=false 时 muted=${before.audioMuted} → true 后 muted=${after.audioMuted}${pass ? ' ✓' : ' ✗'}`);
    report.push(['音乐：总开关关 → 静音', pass]);

    // ④ 音频元素仍然挂载、源没被拆掉
    console.log('\n============ ④ 静音不卸载音源 ============');
    const keepEl = after.hasAudio === true;
    const keepSrc = before.audioHasSrc === false ? true : after.audioHasSrc === before.audioHasSrc;
    const pass4 = keepEl && keepSrc;
    console.log(`  元素仍在=${keepEl} · 源未变（${before.audioHasSrc} → ${after.audioHasSrc}）${pass4 ? ' ✓' : ' ✗'}`);
    report.push(['静音不卸载音源', pass4]);

    // 再看关掉总开关的瞬间有没有把播放头重置
    const curAtMute = after.audioCurrent;
    await sleep(1500);
    const stillMuted = await ev(PROBE);
    console.log(`  静音保持 1.5s 后仍静音=${stillMuted.audioMuted}（期望 true）`);
    report.push(['总开关关闭状态稳定', stillMuted.audioMuted === true]);

    // ---------------------------------------------------------------- ③ 不打断播放
    console.log('\n============ ③ 不打断播放（currentTime 不回退）============');
    await setCfg({ masterMute: false });
    await sleep(2000);
    const unmuted = await ev(PROBE);
    const advanced = typeof curAtMute === 'number' && typeof unmuted.audioCurrent === 'number'
      ? unmuted.audioCurrent >= curAtMute - 0.5
      : null;
    const backToHead = typeof unmuted.audioCurrent === 'number' && unmuted.audioCurrent < 0.5 && (curAtMute || 0) > 1.5;
    const pass3 = unmuted.audioMuted === false && (advanced === true || advanced === null) && !backToHead;
    console.log(`  恢复出声：muted=${unmuted.audioMuted}（期望 false）· 播放头 ${fmt(curAtMute)} → ${fmt(unmuted.audioCurrent)}${pass3 ? ' ✓' : ' ✗'}`);
    if (backToHead) console.log('     播放头被重置到开头 —— 说明静音重建了媒体（应只改 muted）');
    report.push(['不打断播放（进度不回退）', pass3]);
  }

  // ---------------------------------------------------------------- ② 视频静音
  console.log('\n============ ② 视频：总开关关 → video 静音 ============');
  if (!base.hasVideo) {
    console.log('  SKIP  页面上没有 <video>（视频组件未挂载）');
  } else {
    await setCfg({ masterMute: false });
    await sleep(1500);
    const vBefore = await ev(PROBE);
    await setCfg({ masterMute: true });
    await sleep(1600);
    const vAfter = await ev(PROBE);
    const pass = vBefore.videoMuted === false ? vAfter.videoMuted === true : vAfter.videoMuted === true;
    console.log(`  masterMute=false 时 video muted=${vBefore.videoMuted} → true 后 muted=${vAfter.videoMuted}${pass ? ' ✓' : ' ✗'}`);
    if (vBefore.videoMuted !== false) {
      console.log('     （开总开关时 video 本就静音，可能未在播 —— 只判「关时必须静音」）');
    }
    report.push(['视频：总开关关 → 静音', pass]);
    await setCfg({ masterMute: false });
    await sleep(800);
  }

  // ---------------------------------------------------------------- ⑤ 两个入口都在
  console.log('\n============ ⑤ 两个入口都在（预览卡总开关 + 音乐控制台喇叭）============');
  // 管理台要先注入登录态，再进「大屏控制」Tab
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  for (let i = 0; i < 60; i += 1) {
    await sleep(500);
    const ok = await ev(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('大屏控制'));
      if (b) { b.click(); return 1; }
      return 0;
    })()`);
    if (ok && (await ev(`Boolean(document.querySelector('[data-testid="screen-master-mute"]'))`))) break;
  }
  const admin = await ev(`(() => {
    const q = (s) => document.querySelectorAll(s).length;
    const muteBtn = document.querySelector('[data-testid="music-mute-btn"]');
    return {
      muteBtn: q('[data-testid="music-mute-btn"]'),
      muteLabel: muteBtn ? (muteBtn.getAttribute('aria-label') || '') : '',
      muteTitle: muteBtn ? (muteBtn.getAttribute('title') || '') : '',
      master: q('[data-testid="screen-master-mute"]'),
      volume: q('[data-testid="music-volume"]'),
      label: (document.body.textContent || '').includes('大屏声音'),
    };
  })()`);
  const pass5 = admin.muteBtn >= 1 && admin.master >= 1;
  console.log(`  预览卡总开关存在=${admin.master >= 1} · 标签「大屏声音」出现=${admin.label}`);
  console.log(`  音乐控制台喇叭存在=${admin.muteBtn >= 1} · aria-label="${admin.muteLabel}"`);
  console.log(`  喇叭 title 提到「只静音背景音乐」=${/只静音背景音乐/.test(admin.muteTitle)} · 音量滑杆仍在=${admin.volume > 0}${pass5 ? ' ✓' : ' ✗'}`);
  report.push(['预览卡总开关存在', admin.master >= 1]);
  report.push(['音乐控制台有独立的静音喇叭', admin.muteBtn >= 1]);
  report.push(['喇叭语义与总开关区分（title 写明只管背景音乐）', /只静音背景音乐/.test(admin.muteTitle)]);

  // ---------------------------------------------------------------- ⑥ 音乐静音不串味
  console.log('\n============ ⑥ 只开「音乐静音」→ 音乐哑、视频不哑 ============');
  // 回到大屏页，先把总开关复位，再只开 musicMute
  await setCfg({ masterMute: false, musicMute: false, musicEnabled: true, intervalSeconds: 3600 });
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
  await sleep(3000);
  // 确保有音源：推一首音乐
  await fetch(`${API}/admin/api/screen/music-ctrl?action=play`, { method: 'POST', headers: auth }).catch(() => undefined);
  await sleep(1500);
  const beforeMute = await ev(`(() => {
    const a = document.querySelector('audio');
    const v = document.querySelector('video');
    return { hasA: Boolean(a), hasV: Boolean(v), aMuted: a ? a.muted : null, vMuted: v ? v.muted : null };
  })()`);
  await setCfg({ musicMute: true });
  await sleep(1800);
  const afterMusicMute = await ev(`(() => {
    const a = document.querySelector('audio');
    const v = document.querySelector('video');
    return { aMuted: a ? a.muted : null, vMuted: v ? v.muted : null };
  })()`);
  const musicMutedOk = afterMusicMute.aMuted === true;
  // 视频若没挂载就没法判「不串味」——记 SKIP（不算失败）
  const videoNotMutedOk = afterMusicMute.vMuted === null ? null : afterMusicMute.vMuted === false;
  console.log(`  基线: audio 存在=${beforeMute.hasA} muted=${beforeMute.aMuted} · video 存在=${beforeMute.hasV} muted=${beforeMute.vMuted}`);
  console.log(`  只开音乐静音后: audio.muted=${afterMusicMute.aMuted}（期望 true）· video.muted=${afterMusicMute.vMuted}（期望 false 或 null）`);
  report.push(['只开音乐静音 → 音乐被静音', musicMutedOk]);
  if (videoNotMutedOk === null) {
    console.log('  ⚠️ 页面上没有 video 元素（无视频源）→ 「不串味」本项 SKIP');
  } else {
    report.push(['只开音乐静音 → 视频不受影响（不串味）', videoNotMutedOk]);
  }

  // ---------------------------------------------------------------- 还原
  await setCfg({
    masterMute: Boolean(screen0.masterMute),
    musicMute: Boolean(screen0.musicMute),
    intervalSeconds: screen0.intervalSeconds || 5,
    template: screen0.template || 'full',
    mask: screen0.mask || 'blur',
    fit: screen0.fit || 'auto',
  });

  console.log('\n============================================================');
  const failed = report.filter(([, ok]) => !ok);
  console.log(`汇总：${report.length - failed.length} / ${report.length} 项通过` +
    (failed.length ? ` · 未通过：${failed.map(([n]) => n).join('、')}` : ''));
} finally {
  clearTimeout(watchdog);
  killTree(edge.pid);
}

function fmt(n) {
  return typeof n === 'number' ? `${n.toFixed(2)}s` : String(n);
}
