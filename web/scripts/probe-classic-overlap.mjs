/**
 * 探针：经典（classic）逐屏动画里「文字互相压住」的实况采样。
 *
 * 用途：定位「第二页文字重叠」到底是哪几行、在第几秒开始同时可见。
 * 做法：进 /invitation?__edit=1 → __INVITE_GOTO__(page) → 每 120ms 采一次
 *   所有 .ele-wrap 内文本节点的 rect + 有效不透明度（自身及祖先 opacity 连乘），
 *   两两算交叠面积，交叠 > 较小者 22% 且双方都「看得见」就记一条。
 *
 * 用法：node scripts/probe-classic-overlap.mjs [page=1] [ms=14000]
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, '.logs');
mkdirSync(OUT, { recursive: true });

const PAGE = Number(process.argv[2] || 1);
const TOTAL = Number(process.argv[3] || 14000);
const PORT = Number(process.env.CDP_PORT || 9891);
const WEB = process.env.WEB || 'http://127.0.0.1:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const profile = mkdtempSync(path.join(tmpdir(), 'edge-ovl-'));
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
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    const f = path.join(OUT, name);
    writeFileSync(f, Buffer.from(r.data, 'base64'));
    return f;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
  });
  await send('Emulation.setUserAgentOverride', {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  });

  await send('Page.navigate', { url: `${WEB}/invitation?__edit=1` });
  await sleep(9000);
  const hasHook = await ev('typeof window.__INVITE_GOTO__ === "function"');
  console.log('__INVITE_GOTO__ 就绪：', hasHook);

  /* 采样函数：返回当前所有「文字行」的 rect / 有效不透明度 / 所属 anim 的动画名 */
  const SAMPLE = `(() => {
    /*
     * 有效不透明度 = 自身与祖先 opacity 连乘；任何一层 visibility:hidden / display:none
     * 都直接算「看不见」。
     * ★ 必须算 visibility：'slideOutUp/Down' 的末帧是 'opacity:1 + visibility:hidden'
     *   （animate.css 原样），只看 opacity 会把「已经滑走藏起来」的行当成还在显示，
     *   于是 11s 之后一堆假重叠（实测过）。
     */
    const effOpacity = (el) => {
      let o = 1, n = el;
      while (n && n.nodeType === 1 && !n.classList.contains('inv-section')) {
        const cs = getComputedStyle(n);
        if (cs.display === 'none' || cs.visibility === 'hidden') return 0;
        o *= parseFloat(cs.opacity || '1');
        if (o <= 0.01) return 0;
        n = n.parentElement;
      }
      return o;
    };
    const rows = [];
    const walk = (root) => {
      for (const el of root.querySelectorAll('h1,h2,h3,h4,h5,p,span,img')) {
        const text = (el.tagName === 'IMG' ? '[img]' : (el.textContent || '')).replace(/\\s+/g, ' ').trim();
        if (!text) continue;
        // 只取"叶子"：子节点里没有别的文本元素（避免父容器把整块算一行）
        if ([...el.querySelectorAll('h1,h2,h3,h4,h5,p,span,img')].some((c) => (c.textContent || '').trim())) continue;
        /*
         * 量「字」而不是「块」：h4 是块级、宽度 100%，直接拿 getBoundingClientRect 会把
         * 整行 390px 都算进占位，一行两三个字却占满整行 —— 于是「婚礼」和「邀请函」
         * 明明隔着 84px 也被判成重叠（实测 27%）。用 Range 取文本自身的盒。
         */
        let r;
        if (el.tagName === 'IMG') {
          r = el.getBoundingClientRect();
        } else {
          const range = document.createRange();
          range.selectNodeContents(el);
          r = range.getBoundingClientRect();
        }
        if (r.width < 2 || r.height < 2) continue;
        const o = effOpacity(el);
        if (o <= 0.03) continue;
        rows.push({
          t: text.slice(0, 12), tag: el.tagName.toLowerCase(),
          x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
          o: Math.round(o * 100) / 100,
        });
      }
    };
    const sec = document.querySelectorAll('.inv-section')[${PAGE}];
    if (!sec) return { err: 'no section', n: document.querySelectorAll('.inv-section').length };
    walk(sec);
    const at = Math.round(performance.now() - (window.__T0 || 0));
    const hits = [];
    for (let i = 0; i < rows.length; i += 1) {
      for (let j = i + 1; j < rows.length; j += 1) {
        const a = rows[i], b = rows[j];
        const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
        const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
        const inter = ix * iy;
        const minArea = Math.min(a.w * a.h, b.w * b.h);
        if (minArea > 0 && inter / minArea > 0.22) {
          hits.push({ a: a.t + '@' + a.y, b: b.t + '@' + b.y, pct: Math.round((inter / minArea) * 100) });
        }
      }
    }
    return { rows, hits, at };
  })()`;

  await ev(`(() => { window.__T0 = performance.now(); window.__INVITE_GOTO__(${PAGE}); return true; })()`);
  const t0 = Date.now();
  const timeline = [];
  let worst = null;
  while (Date.now() - t0 < TOTAL) {
    const snap = await ev(SAMPLE);
    const ms = snap?.at ?? Date.now() - t0;
    const hits = snap?.hits || [];
    timeline.push({ ms, visible: (snap?.rows || []).length, hits });
    if (hits.length && (!worst || hits.length > worst.hits.length)) {
      worst = { ms, hits, rows: snap.rows };
      await shot(`overlap-p${PAGE}-${ms}.png`);
    }
    await sleep(120);
  }

  console.log(`\n==== page ${PAGE} 采样 ${timeline.length} 帧 ====`);
  for (const f of timeline) {
    if (f.hits.length) console.log(`  ${f.ms}ms  可见${f.visible}  重叠: ` + f.hits.map((h) => `${h.a} × ${h.b} (${h.pct}%)`).join(' | '));
  }
  const totalFrames = timeline.filter((f) => f.hits.length).length;
  console.log(`\n有重叠的帧：${totalFrames}/${timeline.length}`);
  if (worst) {
    console.log(`最严重帧 ${worst.ms}ms：`);
    for (const r of worst.rows) console.log('   ', JSON.stringify(r));
  }
} finally {
  try { ws?.close(); } catch { /* 忽略 */ }
  edge.kill();
}
