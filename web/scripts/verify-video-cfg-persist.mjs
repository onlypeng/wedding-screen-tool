/**
 * 验证「视频播放选项」里的开关能不能落库（否则消费端改对了也没用）。
 *
 * 做法：在管理台打开「播放选项」→ 读开关当前值 → 点击 → 直接查后端 `/config/public`
 * 里 `screen.videoPhotoYield` 是否跟着变 → 再点回来复原。
 *
 * 用法：node web/scripts/verify-video-cfg-persist.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9242;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token');
  process.exit(2);
}

async function cfgPhotoYield() {
  const j = await (await fetch(`${API}/config/public`)).json().catch(() => null);
  return j?.data?.screen?.videoPhotoYield;
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-cfg-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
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
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(6000);
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return 1; })()`);
  for (let i = 0; i < 40; i += 1) {
    if (await ev(`Boolean(document.querySelector('[data-card="quick"]'))`)) break;
    await sleep(800);
  }
  await sleep(3000);

  console.log('\n===== 视频「播放选项」开关落库验证 =====');
  const before = await cfgPhotoYield();

  const opened = await ev(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '播放选项');
    if (!b) return 'no-btn';
    b.click();
    return 'ok';
  })()`);
  if (opened !== 'ok') {
    console.log('  没找到「播放选项」按钮，未验证');
  } else {
    await sleep(1200);
    const sw = await ev(`(() => {
      const b = document.querySelector('button[role="switch"][aria-label="图片让位"]');
      if (!b) return 'no-switch';
      const v = b.getAttribute('aria-checked');
      b.click();
      return v;
    })()`);
    if (sw === 'no-switch') {
      console.log('  没找到「图片让位」开关，未验证');
    } else {
      await sleep(1500);
      const after = await cfgPhotoYield();
      console.log(`  开关点击前 UI=${sw} · 后端 videoPhotoYield ${before} → ${after}`);
      console.log(`  落库：${String(before) !== String(after) ? '成功 ✓' : '没变化 ✗'}`);
      // 复原
      await ev(`(() => { const b = document.querySelector('button[role="switch"][aria-label="图片让位"]'); if (b) b.click(); return 1; })()`);
      await sleep(1200);
      console.log(`  已复原 → ${await cfgPhotoYield()}`);
    }
  }
  console.log('======================================');
} catch (err) {
  console.log('测量出错：', err instanceof Error ? err.message : err);
} finally {
  killTree(edge.pid);
  process.exit(0);
}
