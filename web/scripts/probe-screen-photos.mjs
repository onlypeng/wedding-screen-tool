/**
 * 诊断「照片在大屏上显示不正常」：打开 /screen，采样照片墙的真实 DOM / 计算样式 / 图片加载状态。
 *
 * 只读，不改任何配置。用法：node web/scripts/probe-screen-photos.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9333);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(path.join(tmpdir(), 'edge-sp-'));
const edge = spawn(
  EDGE,
  [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
  ],
  { stdio: 'ignore' },
);
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
process.on('exit', () => killTree(edge.pid));

async function target() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* 还没起来 */ }
    await sleep(200);
  }
  throw new Error('拿不到 CDP 目标');
}

const ws = new WebSocket(await target());
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  const p = pending.get(m.id);
  if (p) { pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
};
const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
  seq += 1;
  pending.set(seq, { res, rej });
  ws.send(JSON.stringify({ id: seq, method, params, sessionId }));
});
await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width: Number(process.env.SCREEN_W || 1600),
  height: Number(process.env.SCREEN_H || 900),
  deviceScaleFactor: 1, mobile: false,
});
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
await send('Page.navigate', { url: `${WEB}/screen` });

// 可选：先跳到指定下标再采样（看「并排两张」这类跟具体照片有关的排版）
if (process.env.JUMP_INDEX != null && process.env.JUMP_INDEX !== '') {
  await sleep(3500);
  const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
  const lg = await (await fetch(`${API}/manage/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pwd: process.env.ADMIN_PWD || 'test-admin-pwd' }),
  })).json();
  await fetch(`${API}/admin/api/screen/photo-jump?index=${process.env.JUMP_INDEX}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lg?.data?.token}` },
  });
  // 先停住自动轮播，否则 5 秒一翻，跳过去的那张转眼就没了
  await fetch(`${API}/admin/api/screen/photo-ctrl?action=pause`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${lg?.data?.token}` },
  });
  await sleep(2500);
}

const EXPR = `(() => {
  const root = document.querySelector('.screen-carousel');
  if (!root) return { error: 'no .screen-carousel' };
  const slides = [...root.querySelectorAll('.carousel-slide')];
  const imgs = [...root.querySelectorAll('.carousel-img')];
  const active = root.querySelector('.carousel-slide.active');
  const activeImg = active?.querySelector('.carousel-img');
  const cs = (el, p) => el ? getComputedStyle(el).getPropertyValue(p) : null;
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.left), y: Math.round(r.top) };
  };
  return {
    cls: root.className,
    data: { paused: root.dataset.paused, hidden: root.dataset.hidden, yielded: root.dataset.yielded, fx: root.dataset.fx },
    frameVars: { w: root.style.getPropertyValue('--frame-w'), h: root.style.getPropertyValue('--frame-h') },
    counts: { slides: slides.length, imgs: imgs.length },
    activeIndex: slides.findIndex((s) => s.classList.contains('active')),
    active: active ? {
      cls: active.className,
      slideBox: box(active),
      cardBox: box(active.querySelector('.carousel-card')),
      frameBox: box(active.querySelector('.carousel-frame')),
      imgBox: box(activeImg),
      img: activeImg ? {
        src: activeImg.getAttribute('src'),
        complete: activeImg.complete,
        naturalW: activeImg.naturalWidth,
        naturalH: activeImg.naturalHeight,
        fill: cs(activeImg, 'object-fit'),
        opacity: cs(activeImg, 'opacity'),
      } : null,
      slideOpacity: cs(active, 'opacity'),
      slideDisplay: cs(active, 'display'),
      slideVisibility: cs(active, 'visibility'),
    } : null,
    others: slides.filter((s) => !s.classList.contains('active')).slice(0, 3).map((s) => ({
      cls: s.className,
      opacity: cs(s, 'opacity'),
      display: cs(s, 'display'),
      imgBox: box(s.querySelector('.carousel-img')),
      src: s.querySelector('.carousel-img')?.getAttribute('src'),
    })),
    allImgStatus: imgs.map((i) => ({
      src: i.getAttribute('src'),
      complete: i.complete,
      nw: i.naturalWidth,
      nh: i.naturalHeight,
      w: Math.round(i.getBoundingClientRect().width),
      h: Math.round(i.getBoundingClientRect().height),
    })),
    rootBox: box(root),
    stagePad: cs(root, '--stage-pad'),
    docScroll: { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth },
    stack: (() => {
      if (!activeImg) return null;
      const r = activeImg.getBoundingClientRect();
      return document.elementsFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2))
        .slice(0, 12)
        .map((el) => {
          const s = getComputedStyle(el);
          return el.tagName.toLowerCase() + '.' + String(el.className).trim().replace(/\\s+/g, '.').slice(0, 60)
            + ' z=' + s.zIndex + ' pos=' + s.position + ' pe=' + s.pointerEvents + ' op=' + s.opacity;
        });
    })(),
    imgMeta: activeImg ? {
      pe: getComputedStyle(activeImg).pointerEvents,
      contentVisibility: getComputedStyle(activeImg).contentVisibility,
      zIndex: getComputedStyle(activeImg).zIndex,
      currentSrc: activeImg.currentSrc,
    } : null,
    chain: (() => {
      const out = [];
      let el = activeImg;
      while (el && el !== document.documentElement) {
        const s = getComputedStyle(el);
        out.push({
          tag: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).join('.') : ''),
          opacity: s.opacity, visibility: s.visibility, display: s.display,
          zIndex: s.zIndex, position: s.position, filter: s.filter,
          clipPath: s.clipPath, transform: s.transform, overflow: s.overflow,
          mixBlend: s.mixBlendMode, contain: s.contain,
        });
        el = el.parentElement;
      }
      return out;
    })(),
    hitTop: (() => {
      if (!activeImg) return null;
      const r = activeImg.getBoundingClientRect();
      const el = document.elementFromPoint(Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2));
      if (!el) return null;
      const s = getComputedStyle(el);
      return { tag: el.tagName, cls: String(el.className).slice(0, 120), z: s.zIndex, op: s.opacity, pos: s.position };
    })(),
  };
})()`;

let out = null;
for (let i = 0; i < 80; i += 1) {
  await sleep(300);
  const r = await send('Runtime.evaluate', { expression: EXPR, returnByValue: true, awaitPromise: false });
  out = r.result?.value;
  if (out && !out.error && out.allImgStatus?.some((x) => x.complete && x.nw > 0)) break;
}
console.log(JSON.stringify(out, null, 2));
const { writeFileSync } = await import('node:fs');
// 首帧往往还在解码：等稳定后再读一次相框尺寸（它就是「首屏量到 0 就放弃」那个坑的判据）
await sleep(3000);
const late = await send('Runtime.evaluate', {
  expression: `(() => {
    const r = document.querySelector('.screen-carousel');
    if (!r) return null;
    const act = r.querySelector('.carousel-slide.active .carousel-img');
    return {
      frameW: r.style.getPropertyValue('--frame-w'),
      frameH: r.style.getPropertyValue('--frame-h'),
      complete: act ? act.complete : null,
      nw: act ? act.naturalWidth : null,
      w: act ? act.offsetWidth : null,
      h: act ? act.offsetHeight : null,
    };
  })()`,
  returnByValue: true,
});
console.log('稳定后:', JSON.stringify(late.result?.value));
// 截图失败（元素在动画中飞出视口、clip 为负）不该把整个探针搞崩
try {
  const s = await send('Page.captureScreenshot', { format: 'png' });
  const p = path.resolve(process.cwd(), '.logs/screen-photos-c.png');
  writeFileSync(p, Buffer.from(s.data, 'base64'));
  console.log('截图:', p);
} catch (e) {
  console.log('截图失败（不影响上面的数据）:', e.message.slice(0, 80));
}
ws.close();
killTree(edge.pid);
process.exit(0);
