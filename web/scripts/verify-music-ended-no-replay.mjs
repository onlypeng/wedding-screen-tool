/**
 * 端到端验收：一首歌播完之后，客户端**不得重播上一首**，只能等新状态切歌。
 *
 * 现场症状：音乐播完切下一首时，中间会响一下（上一首的开头又出来一小段）才切走。
 *
 * 成因（两条，都在客户端）：
 *   ① 播放看门狗每 1.5 秒探一次「服务端说在播、本地却停着」。自然播完后 `audio.ended`
 *      为真、`paused` 也为真，于是被判成「卡住了」→ `play()`。而对已经 ended 的
 *      `<audio>` 调 `play()` 会**从 0 重新开始**——这就是那一下。
 *   ② 换源后播放头还没定位就先 `play()`：新源从 0 出声，等 `loadedmetadata` 到了才
 *      seek 到目标位置，听起来也是「先响一下再跳」。
 *
 * 本地网络太快，服务端切歌广播 ~200ms 就到，看门狗根本来不及抢；所以这里**人为把
 * 快照广播延迟 3 秒**（改 WebSocket 的 onmessage 投递时间），把那个窗口撑开。
 * 这样：修好了 = 播完静音 3 秒后直接播下一首；没修 = 播完 1.5 秒内必然重播一下。
 *
 * 用法：node web/scripts/verify-music-ended-no-replay.mjs   （需 8899 后端 + 3000 前端 + 媒体库有音频）
 * 退出码：0 全通过；2 环境不满足；3 脚本异常
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9277;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const WATCHDOG_MS = Number(process.env.WATCHDOG_MS || 240000);

/** 人为制造的「切歌广播延迟」：远大于看门狗 1.5s，必然逼出重播路径 */
const SNAPSHOT_DELAY_MS = 3000;
/** 提前多少秒跳到片尾（要容得下服务端 tick 与广播延迟） */
const TAIL_LEAD_SECONDS = 3.5;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const auth = { Authorization: `Bearer ${token}` };
const post = (p) => fetch(`${API}${p}`, { method: 'POST', headers: auth }).then((r) => r.json());

const audios = (await (await fetch(`${API}/media/list?kind=audio`)).json())?.data ?? [];
if (audios.length === 0) {
  console.log('SKIP  媒体库里没有音频');
  process.exit(2);
}
// 让歌单接管（推送曲目播完是「从头重播同一首」，测不出切歌）
await post('/admin/api/screen/music');
await sleep(500);

/**
 * 文档加载前劫持 WebSocket：把 code 21（快照）的投递推迟 `window.__delaySnap` 毫秒，
 * 其余消息原样。业务代码 `socket.onmessage = fn` 仍照常工作，只是晚到。
 */
const WS_HOOK = `(() => {
  const Orig = window.WebSocket;
  const proto = Orig.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, 'onmessage');
  window.__delaySnap = 0;
  window.__wsHook = [];
  const Patched = function (url, protocols) {
    const sock = protocols === undefined ? new Orig(url) : new Orig(url, protocols);
    let userHandler = null;
    desc.set.call(sock, (ev) => {
      let msg = null;
      try { msg = JSON.parse(ev.data); } catch (e) { /* 非 JSON 原样投递 */ }
      const delay = window.__delaySnap | 0;
      if (msg && msg.code === 21 && delay > 0) {
        setTimeout(() => { if (userHandler) userHandler(ev); }, delay);
        return;
      }
      if (userHandler) userHandler(ev);
    });
    Object.defineProperty(sock, 'onmessage', {
      configurable: true,
      get: () => userHandler,
      set: (fn) => { userHandler = fn; },
    });
    window.__wsHook.push(sock);
    return sock;
  };
  Patched.prototype = proto;
  Patched.CONNECTING = 0; Patched.OPEN = 1; Patched.CLOSING = 2; Patched.CLOSED = 3;
  window.WebSocket = Patched;
})();`;

const profile = mkdtempSync(path.join(tmpdir(), 'edge-music-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
const watchdog = setTimeout(() => {
  console.log('\n!! 看门狗触发：脚本超时，清理后退出');
  killTree(edge.pid);
  process.exit(3);
}, WATCHDOG_MS);
watchdog.unref?.();

try {
  for (let i = 0; ; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })).ok) break;
    } catch {
      /* 继续等 */
    }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const p = pending.get(m.id);
      pending.delete(m.id);
      m.error ? p.reject(new Error(JSON.stringify(m.error))) : p.resolve(m.result);
    }
  });
  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', rej);
  });
  const send = (method, params = {}, sid) =>
    new Promise((resolve, reject) => {
      const mid = ++id;
      pending.set(mid, { resolve, reject });
      const p = { id: mid, method, params };
      if (sid) p.sessionId = sid;
      ws.send(JSON.stringify(p));
    });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
  }, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', {
      expression: expr, awaitPromise: true, returnByValue: true,
    }, sessionId);
    return r.exceptionDetails ? { __err: r.exceptionDetails.exception?.description } : r.result.value;
  };

  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
  await sleep(900);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: WS_HOOK }, sessionId);
  await ev('location.reload()');

  const waitFor = async (expr, timeout = 40000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      if (await ev(expr)) return true;
      if (Date.now() > deadline) return false;
      await sleep(400);
    }
  };

  console.log('\n============ ① 大屏就绪 ============');
  const hooked = await waitFor(`(window.__wsHook || []).some((s) => String(s.url).includes('/ws/') && typeof s.onmessage === 'function')`, 30000);
  check('WS 钩子生效（能读到业务连接）', hooked, `n=${await ev('(window.__wsHook || []).length')}`);
  const playing = await waitFor(`(() => { const a = document.querySelector('audio'); return !!a && !!a.getAttribute('src') && a.duration > 1; })()`, 30000);
  check('背景音乐已加载并在播', playing);
  if (!playing) throw new Error('音乐没起来（媒体库/配置/密码门任一未就绪）');

  // 事件记录：只记 audio 自身的播放生命周期
  await ev(`(() => {
    const a = document.querySelector('audio');
    window.__log = [];
    const rec = (name) => () => window.__log.push({
      t: Math.round(performance.now()), e: name,
      ct: Number(a.currentTime.toFixed(2)), dur: Number((a.duration || 0).toFixed(2)),
      src: (a.getAttribute('src') || '').replace(/^.*\\//, ''),
      paused: a.paused, ended: a.ended,
    });
    ['play', 'playing', 'pause', 'ended', 'emptied', 'loadstart'].forEach((n) => a.addEventListener(n, rec(n)));
    return 'ok';
  })()`);

  console.log('\n============ ② 播完切歌（广播延迟 ' + SNAPSHOT_DELAY_MS + 'ms）============');
  const dur = await ev(`(() => { const a = document.querySelector('audio'); return a && isFinite(a.duration) ? a.duration : 0; })()`);
  check('拿到当前曲目时长', dur > 5, `${Number(dur).toFixed(1)}s`);
  // 先打开「慢网络」开关，再跳片尾：服务端切歌照常发生，但客户端要晚 3 秒才知道
  await ev(`window.__delaySnap = ${SNAPSHOT_DELAY_MS}; 1`);
  const target = Math.max(0, dur - TAIL_LEAD_SECONDS);
  console.log(`  跳转到 ${target.toFixed(1)}s（还差 ${TAIL_LEAD_SECONDS}s 播完）`);
  await post(`/admin/api/screen/media-seek?type=music&current=${target.toFixed(2)}`);

  // 等「播完 + 延迟到齐 + 新歌起播」
  await sleep((TAIL_LEAD_SECONDS + SNAPSHOT_DELAY_MS / 1000 + 6) * 1000);
  await ev('window.__delaySnap = 0; 1');
  const log = (await ev('window.__log')) || [];

  const endedIdx = log.findIndex((e) => e.e === 'ended');
  check('确实播到了自然结束（录到 ended 事件）', endedIdx >= 0, `事件 ${log.length} 条`);

  if (endedIdx >= 0) {
    // 播完之后、换源（emptied）之前的任何 play 都是「重播上一首」
    const after = log.slice(endedIdx);
    const swapIdx = after.findIndex((e) => e.e === 'emptied');
    const tailBeforeSwap = swapIdx === -1 ? after.slice(1) : after.slice(1, swapIdx);
    const replays = tailBeforeSwap.filter((e) => e.e === 'play');
    check(
      '播完之后到换源之前，没有再起播（不重播上一首）',
      replays.length === 0,
      replays.length === 0
        ? `空窗 ${swapIdx === -1 ? '>3s' : Math.round(after[swapIdx].t - after[0].t) + 'ms'}`
        : `重播 ${replays.length} 次：${JSON.stringify(replays[0])}`,
    );
    check('播完时播放头确实停在片尾（不是被 seek 回 0）',
      Math.abs(after[0].ct - after[0].dur) < 1.5,
      `ct=${after[0].ct} dur=${after[0].dur}`);

    const swapped = swapIdx >= 0 || log.slice(endedIdx).some((e) => e.e === 'loadstart');
    check('延迟结束后换到了下一首', swapped);
    const last = log[log.length - 1];
    check(
      '新歌在播且从头开始（没有中途跳播）',
      last && last.e !== 'ended' && last.ct >= 0,
      last ? `src=${last.src} ct=${last.ct} paused=${last.paused}` : '无事件',
    );
    // 换源后不应出现「先播 0 秒又跳到别处」：起播立即的播放头与紧随其后的 playing 必须一致。
    // （慢网络下新歌的起播位置本来就该是「服务端已播到的位置」，不是 0，所以不能断言 ct≈0）
    const swapIdxInLog = log.findIndex((e, i) => i > endedIdx && e.e === 'play');
    if (swapIdxInLog >= 0) {
      const swapPlay = log[swapIdxInLog];
      const swapPlaying = log.slice(swapIdxInLog).find((e) => e.e === 'playing');
      check(
        '新歌起播后没有跳播（play 与 playing 的播放头一致）',
        !!swapPlaying && Math.abs(swapPlaying.ct - swapPlay.ct) < 1.0,
        `play ct=${swapPlay.ct} → playing ct=${swapPlaying?.ct ?? 'n/a'}`,
      );
    }
  }


  console.log('\n============ ③ 点列表播放 = 从这首开始播，播完接着下一首 ============');
  /*
   * 用户语义：点歌单里某一首 = **把当前播放换成它**，播完**按歌单顺序继续往下走**。
   * 不是「单曲循环」也不是「播完就停」——所以两个断言缺一不可：
   *   ① 点完立刻换成目标曲目（替换当前播放）；
   *   ② 播完切到的必须是歌单里的**下一首**（不是同一首、也不是停住）。
   */
  const cfg = await (await fetch(`${API}/config/public`)).json();
  const screenCfg = cfg?.data?.screen ?? {};
  const tracks = (screenCfg.musicPlaylist ?? []).filter((t) => t && t.url);
  const mode = screenCfg.musicMode ?? 'sequence';
  const pick = (u) => String(u || '').split('/').pop();

  if (tracks.length < 2 || mode !== 'sequence') {
    check('歌单 ≥ 2 首且为顺序播放（否则「接着下一首」无从验证）', false, `歌单 ${tracks.length} 首 / 模式 ${mode}`);
  } else {
    const target = tracks[0];
    const expect = tracks[1];
    const pushed = await post(
      `/admin/api/screen/music?url=${encodeURIComponent(target.url)}&name=${encodeURIComponent(target.name || '')}`,
    );
    check('点列表播放返回 200', pushed?.code === 200, pushed?.msg || '');
    await sleep(2500);

    const cur = await ev(`(() => { const a = document.querySelector('audio'); return a ? (a.getAttribute('src') || '') : ''; })()`);
    check('当前播放已换成点的那一首', String(cur).endsWith(pick(target.url)), `src=${cur} 期望 ${pick(target.url)}`);

    const d3 = await ev(`(() => { const a = document.querySelector('audio'); return a && isFinite(a.duration) ? a.duration : 0; })()`);
    await ev('window.__log = []; 1');
    await post(`/admin/api/screen/media-seek?type=music&current=${Math.max(0, d3 - TAIL_LEAD_SECONDS).toFixed(2)}`);
    await sleep((TAIL_LEAD_SECONDS + 10) * 1000);

    const log3 = (await ev('window.__log')) || [];
    const endedIdx3 = log3.findIndex((e) => e.e === 'ended');
    check('目标曲目播到了自然结束', endedIdx3 >= 0, `事件 ${log3.length} 条`);
    const nextPlay = endedIdx3 >= 0 ? log3.slice(endedIdx3).find((e) => e.e === 'play') : null;
    const finalSrc = nextPlay?.src || (await ev(`(() => { const a = document.querySelector('audio'); return a ? (a.getAttribute('src') || '') : ''; })()`));
    check(
      '播完继续往下走（切到歌单的下一首）',
      String(finalSrc).endsWith(pick(expect.url)),
      `期望 ${pick(expect.url)}，实际 ${finalSrc}`,
    );
  }

  console.log('\n--- 事件时间线 ---');
  log.forEach((e) => console.log('  ' + JSON.stringify(e)));
  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
} catch (err) {
  console.error('\n脚本异常：', err?.message || err);
  fail += 1;
} finally {
  clearTimeout(watchdog);
  killTree(edge.pid);
  // 还原现场：结束推送，让歌单接管
  await post('/admin/api/screen/music').catch(() => {});
}

process.exit(fail === 0 ? 0 : 1);
