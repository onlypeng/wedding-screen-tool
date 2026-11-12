/**
 * 验收：大屏文字预留空间 + 现场快捷布局 + 音量并入走带行 + 仪式基线新口径。
 *
 * 用法：node web/scripts/verify-screen-text-space-and-cue-baseline.mjs
 * 前置：3000 前端 + 8899 后端（需最新构建）。
 *
 * 覆盖：
 *   ① 现场快捷卡：所有行的内容左边缘一致，「自动关闭」与上方公告输入框同一列
 *   ② 音乐 / 视频：音量条与「播放模式 / 循环」同一行、且在其右侧
 *   ③ 大屏：公告条预留两行（短↔中不跳动、长文本不被裁）；中奖名单同排卡片等高
 *   ④ 仪式基线：媒体取「点击那一刻」——开仪式（媒体=停止）后切环节，媒体回到点击前而不是停着
 *
 * 脚本自还原：测完把公告清掉、中奖关掉、仪式结束、音乐与照片墙恢复播放。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9271;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1;
    console.log(`PASS  ${name}`);
  } else {
    fail += 1;
    console.log(`FAIL  ${name}${detail ? ' :: ' + detail : ''}`);
  }
};

let token = '';
try {
  token = (await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: 'test-admin-pwd' }) })).json())?.data?.token ?? '';
} catch { /* 下面报错 */ }
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const A = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const post = (p, body) =>
  fetch(`${API}${p}`, { method: 'POST', headers: A, body: body ? JSON.stringify(body) : undefined })
    .then((r) => r.json()).catch(() => null);
const get = (p) => fetch(`${API}${p}`, { headers: A }).then((r) => r.json()).catch(() => null);

/** 现场权威状态里的关键三项（= 大屏渲染的东西） */
const screenState = async () => {
  const j = await fetch(`${API}/config/screen-state`).then((r) => r.json()).catch(() => null);
  const snap = j?.data?.snapshot ? JSON.parse(j.data.snapshot) : null;
  return {
    musicUrl: snap?.music?.url ?? '',
    musicPlaying: Boolean(snap?.music?.playing),
    photoHidden: Boolean(snap?.photo?.hidden),
    photoPaused: Boolean(snap?.photo?.paused),
  };
};

const profile = mkdtempSync(path.join(tmpdir(), 'edge-text2-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
let ws = null;

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* wait */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  ws = new WebSocket((await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
    .find((t) => t.type === 'page').webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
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
  const openTarget = async () => {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    const ev = async (expr) => {
      const r = await send('Runtime.evaluate',
        { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
      if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
      return r.result.value;
    };
    return { sessionId, ev };
  };

  // ============================================================
  // ① + ② 管理台：现场快捷布局 / 音量并入走带行
  // ============================================================
  console.log('----- ① 现场快捷卡：行的左边缘是否一致 -----');
  const admin = await openTarget();
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, admin.sessionId);
  await send('Page.navigate', { url: `${WEB}/admin` }, admin.sessionId);
  await sleep(1500);
  await admin.ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, admin.sessionId);
  await sleep(4000);
  // 等控制台真正挂上，**并且每次都重试点一次「大屏控制」**：
  // 第二次 navigate 之后侧栏可能还没挂上，只在开头点一次会「白点」（按钮还不存在），
  // 表现为后面所有选择器都取到 null —— 看着像功能坏了，其实只是没点到那个 Tab。
  let adminReady = false;
  for (let i = 0; i < 90; i += 1) {
    if (await admin.ev(`Boolean(document.querySelector('[data-card="quick"]'))`)) { adminReady = true; break; }
    await admin.ev(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('大屏控制'));
      if (b) { b.click(); return 1; } return 0; })()`);
    await sleep(500);
  }
  if (!adminReady) {
    const diag = await admin.ev(`(() => ({
      hasLogin: Boolean(document.querySelector('input[type=password]')),
      buttons: [...document.querySelectorAll('button')].map((b) => (b.textContent || '').trim()).filter(Boolean).slice(0, 12),
      cards: [...document.querySelectorAll('[data-card]')].map((e) => e.dataset.card),
    }))()`);
    console.log('  诊断：', JSON.stringify(diag));
  }
  check('管理台「大屏控制」已渲染（现场快捷卡可用）', adminReady);
  await sleep(1200);

  const LEFT = `(sel) => { const el = document.querySelector(sel); if (!el) return null;
    return +el.getBoundingClientRect().left.toFixed(1); }`;
  const quick = await admin.ev(`(() => {
    const L = ${LEFT};
    const rect = (sel) => { const el = document.querySelector(sel); if (!el) return null;
      const r = el.getBoundingClientRect(); return { l: +r.left.toFixed(1), t: +r.top.toFixed(1), r: +r.right.toFixed(1), w: +r.width.toFixed(1) }; };
    return {
      input: rect('[data-testid="announce-input"]'),
      autoclose: rect('[data-testid="announce-autoclose"]'),
      push: rect('[data-testid="announce-push"]'),
      position: rect('[data-testid="announce-position"]'),
      winner: rect('[data-testid="winner-activity"]'),
      bg: rect('[data-testid="bg-select"]'),
      toolsRefresh: rect('[data-testid="tools-refresh"]'),
      // 数值化：左边缘
      lefts: {
        input: L('[data-testid="announce-input"]'),
        autoclose: L('[data-testid="announce-autoclose"]'),
        position: L('[data-testid="announce-position"]'),
        winner: L('[data-testid="winner-activity"]'),
        bg: L('[data-testid="bg-select"]'),
      },
    };
  })()`);
  const lefts = quick?.lefts ?? {};
  const near = (a, b, tol = 1.5) => a !== null && b !== null && Math.abs(a - b) <= tol;
  check('「自动关闭」与上方公告输入框左边缘对齐',
    near(lefts.autoclose, lefts.input), JSON.stringify({ 自动关闭: lefts.autoclose, 输入框: lefts.input }));
  check('弹幕 / 公告 / 中奖 / 背景 各行的内容左边缘一致',
    [lefts.position, lefts.winner, lefts.bg].every((v) => near(v, lefts.input, 2)),
    JSON.stringify(lefts));
  // 这一行里「自动关闭」是第一个元素（贴着输入框左边缘），推送 / 关闭跟在它右边 ——
  // 所以判据是「同一行 + 在自动关闭右侧」，不是「与输入框左边缘齐平」
  check('「自动关闭 / 推送 / 关闭」在同一行，且推送在自动关闭右侧',
    near(quick?.push?.t, quick?.autoclose?.t, 6) && (quick?.push?.l ?? 0) > (quick?.autoclose?.r ?? 0) - 2,
    JSON.stringify({ 自动关闭: quick?.autoclose, 推送: quick?.push }));

  console.log('\n----- ② 音量条与循环 / 模式按钮同一行 -----');
  const vol = await admin.ev(`(() => {
    const g = (sel) => { const el = document.querySelector(sel); if (!el) return null;
      const r = el.getBoundingClientRect(); return { l: +r.left.toFixed(1), t: +r.top.toFixed(1), r: +r.right.toFixed(1) }; };
    return {
      musicMode: g('[data-testid="music-mode"]'),
      musicVol: g('[data-testid="music-volume"]'),
      musicMute: g('[data-testid="music-mute-btn"]'),
      videoLoop: g('[data-testid="video-loop"]'),
      videoVol: g('[data-testid="video-volume"]'),
      videoMute: g('[data-testid="video-mute-btn"]'),
    };
  })()`);
  const sameRow = (a, b) => a && b && Math.abs(a.t - b.t) <= 6;
  check('音乐：音量条与「播放模式」按钮同一行（top 相同）',
    sameRow(vol?.musicMode, vol?.musicVol), JSON.stringify({ mode: vol?.musicMode, vol: vol?.musicVol }));
  check('音乐：音量在模式按钮右侧，喇叭图标在滑杆左侧',
    vol?.musicVol?.l > vol?.musicMode?.r - 2 && vol?.musicMute?.r <= vol?.musicVol?.l + 2,
    JSON.stringify({ mode右: vol?.musicMode?.r, 喇叭右: vol?.musicMute?.r, 滑杆左: vol?.musicVol?.l }));
  check('视频：音量条与「循环」按钮同一行（top 相同）',
    sameRow(vol?.videoLoop, vol?.videoVol), JSON.stringify({ loop: vol?.videoLoop, vol: vol?.videoVol }));
  check('视频：音量在循环按钮右侧，喇叭图标在滑杆左侧',
    vol?.videoVol?.l > vol?.videoLoop?.r - 2 && vol?.videoMute?.r <= vol?.videoVol?.l + 2,
    JSON.stringify({ loop右: vol?.videoLoop?.r, 喇叭右: vol?.videoMute?.r, 滑杆左: vol?.videoVol?.l }));

  // ============================================================
  // ③ 大屏：文字预留空间
  // ============================================================
  console.log('\n----- ③ 大屏：公告条 / 中奖名单的文字预留 -----');
  const screen = await openTarget();
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, screen.sessionId);
  await send('Page.navigate', { url: `${WEB}/screen` }, screen.sessionId);
  for (let i = 0; i < 40; i += 1) {
    if (await screen.ev(`Boolean(document.querySelector('.screen-root'))`)) break;
    await sleep(400);
  }
  await sleep(2000);

  const announceH = async (text) => {
    await post(`/admin/api/screen/announce?text=${encodeURIComponent(text)}`);
    await sleep(1200);
    return screen.ev(`(() => {
      const bar = document.querySelector('.announce-bar');
      const txt = document.querySelector('.announce-text');
      if (!bar || !txt) return null;
      const r = bar.getBoundingClientRect();
      const cs = getComputedStyle(txt);
      const lh = parseFloat(cs.lineHeight);
      const tr = txt.getBoundingClientRect();
      return { h: +r.height.toFixed(1), w: +r.width.toFixed(1),
               minH: cs.minHeight,
               lines: Math.round(tr.height / lh),
               clipped: txt.scrollHeight > txt.clientHeight + 2,
               textH: +tr.height.toFixed(1) };
    })()`);
  };
  const aShort = await announceH('请入座');
  // 60 字左右：在 1080px 上限下必然折成 2 行（19 字那种只占 1 行，量不出增高）
  const aMid = await announceH('请各位亲友尽快入座，婚礼将在十分钟后正式开始，请将手机调至静音并照顾好身边的小朋友。');
  const aLong = await announceH('请各位亲友入座，婚礼即将开始。请将手机调至静音，谢谢配合。仪式将在十分钟后正式开始，请还未入座的宾客尽快就座。');
  /*
   * 2026-11-12 改口径：公告条不再「永远按两行占位」——
   * 单行时高度=一行（图标才不会掉到文字下方 16.5px），长文最多 3 行后省略号截断。
   */
  check('单行公告只有一行高（不再预留两行）',
    aShort?.lines === 1 && (aShort?.h ?? 999) <= 80, JSON.stringify({ 行数: aShort?.lines, 高: aShort?.h }));
  check('公告随文字变长而增高（1 行 → 2 行）',
    (aMid?.lines ?? 0) >= 2 && (aMid?.h ?? 0) > (aShort?.h ?? 0) + 10,
    JSON.stringify({ 短: aShort?.h, 中: aMid?.h, 中行数: aMid?.lines }));
  check('超长公告最多 3 行（超出省略号截断，不会无限长高）',
    (aLong?.lines ?? 9) <= 3 && (aLong?.h ?? 0) <= 200,
    JSON.stringify({ 长: aLong?.h, 行数: aLong?.lines, clipped: aLong?.clipped }));
  await post('/admin/api/screen/announce?text=');
  await sleep(600);

  const winners = async (items) => {
    await post('/admin/api/screen/show-winners', items);
    await sleep(1200);
    return screen.ev(`(() => {
      const cards = [...document.querySelectorAll('.winner-card')].map((el) => {
        const r = el.getBoundingClientRect();
        return { t: Math.round(r.top), h: +r.height.toFixed(1), w: +r.width.toFixed(1) };
      });
      return { cards, panel: (() => { const p = document.querySelector('.winner-panel');
        return p ? { h: +p.getBoundingClientRect().height.toFixed(1), scroll: p.scrollHeight > p.clientHeight + 2 } : null; })() };
    })()`);
  };
  const wShort = await winners([
    { userName: '张三', prizeName: '一等奖' },
    { userName: '李四', prizeName: '一等奖' },
    { userName: '王五', prizeName: '一等奖' },
  ]);
  const hs = (w) => (w?.cards ?? []).map((c) => c.h);
  check('中奖：名字都短时三张卡片等高',
    new Set(hs(wShort).map((h) => Math.round(h))).size === 1, JSON.stringify(hs(wShort)));
  const wMix = await winners([
    { userName: '张三', prizeName: '一等奖' },
    { userName: '欧阳娜娜·斯图亚特·冯·霍恩海姆', prizeName: '特等大奖' },
    { userName: '李四', prizeName: '三等奖' },
  ]);
  // 同一排（top 相同）必须等高；不同排之间允许不同
  const rows = new Map();
  for (const c of wMix?.cards ?? []) {
    const key = c.t;
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key).push(Math.round(c.h));
  }
  const rowOk = [...rows.values()].every((list) => new Set(list).size === 1);
  check('中奖：混入长名字后**同一排**卡片仍然等高（同排不再一高一矮）',
    rowOk, JSON.stringify([...rows.entries()]));
  await post('/admin/api/screen/show-winners', []);
  await sleep(600);

  // ============================================================
  // ④ 仪式基线：媒体取「点击那一刻」
  // ============================================================
  console.log('\n----- ④ 仪式基线：切环节后媒体回到「点开始仪式那一刻」 -----');
  // 先把现场弄成「音乐在放 + 照片可见」这个可判定的起点
  await post('/admin/api/screen/music-ctrl?action=resume');
  await post('/admin/api/screen/photo-ctrl?action=show');
  await post('/admin/api/screen/photo-ctrl?action=resume');
  await post('/admin/api/screen/video?url=');
  await sleep(1200);
  const before = await screenState();
  console.log(`  起点：音乐 ${before.musicUrl} playing=${before.musicPlaying} · 照片 hidden=${before.photoHidden}`);
  check('前置：起点是「音乐在放 + 照片可见」',
    before.musicPlaying === true && before.photoHidden === false,
    JSON.stringify(before));

  const cueData = (await get('/admin/api/cue/list'))?.data;
  const originalList = cueData?.cue?.list ?? [];
  /**
   * 临时环节：**不带任何媒体设置**。
   *
   * 为什么不用用户现有的环节：它们自己配了音乐/视频/图片（例如「图片=停止」），
   * 切入后媒体本来就该是停的 —— 拿它验基线会把「环节自己的配置」误判成基线问题。
   * 测完把环节清单原样写回。
   */
  const emptySide = () => ({ mode: '', targets: [], loop: true, persist: true, durationSec: 30 });
  const emptyChannels = () => ({
    music: { start: emptySide(), end: emptySide() },
    video: { start: emptySide(), end: emptySide() },
    image: { start: emptySide(), end: emptySide() },
    background: { start: emptySide(), end: emptySide() },
    announce: { start: emptySide(), end: emptySide() },
  });
  const tempId = 'verify-baseline';
  try {
    await post('/admin/api/cue/save', {
      cue: { list: [...originalList, { id: tempId, name: '基线校验', keepBullet: true, channels: emptyChannels() }] },
    });
    await sleep(800);

    await post('/admin/api/cue/start?id=ceremony');
    await sleep(1200);
    const afterCeremony = await screenState();
    console.log(`  开启仪式后（仪式开始档=停止）：音乐 playing=${afterCeremony.musicPlaying} · 照片 hidden=${afterCeremony.photoHidden}`);

    await post(`/admin/api/cue/start?id=${tempId}`);
    await sleep(1200);
    const inCue = await screenState();
    console.log(`  切入「基线校验」环节后：音乐 playing=${inCue.musicPlaying} · 照片 hidden=${inCue.photoHidden}`);
    check('切环节后媒体回到「点击那一刻」：音乐重新在放',
      inCue.musicPlaying === true, JSON.stringify(inCue));
    check('切环节后媒体回到「点击那一刻」：照片墙重新可见',
      inCue.photoHidden === false, JSON.stringify(inCue));

    await post('/admin/api/cue/stop');
    await sleep(1200);
    const afterCueStop = await screenState();
    check('结束环节同样回到起点（音乐在放 + 照片可见）',
      afterCueStop.musicPlaying === true && afterCueStop.photoHidden === false,
      JSON.stringify(afterCueStop));

    await post('/admin/api/cue/stop');
    await sleep(1200);
    const afterCeremonyStop = await screenState();
    check('退出仪式回到进入仪式前（音乐在放 + 照片可见）',
      afterCeremonyStop.musicPlaying === true && afterCeremonyStop.photoHidden === false,
      JSON.stringify(afterCeremonyStop));
  } finally {
    // 把环节清单原样写回（临时环节不留痕）
    await post('/admin/api/cue/save', { cue: { list: originalList } });
    await sleep(500);
  }

  // ---------- 还原现场 ----------
  console.log('\n----- 还原现场 -----');
  await post('/admin/api/screen/announce?text=');
  await post('/admin/api/screen/show-winners', []);
  await post('/admin/api/cue/stop');
  await post('/admin/api/screen/music-ctrl?action=resume');
  await post('/admin/api/screen/photo-ctrl?action=show');
  await post('/admin/api/screen/photo-ctrl?action=resume');
  const finalState = await screenState();
  console.log(`  最终：音乐 ${finalState.musicUrl} playing=${finalState.musicPlaying} · 照片 hidden=${finalState.photoHidden}`);
} finally {
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  try { ws?.close(); } catch { /* 忽略 */ }
  killTree(edge.pid);
  await sleep(500);
  process.exit(fail === 0 ? 0 : 1);
}
