/**
 * 验证「视频播放时照片墙轮播真的暂停」（videoPhotoYield）。
 *
 * 判据不是看 UI 有没有隐藏 —— 大屏端本来就只做了视觉隐藏（photo-yield 类），
 * 轮播节拍仍在推进。这里直接盯**照片墙下标**：暂停后下标必须冻住不再前进。
 *
 * 流程：
 *   ① 先确认下标在正常推进 → ② 推一段视频 → ③ 下标应冻住 → ④ 收起视频 → ⑤ 下标恢复推进。
 *
 * 用法：node web/scripts/verify-photo-yield.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9240;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}

/** 读照片墙当前下标（管理台侧 HTTP，服务端权威值） */
async function photoIndex() {
  try {
    const r = await fetch(`${API}/admin/api/screen/live-state`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const j = await r.json();
    const v = j?.data?.photoIndex;
    return typeof v === 'number' ? v : null;
  } catch {
    return null;
  }
}

/** 照片停留间隔（秒）——等下标推进要按它来，不能瞎等 */
const pub = await (await fetch(`${API}/config/public`)).json().catch(() => null);
const intervalSec = Number(pub?.data?.screen?.photoIntervalMs ?? 0) / 1000 ||
  Number(pub?.data?.screen?.intervalSec ?? 0) || 8;
const wait = Math.round(intervalSec * 1000) + 2500;
console.log(`照片停留间隔约 ${intervalSec}s，每次等待 ${Math.round(wait / 1000)}s`);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-yield-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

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
  await sleep(3000);

  console.log('\n======== 照片墙让位（videoPhotoYield）实测 ========');

  // ① 基线：下标应在推进
  const i0 = await photoIndex();
  await sleep(wait);
  const i1 = await photoIndex();
  console.log(`① 未播视频：下标 ${i0} → ${i1}（${i0 === i1 ? '没动' : '在推进 ✓'}）`);

  // ② 推一段视频
  const started = await ev(`(() => {
    const b = document.querySelector('[data-card="video"] button[aria-label="在大屏播放"]');
    if (!b) return 'no-video';
    b.click();
    return 'ok';
  })()`);
  if (started !== 'ok') {
    console.log('  SKIP：大屏视频列表为空，未验证');
  } else {
    await sleep(4000);
    const i2 = await photoIndex();
    await sleep(wait);
    const i3 = await photoIndex();
    console.log(`② 播视频后：下标 ${i2} → ${i3}（${i2 === i3 ? '已冻住 ✓' : '还在推进 ✗'}）`);

    // ③ 收起视频 → 应恢复推进
    await ev(`(() => {
      const b = [...document.querySelectorAll('[data-card="video"] button')].find(x => x.getAttribute('title') === '停止');
      if (b) b.click();
      return 1;
    })()`);
    await sleep(4000);
    const i4 = await photoIndex();
    await sleep(wait);
    const i5 = await photoIndex();
    console.log(`③ 收起视频后：下标 ${i4} → ${i5}（${i4 === i5 ? '没恢复 ✗' : '恢复推进 ✓'}）`);
  }

  console.log('\n==================================================');
} catch (err) {
  console.log('测量出错：', err instanceof Error ? err.message : err);
} finally {
  killTree(edge.pid);
  process.exit(0);
}
