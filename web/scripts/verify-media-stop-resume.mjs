/**
 * 验证音乐 / 视频的「停止后进度条不隐藏」+「点 ▶ 自动播放最后那个」。
 *
 * 流程（音乐、视频各一遍）：
 *   播一个 → 记进度条在不在 → 点 ⏹ → 记进度条还在不在（期望：还在）→ 点 ▶ → 记是否回到播放中。
 *
 * 用法：node web/scripts/verify-media-stop-resume.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9239;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-media-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

/** 读一路媒体的当前表现：进度条在不在 + 「正在播放」那行写了什么 */
const READ = (kind) => `(() => {
  const bar = document.querySelector('[data-testid="${kind}-progress"]');
  const now = document.querySelector('[data-testid="${kind}-now"]');
  return {
    bar: bar ? { max: bar.max, value: bar.value } : null,
    now: now ? now.textContent.trim() : null,
  };
})()`;

/** 点某张卡里 title 精确等于 stopTitle 的按钮 */
const CLICK_TITLE = (card, title) => `(() => {
  const b = [...document.querySelectorAll('[data-card="${card}"] button')].find(x => x.getAttribute('title') === ${JSON.stringify(title)});
  if (!b) return 'no-btn';
  if (b.disabled) return 'disabled';
  b.click();
  return 'ok';
})()`;

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* wait */ }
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

  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(3000);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)});
                     localStorage.setItem('wedding-admin-pv-muted', '1'); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(6000);
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return 1; })()`);
  for (let i = 0; i < 40; i += 1) {
    if (await ev(`Boolean(document.querySelector('[data-card="quick"]'))`)) break;
    await sleep(800);
  }
  await sleep(4000);

  console.log('\n======== 音乐 / 视频 · 停止与重播实测 ========');

  for (const kind of ['music', 'video']) {
    const card = kind === 'music' ? 'music' : 'video';
    console.log(`\n--- ${kind === 'music' ? '音乐' : '视频'} ---`);

    // ① 播一个：歌单第一首 ▶ / 视频列表第一段 ▶
    const started = await ev(`(() => {
      const b = document.querySelector('[data-card="${card}"] button[aria-label="在大屏播放"]');
      if (!b) return 'no-source';
      b.click();
      return 'ok';
    })()`);
    if (started === 'no-source') {
      console.log('  SKIP：没有可用资源（歌单/大屏视频列表为空），未验证');
      continue;
    }
    await sleep(4000);
    const playing = await ev(READ(kind));
    console.log(`  播放中：进度条 ${playing.bar ? `在（0~${playing.bar.max}s，当前 ${playing.bar.value}）` : '不在'} · 「${playing.now}」`);

    // ② 停止
    const stopped = await ev(CLICK_TITLE(card, '停止'));
    if (stopped !== 'ok') {
      console.log(`  停止按钮不可点（${stopped}），未验证`);
      continue;
    }
    await sleep(4000);
    const afterStop = await ev(READ(kind));
    console.log(`  停止后：进度条 ${afterStop.bar ? `仍在（0~${afterStop.bar.max}s，当前 ${afterStop.bar.value}）` : '消失了 ✗'} · 「${afterStop.now}」`);

    // ③ 点 ▶ —— 期望自动播回最后那个
    const playBtn = await ev(`(() => {
      const b = document.querySelector('[data-testid="${kind}-play-toggle"]');
      if (!b) return 'no-btn';
      if (b.disabled) return 'disabled';
      const title = b.getAttribute('title');
      b.click();
      return title;
    })()`);
    if (playBtn === 'no-btn' || playBtn === 'disabled') {
      console.log(`  ▶ 按钮不可点（${playBtn}），未验证`);
      continue;
    }
    await sleep(5000);
    const afterPlay = await ev(READ(kind));
    // 视频的恢复标志是「播放中」前缀；音乐的文案在播放态不带前缀，
    // 所以看「已停止/已暂停 前缀消失」+ 播放头是否真的在往前走
    const ok =
      kind === 'video'
        ? Boolean(afterPlay.now?.includes('播放中'))
        : Boolean(afterPlay.now) &&
          !/已停止|已暂停/.test(afterPlay.now) &&
          Number(afterPlay.bar?.value) > 0;
    console.log(
      `  再点 ▶（${playBtn}）：${ok ? '已恢复播放 ✓' : '没恢复 ✗'} · 「${afterPlay.now}」` +
        (afterPlay.bar ? ` · 播放头 ${afterPlay.bar.value}/${afterPlay.bar.max}s` : '')
    );
  }

  console.log('\n============================================');
} catch (err) {
  console.log('测量出错：', err instanceof Error ? err.message : err);
} finally {
  killTree(edge.pid);
  process.exit(0);
}
