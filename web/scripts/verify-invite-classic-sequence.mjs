/**
 * 邀请函经典（classic）逐屏动画验收 —— 第 2 屏「文字重叠」专项（2026-11-09）。
 *
 * 现场问题：第 2 屏一进来（还没到 3.5s）就已经有「❤️甜蜜的❤️ / 婚礼 / 邀请函」三行红字
 * 压在一起，和 0.5s 入场的「准备」叠成一团。
 *
 * 三条根因（都在这一屏）：
 *   ① `swing` 关键帧 0% 就是 opacity:1（它主要给 `data-sec="shake"` 用，那时元素本来就该
 *      看得见）。入场元素带 `animation-fill-mode: both`，delay 3s/3.5s 就等于「等待期间
 *      按 0% 帧显示」→ 三行从头就在。改用入场版 `swingIn`（0% opacity 0）。
 *   ② 左右那对「准备 / 好了吗」入场方向写反了：左边的用 bounceInRight、右边的用 bounceInLeft，
 *      两句都斜穿整屏，1.85s 在正中相遇叠住。改成各从自己那侧进场。
 *   ③「❤️甜蜜的❤️」退场用 zoomOutDown（边缩边往下掉 2000px），会从 20% 掉穿 30% 的「婚礼」。
 *      改成原地淡出的 zoomOut。
 *
 * 断言方式：页面内每 ~120ms 采一次「所有可见文本的**文字自身盒**（Range，不是块级 100% 宽）」，
 * 两两算交叠；同时看时间轴最前面那一刻到底有几个词。最后做一次**反证**：把 swingIn 的 0%
 * 改回 opacity:1 再重放，必须重新报出重叠 —— 否则说明断言本身是假绿。
 *
 * 用法：node scripts/verify-invite-classic-sequence.mjs
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.CDP_PORT || 9891);
const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, '.logs');
mkdirSync(OUT, { recursive: true });
const WEB = process.env.WEB || 'http://127.0.0.1:3000';
const PAGE = 1;               // 第 2 屏（0 = 封面）
const SAMPLE_MS = 13500;      // 这一屏的完整时长约 13.5s
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) { pass += 1; console.log(`  ✓ ${name}${extra ? ' · ' + extra : ''}`); }
  else { fail += 1; console.log(`  ✗ ${name}${extra ? ' · ' + extra : ''}`); }
};

/* ---------------------------------------------------------------- ① 静态检查 */
console.log('\n===== ① 源码里这三处必须是「修好之后」的写法 =====');
const css = readFileSync(path.join(ROOT, 'src/app/globals.css'), 'utf8');
const s1 = readFileSync(path.join(ROOT, 'src/components/invitation/sections/Section1.tsx'), 'utf8');

const swingIn = css.match(/@keyframes swingIn \{[\s\S]*?\n\}/)?.[0] ?? '';
check('globals.css 有入场版 swingIn，且 0% 是 opacity: 0',
  swingIn !== '' && /0%\s*\{[^}]*opacity:\s*0/.test(swingIn));
check('swing 原样保留（0% opacity:1，给 data-sec="shake" 用）',
  /@keyframes swing \{[\s\S]{0,80}opacity:\s*1/.test(css));
check('第 2 屏的三处 swing 已换成 swingIn',
  (s1.match(/name="swingIn"/g) || []).length === 3 && !/name="swing"/.test(s1),
  `swingIn ×${(s1.match(/name="swingIn"/g) || []).length}、swing ×${(s1.match(/name="swing"/g) || []).length}`);
check('左右两句各从自己那侧进场（左 bounceInLeft / 右 bounceInRight）',
  /name="bounceInLeft"[\s\S]{0,260}left: '15%'/.test(s1)
  && /name="bounceInRight"[\s\S]{0,260}right: '15%'/.test(s1));
check('甜蜜的退场改为原地淡出（zoomOut，不再 zoomOutDown 穿行）',
  /❤️甜蜜的❤️[\s\S]{0,40}/.test(s1)
  && /name="swingIn"[\s\S]{0,120}sec="zoomOut"[\s\S]{0,200}❤️甜蜜的❤️/.test(s1));

/* ---------------------------------------------------------------- ② 运行时 */
const profile = mkdtempSync(path.join(tmpdir(), 'edge-classic-'));
const edge = spawn(EDGE, [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });

let ws;
try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* 等 */ }
    if (i > 50) throw new Error('DevTools 没起来');
    await sleep(250);
  }
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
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
  const send = (method, params = {}) => {
    const mid = ++id;
    return new Promise((resolve, reject) => {
      pending.set(mid, { resolve, reject });
      ws.send(JSON.stringify({ id: mid, method, params }));
    });
  };
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
    return r.result.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });

  /*
   * 采样本屏：可见文本（把 opacity 与 visibility 都算进去）+ 两两交叠。
   * ★ 用 Range 量「字」自身盒：h4 是块级 100% 宽，按块算会把整行都算成占位，
   *   明明隔着 84px 的两行也会被判重叠（早先就吃过这个假阳性）。
   */
  const SAMPLE = `(() => {
    const effOpacity = (el) => {
      let o = 1, n = el;
      while (n && n.nodeType === 1 && !n.classList.contains('inv-section')) {
        const cs = getComputedStyle(n);
        if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
        o *= parseFloat(cs.opacity || '1');
        if (o <= 0.03) return 0;
        n = n.parentElement;
      }
      return o;
    };
    const rows = [];
    const sec = document.querySelectorAll('.inv-section')[${PAGE}];
    if (!sec) return { err: 'no section' };
    for (const el of sec.querySelectorAll('h1,h2,h3,h4,h5,p,span,img')) {
      const text = (el.tagName === 'IMG' ? '[img]' : (el.textContent || '')).replace(/\\s+/g, ' ').trim();
      if (!text) continue;
      if ([...el.querySelectorAll('h1,h2,h3,h4,h5,p,span,img')].some((c) => (c.textContent || '').trim())) continue;
      let r;
      if (el.tagName === 'IMG') r = el.getBoundingClientRect();
      else { const rg = document.createRange(); rg.selectNodeContents(el); r = rg.getBoundingClientRect(); }
      if (r.width < 2 || r.height < 2) continue;
      const o = effOpacity(el);
      if (o <= 0.1) continue;
      rows.push({ t: text.slice(0, 12), x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), o: Math.round(o * 100) / 100 });
    }
    const hits = [];
    for (let i = 0; i < rows.length; i += 1) {
      for (let j = i + 1; j < rows.length; j += 1) {
        const a = rows[i], b = rows[j];
        const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
        const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
        const minArea = Math.min(a.w * a.h, b.w * b.h);
        if (minArea > 0 && (ix * iy) / minArea > 0.22) {
          hits.push(a.t + '@' + a.y + ' × ' + b.t + '@' + b.y + ' (' + Math.round(((ix * iy) / minArea) * 100) + '%)');
        }
      }
    }
    return { at: Math.round(performance.now() - (window.__T0 || 0)), rows, hits };
  })()`;

  /** 进第 2 屏并采完整一段；返回 { frames, samples } */
  const run = async (totalMs) => {
    await ev(`(() => { window.__T0 = performance.now(); window.__INVITE_GOTO__(${PAGE}); return true; })()`);
    const frames = [];
    const t0 = Date.now();
    while (Date.now() - t0 < totalMs) {
      const snap = await ev(SAMPLE);
      frames.push(snap);
      await sleep(110);
    }
    return frames;
  };

  await send('Page.navigate', { url: `${WEB}/invitation?__edit=1` });
  await sleep(9000);
  const ok = await ev('typeof window.__INVITE_GOTO__ === "function"');
  if (!ok) throw new Error('编辑桥没就绪（__INVITE_GOTO__ 不存在）');

  console.log('\n===== ② 第 2 屏全程采样（390×844） =====');
  const frames = await run(SAMPLE_MS);
  const withHits = frames.filter((f) => (f.hits || []).length);
  /*
   * 开头这一段只看「有没有不该出现的词」，**不钉某一毫秒**：
   * 「准备」0.5s 才入场、bounceInDown 前半程还在屏幕外，卡 0.7s 采样会碰到「一个词都没落地」
   * 的空帧（实测 657ms → 空），那是采样时机问题，不是回归。
   * 真正要钉的是：1.4s 之前除了「准备」，**不许出现任何别的词**（尤其是 3s/3.5s 才该
   * 出场的「甜蜜的 / 婚礼 / 邀请函」——它们当年因为 swing 的 0% opacity:1 从头就在）。
   */
  const early = frames.filter((f) => f.at < 1400);
  const strayWords = [...new Set(early.flatMap((f) => (f.rows || []).map((r) => r.t))
    .filter((t) => t !== '准备'))];
  const sawZhunbei = early.some((f) => (f.rows || []).some((r) => r.t === '准备'));
  check('C1 1.4s 之前只允许出现「准备」（不再有幽灵般的三行红字）',
    strayWords.length === 0 && sawZhunbei,
    `采样 ${early.length} 帧，越界词=${strayWords.join('/') || '无'}、准备出现=${sawZhunbei}`);
  check('C2 全程没有「两段可见文字互相压住」（交叠 > 22%）',
    withHits.length === 0,
    withHits.length === 0
      ? `采样 ${frames.length} 帧，0 帧重叠`
      : withHits.slice(0, 3).map((f) => `${f.at}ms: ${f.hits[0]}`).join(' ; '));

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(OUT, 'classic-p2-final.png'), Buffer.from(shot.data, 'base64'));

  /* ------------------------------------------------------------ ③ 反证 */
  console.log('\n===== ③ 反证：把 swingIn 的 0% 改回 opacity:1，必须重新报出重叠 =====');
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `document.addEventListener('DOMContentLoaded', () => {
      const st = document.createElement('style');
      st.textContent = '@keyframes swingIn{0%{opacity:1;transform:rotate3d(0,0,1,0deg)}100%{opacity:1;transform:rotate3d(0,0,1,0deg)}}';
      document.head.appendChild(st);
    });`,
  });
  await send('Page.navigate', { url: `${WEB}/invitation?__edit=1` });
  await sleep(9000);
  const bad = await run(4200);
  const badHits = bad.filter((f) => (f.hits || []).length);
  check('C3 注入旧写法后能测出重叠（说明 C2 不是假绿）',
    badHits.length > 0,
    badHits.length ? `${badHits[0].at}ms: ${badHits[0].hits[0]}` : '一帧都没测出来 → 断言不可信');
} finally {
  try { ws?.close(); } catch { /* 忽略 */ }
  edge.kill();
}

console.log(`\n===== 结果：${pass} PASS / ${fail} FAIL =====`);
if (fail > 0) process.exitCode = 1;
