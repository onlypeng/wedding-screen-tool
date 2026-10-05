/**
 * 验证大屏「整体等比缩放」：`/screen?scale=0.8` 是否真的把整块内容缩小了。
 *
 * 判据：`.screen-root` 的视觉尺寸 = 视口 × scale，且居中（四周留白相等）。
 *
 * 用法：node web/scripts/check-screen-scale.mjs   （需 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9241;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(path.join(tmpdir(), 'edge-scale-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

const READ = `(() => {
  const el = document.querySelector('.screen-root');
  if (!el) return { err: '没找到 .screen-root（页面还在 booting？）' };
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  return {
    transform: cs.transform,
    w: Math.round(r.width), h: Math.round(r.height),
    left: Math.round(r.left), top: Math.round(r.top),
    vw: window.innerWidth, vh: window.innerHeight,
    bodyBg: getComputedStyle(document.body).backgroundColor,
  };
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

  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false }, sessionId);

  // 先清掉本机记忆，保证两组对照干净
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
  await sleep(4000);
  await ev(`(() => { try { localStorage.removeItem('wedding-screen-scale'); } catch (e) {} return 1; })()`);

  console.log('\n======== 大屏整体缩放实测（视口 1366×768）========');

  for (const [label, url] of [
    ['默认（不带参数）', `${WEB}/screen`],
    ['?scale=0.8', `${WEB}/screen?scale=0.8`],
  ]) {
    await send('Page.navigate', { url }, sessionId);
    await sleep(5000);
    const r = await ev(READ);
    if (r?.err) {
      console.log(`${label}: ${r.err}`);
      continue;
    }
    const ratio = (r.w / r.vw).toFixed(3);
    console.log(
      `${label}：内容 ${r.w}×${r.h}（占视口 ${ratio}）· 偏移 left ${r.left} top ${r.top} · ` +
        `body 底色 ${r.bodyBg} · transform ${r.transform}`
    );
  }

  console.log('\n期望：默认 1.000（占满）；?scale=0.8 → 0.800，左右上下留白相等，body 为黑底（无白边）');
  console.log('================================================');
} catch (err) {
  console.log('测量出错：', err instanceof Error ? err.message : err);
} finally {
  killTree(edge.pid);
  process.exit(0);
}
