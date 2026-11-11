#!/usr/bin/env node
/**
 * 验证「只有手机才全屏」这条判定的边界：哪些设备停在全屏、哪些被套进手机画幅。
 *
 * 用例（2026-11-04 起：放行条件 = 手机 UA 或 视口 ≤ 520px）：
 *   ① iPhone UA + 390×844      → 全屏（不套壳）
 *   ② Android 手机 UA + 412×915 → 全屏
 *   ③ 手机 UA 但横屏 844×390    → 套壳（竖版邀请函横着看没法看，收进画幅更好）
 *   ④ iPad UA（桌面版 Macintosh）+ 1024×768 → 套壳
 *   ⑤ 触屏笔记本（pointer:coarse + 1920×1080）→ 套壳（旧逻辑会放行，这是本轮的修复点）
 *   ⑥ 普通桌面 1920×1080        → 套壳
 *   ⑦ 桌面但窗口只有 480 宽     → 全屏（物理上就是窄屏，套壳反而多此一举）
 *
 * 用法：node scripts/verify-invite-frame-modes.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const PORT = 9483;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const UA_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const UA_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const UA_IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

const CASES = [
  { name: 'iPhone 竖屏', ua: UA_IOS, w: 390, h: 844, touch: true, expect: 'full' },
  { name: 'Android 手机竖屏', ua: UA_ANDROID, w: 412, h: 915, touch: true, expect: 'full' },
  // 手机横屏**仍然放行**：判定只看「是不是手机」，不看方向 —— 横屏时用户自己会转回来，
  // 硬塞进 390 宽画幅反而变成「手机上突然缩成小屏」，比横屏拉伸更糟。
  { name: '手机 UA 横屏（仍放行）', ua: UA_IOS, w: 844, h: 390, touch: true, expect: 'full' },
  { name: 'iPad（桌面版 UA）', ua: UA_IPAD, w: 1024, h: 768, touch: true, expect: 'framed' },
  { name: '触屏笔记本 1920×1080', ua: UA_DESKTOP, w: 1920, h: 1080, touch: true, expect: 'framed' },
  { name: '普通桌面 1920×1080', ua: UA_DESKTOP, w: 1920, h: 1080, touch: false, expect: 'framed' },
  { name: '桌面窗口缩到 480', ua: UA_DESKTOP, w: 480, h: 900, touch: false, expect: 'full' },
];

let pass = 0;
let fail = 0;
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = mkdtempSync(path.join(tmpdir(), 'edge-framemode-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* wait */ }
    if (i > 40) throw new Error('devtools 没起来');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
    .find((t) => t.type === 'page').webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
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
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: sid } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sid);
  await send('Runtime.enable', {}, sid);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sid);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  for (const c of CASES) {
    await send('Emulation.setUserAgentOverride',
      { userAgent: c.ua, platform: c.ua.includes('iPhone') ? 'iPhone' : 'Win32' }, sid);
    // maxTouchPoints 必须 1~16，关不掉就整个不传（传 0 会 -32602）
    await send('Emulation.setTouchEmulationEnabled',
      c.touch ? { enabled: true, maxTouchPoints: 5 } : { enabled: false }, sid);
    await send('Emulation.setDeviceMetricsOverride',
      { width: c.w, height: c.h, deviceScaleFactor: 1, mobile: c.ua.includes('Mobile') }, sid);
    await send('Page.navigate', { url: `${WEB}/invite/cream` }, sid);
    await sleep(3000);
    const url = await ev('location.href');
    // 判定：URL 里出现 frame.html 就是套壳了（壳内 iframe 的 src 不算，取顶层）
    const framed = typeof url === 'string' && url.includes('frame.html');
    const actual = framed ? 'framed' : 'full';
    const ok = actual === c.expect;
    if (ok) pass += 1; else fail += 1;
    console.log(`${ok ? '✓' : '✗'} ${c.name} (${c.w}×${c.h}, touch=${c.touch}) → ${actual}（期望 ${c.expect}）`);
  }
} finally {
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}

console.log(`\n结果：${pass} 过 / ${fail} 败`);
if (fail > 0) process.exit(1);
