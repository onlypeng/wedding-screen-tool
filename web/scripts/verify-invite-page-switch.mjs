/**
 * 验收：经典邀请函上滑/下滑切页不白屏、不「一开始空白」（需 3000 前端）：
 *   ① 非 active 屏默认隐藏（消除「切页前可见→切页后 fill-mode 钉回 0%」的白闪跳变）；
 *   ② 切页时旧屏加 is-leaving，划出期间元素保持可见（不白屏）；
 *   ③ 过渡结束 is-leaving 清除；
 *   ④ 已退场元素（.anim--sec）在划出时仍隐藏（不闪回）。
 *
 * 用法：node scripts/verify-invite-page-switch.mjs
 * 退出码：0 全通过；1 有失败；2 环境未就绪
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const CDP = 9298;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};
const watchdog = setTimeout(() => {
  console.log('\n✗ 看门狗超时');
  spawnSync('taskkill', ['/pid', String(process.pid), '/T', '/F'], { stdio: 'ignore' });
  process.exit(3);
}, 180000);
watchdog.unref?.();

const profile = mkdtempSync(path.join(tmpdir(), 'edge-pgsw-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok) break; } catch { /* wait */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json())
    .find((t) => t.type === 'page').webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const r = pending.get(m.id); pending.delete(m.id); r(m.result); }
  });
  await new Promise((res) => ws.addEventListener('open', res));
  const send = (method, params = {}, sid) => new Promise((resolve) => {
    const mid = ++id; pending.set(mid, resolve);
    const p = { id: mid, method, params }; if (sid) p.sessionId = sid; ws.send(JSON.stringify(p));
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    return r.exceptionDetails ? { err: r.exceptionDetails.exception?.description } : r.result.value;
  };
  await send('Emulation.setDeviceMetricsOverride',
    { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, sessionId);

  /* ---------------- ① 源码级：门控与 leaving 规则同时存在 ---------------- */
  console.log('\n============ ① CSS 门控 / is-leaving / 退场末帧规则 ============');
  const css = readFileSync(path.join(ROOT, 'web', 'src', 'app', 'globals.css'), 'utf8');
  check('非 active 屏默认隐藏（消除切页白闪跳变）',
    /\.inv-section \.anim \{\s*opacity: 0;/.test(css));
  check('is-leaving 屏元素保持可见（划出不白屏）',
    /\.inv-section\.is-leaving \.anim \{\s*opacity: 1;/.test(css));
  check('退场元素在 leaving 时也隐藏（不闪回）',
    /\.inv-section\.is-leaving \.anim\.anim--sec \{\s*opacity: 0;/.test(css));
  const pager = readFileSync(path.join(ROOT, 'web', 'src', 'components', 'invitation', 'InvitationPager.tsx'), 'utf8');
  check('Pager 切页时设置 leaving 并在过渡后清除',
    /setLeaving\(current\)/.test(pager) && /setTimeout\(\(\) => setLeaving\(null\), SLIDE_MS\)/.test(pager));

  /* ---------------- ② 运行时：切页前后 opacity ---------------- */
  console.log('\n============ ② 运行时切页（切前隐藏 / 切后渐入）============');
  await send('Page.navigate', { url: `${WEB}/invitation?__edit=1&__goto=1` }, sessionId);
  // __goto 在 useEffect 里设、dev 首帧慢：固定等 3s，再轮询目标屏拿到 is-active
  await sleep(3000);
  for (let i = 0; i < 20; i += 1) {
    const ok = await ev(`(() => {
      const secs = [...document.querySelectorAll('.inv-section')];
      return secs.findIndex((s) => s.classList.contains('is-active')) === 1;
    })()`);
    if (ok === true) break;
    await sleep(400);
  }

  const snap = `(() => {
    const secs = [...document.querySelectorAll('.inv-section')];
    const pick = (i) => { const s = secs[i]; if (!s) return null;
      return { lv: s.classList.contains('is-leaving'), ac: s.classList.contains('is-active'),
        vis: [...s.querySelectorAll('.anim')].filter(a => Number(getComputedStyle(a).opacity)>0.05).length,
        n: s.querySelectorAll('.anim').length }; };
    return { cur: secs.findIndex(x=>x.classList.contains('is-active')), s1: pick(1), s2: pick(2) };
  })()`;

  // 找到当前所在屏，确保从有内容的屏（index 1）开始
  let st = await ev(snap);
  if ((st?.cur ?? -1) !== 1) {
    await ev(`typeof window.__INVITE_GOTO__ === 'function' && window.__INVITE_GOTO__(1); 1`);
    await sleep(1500);
    st = await ev(snap);
  }
  check('已停在第 2 屏（有内容的目标屏）', st?.cur === 1, JSON.stringify({ cur: st?.cur }));

  // 目标屏（第 3 屏）在切页前应默认隐藏
  check('切页前目标屏元素默认隐藏（不会「可见→透明」跳变）',
    st?.s2?.vis === 0 && st?.s2?.n > 0, JSON.stringify(st?.s2));

  // wheel 触发上滑
  await ev(`document.querySelector('.inv-wp').dispatchEvent(new WheelEvent('wheel',{deltaY:120,bubbles:true})); 1`);
  // 密集采样：leaving 窗口 600ms，CDP evaluate 每轮约 40~60ms
  const seen = { leaving: false, leavingVis: 0, cur2: false, afterClear: false };
  for (let i = 0; i < 22; i += 1) {
    const x = await ev(snap);
    if (x?.s2?.ac) seen.cur2 = true;
    if (x?.s1?.lv) { seen.leaving = true; seen.leavingVis = Math.max(seen.leavingVis, x?.s1?.vis ?? 0); }
    if (seen.cur2 && x?.cur === 2 && !x?.s1?.lv) seen.afterClear = true;
    await sleep(45);
  }
  check('上滑后切到第 3 屏并 active', seen.cur2, JSON.stringify(seen));
  check('旧屏（第 2 屏）切页瞬间带 is-leaving', seen.leaving, JSON.stringify(seen));
  check('划出中的旧屏元素保持可见（不白屏）', seen.leavingVis > 0, `旧屏可见元素峰值=${seen.leavingVis}`);
  check('过渡结束后 is-leaving 被清除', seen.afterClear, JSON.stringify(seen));

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
} finally {
  clearTimeout(watchdog);
  killTree(edge.pid);
  process.exitCode = fail > 0 ? 1 : 0;
}
