/**
 * 验收：管理台音乐/视频进度条**不得超过总时长**。
 *
 * 现场症状：控制台上出现「04:12 / 03:45」——当前值比总时长还大。
 *
 * 成因：播完到「切歌广播」到达之间，控制台会按快照的 `position + elapsed` 本地推算播放头，
 * 而服务端的时间轴此刻还在往前跑，推算值就越过了片尾；滑块被 `<input type=range>` 自己
 * 钳在右端，但旁边的文字照实显示，看着像坏了。
 *
 * 这个脚本把播放头推到片尾附近，然后在「播完 → 切歌」这段窗口里连续采样进度条文本，
 * 只要有任意一帧左边大于右边就算失败。
 *
 * 用法：node web/scripts/verify-music-progress-clamp.mjs   （需 8899 后端 + 3000 前端）
 * 退出码：0 全通过；2 环境不满足；3 脚本异常
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9283;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const WATCHDOG_MS = Number(process.env.WATCHDOG_MS || 240000);
/** 采样时长与频率：要盖住「播完 → 切歌」那一整段 */
const SAMPLE_MS = 9000;
const SAMPLE_EVERY_MS = 250;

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
await post('/admin/api/screen/music');
await sleep(400);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-prog-'));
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
      expression: expr, awaitPromise: true, returnByValue: true, userGesture: true,
    }, sessionId);
    return r.exceptionDetails ? { __err: r.exceptionDetails.exception?.description } : r.result.value;
  };

  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(3000);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)});
                     localStorage.setItem('wedding-admin-pv-muted', '1'); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(6000);

  console.log('\n============ ① 进入大屏控制 ============');
  const waitFor = async (expr, timeout = 40000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      if (await ev(expr)) return true;
      if (Date.now() > deadline) return false;
      await sleep(400);
    }
  };
  const nav = await waitFor(`!![...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '大屏控制')`);
  check('找到「大屏控制」入口', nav);
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '大屏控制'); if (b) b.click(); return 1; })()`);
  const ready = await waitFor(`!!document.querySelector('[data-card="music"]')`);
  check('音乐控制台已渲染', ready);
  if (!ready) throw new Error('进不去音乐控制台');

  /** 读进度条：滑块值/上限 + 两侧的可读时间 */
  const READ = `(() => {
    const bar = document.querySelector('[data-testid="music-progress"]');
    if (!bar) return { none: true };
    const box = bar.parentElement;
    const spans = box ? [...box.querySelectorAll('span')].map((s) => s.textContent.trim()).filter(Boolean) : [];
    const toSec = (t) => {
      const p = t.split(':').map(Number);
      if (p.some((n) => Number.isNaN(n))) return NaN;
      return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1];
    };
    return {
      value: Number(bar.value), max: Number(bar.max),
      text: spans.slice(-2).join(' / '),
      leftSec: spans.length >= 2 ? toSec(spans[spans.length - 2]) : NaN,
      rightSec: spans.length >= 1 ? toSec(spans[spans.length - 1]) : NaN,
    };
  })()`;

  console.log('\n============ ② 播放并把播放头推到片尾附近 ============');
  const started = await ev(`(() => {
    const b = document.querySelector('[data-card="music"] button[aria-label="在大屏播放"]');
    if (!b) return 'no-source';
    b.click();
    return 'ok';
  })()`);
  check('已在音乐卡上点播放', started === 'ok', started === 'ok' ? '' : String(started));
  await sleep(4000);

  const base = await ev(READ);
  check('进度条已出现', !!base && !base.none, base ? `${base.text}（${base.value}/${base.max}）` : '无');
  const max = base?.max || 0;
  check('总时长有效', max > 5, `max=${max}s`);

  if (max > 5) {
    const seekTo = Math.max(0, max - 2);
    await post(`/admin/api/screen/media-seek?type=music&current=${seekTo}`);
    console.log(`  已跳到 ${seekTo}s（总长 ${max}s），开始采样 ${SAMPLE_MS / 1000}s…`);

    const samples = [];
    const startedAt = Date.now();
    while (Date.now() - startedAt < SAMPLE_MS) {
      const s = await ev(READ);
      if (s && !s.none) samples.push(s);
      await sleep(SAMPLE_EVERY_MS);
    }

    const bad = samples.filter((s) => s.value > s.max || (Number.isFinite(s.leftSec) && Number.isFinite(s.rightSec) && s.leftSec > s.rightSec));
    const worst = samples.reduce((acc, s) => {
      const over = Number.isFinite(s.leftSec) && Number.isFinite(s.rightSec) ? s.leftSec - s.rightSec : s.value - s.max;
      return over > acc ? over : acc;
    }, 0);

    check(`采样 ${samples.length} 帧`, samples.length > 10, `每 ${SAMPLE_EVERY_MS}ms 一次`);
    check(
      '任意时刻「当前」都不超过「总时长」',
      bad.length === 0,
      bad.length === 0
        ? `最大越界 ${Math.max(0, worst)}s`
        : `${bad.length} 帧越界，例：${JSON.stringify(bad[0])}`,
    );
    check(
      '滑块值也不越上限',
      samples.every((s) => s.value <= s.max),
      `值域 0~${max}`,
    );
    /*
     * 采样必须真的走到片尾 —— 越界只可能发生在「播完 → 切歌/重播」那段，
     * 停在开头 20 秒的话这条断言是空跑。
     */
    const peak = samples.reduce((acc, s) => Math.max(acc, s.value), 0);
    check(
      '采样覆盖到片尾（越界最可能发生的那一段）',
      peak >= max - 3,
      `峰值 ${peak}s / 总长 ${max}s`,
    );
    console.log(`  末尾读数：${samples[samples.length - 1]?.text}`);
  }

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
} catch (err) {
  console.error('\n脚本异常：', err?.message || err);
  fail += 1;
} finally {
  clearTimeout(watchdog);
  killTree(edge.pid);
}

process.exit(fail === 0 ? 0 : 1);
