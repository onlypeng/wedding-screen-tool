/**
 * 邀请函「整页长图」截图：直接开 390×844 的视口、不套手机壳（`__noframe=1`），
 * 用 `captureBeyondViewport` 截完整条页面 —— 封面之外的照片墙 / 倒计时 / 地图 /
 * 回执才是「好不好看」的大头，只截首屏看不出问题。
 *
 * 命名带 `?__edit=1` 是为了让 `/invite/{tpl}` 渲染指定模板（否则 8 个 URL 全渲染
 * 站点配置里那一个）；截图前把编辑提示条藏掉，免得压在页脚上。
 *
 * 用法：node scripts/shot-invite-long.mjs [模板名,逗号分隔] [选择器]
 *   给了第三个参数时只截该元素（2 倍放大）—— 整页 5000px 缩到屏宽之后，
 *   14px 正文根本看不清，判断「排版有没有错位」必须看局部。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WEB = 'http://127.0.0.1:3000';
const PORT = 9483;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const OUT = path.join(tmpdir(), 'invite-long');
mkdirSync(OUT, { recursive: true });

const ALL = ['chinese', 'cream', 'film', 'forest', 'garden', 'ins', 'modern', 'night'];
const arg = (process.argv[2] || '').trim();
const TEMPLATES = arg ? arg.split(',').map((s) => s.trim()).filter(Boolean) : ALL;
/** 只截某个元素（文档坐标 + 2 倍放大）；空串 = 截整页 */
const SEL = (process.argv[3] || '').trim();
/** 截图前要执行的表达式（可选）：用来把某个交互态摆出来再截，例如弹出导航面板 */
const BEFORE = (process.argv[4] || '').trim();
/**
 * 追加到页面 URL 的查询串（可选），例如 `__navdebug=1`。
 * 有些东西（导航调试面板）只在带参数加载时才挂出来，事后注入不出来。
 */
const EXTRA = (process.argv[5] || '').trim();

const profile = mkdtempSync(path.join(tmpdir(), 'edge-long-'));
const edge = spawn(
  EDGE,
  ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: 'ignore' },
);

let ws;
try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* 等 */ }
    if (i > 40) throw new Error('DevTools 没起来');
    await sleep(250);
  }
  const listInfo = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  ws = new WebSocket(listInfo.find((t) => t.type === 'page').webSocketDebuggerUrl);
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

  for (const tpl of TEMPLATES) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: sid } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sid);
    await send('Runtime.enable', {}, sid);
    await send('Network.enable', {}, sid);
    await send('Network.setCacheDisabled', { cacheDisabled: true }, sid);
    await send('Emulation.setDeviceMetricsOverride',
      { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }, sid);

    const standalone = ['chinese', 'ins', 'modern'].includes(tpl);
    const url = `${WEB}/invite/${tpl}${standalone ? '' : '?__edit=1'}${EXTRA ? (standalone ? '?' : '&') + EXTRA : ''}`;
    await send('Page.navigate', { url }, sid);
    await sleep(4200);

    const ev = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sid);
      if (r.exceptionDetails) return null;
      return r.result.value;
    };
    // 藏掉编辑提示条 + 等图片解码
    // ★ 必须先把所有 .reveal 手动标 in：整页长图是"一次拍完"，而入场效果靠
    //   IntersectionObserver 在元素进入视口时触发 —— 不滚一遍，视口外的板块
    //   全是 opacity:0，截出来是一张又长又空的图（2026-11-05 踩过）。
    const info = await ev(`(async () => {
      document.querySelectorAll('.reveal').forEach((el) => el.classList.add('in'));
      await new Promise((r) => setTimeout(r, 400));
      // 编辑模式的角标（invite-edit.js 注入的 .wed-edit-badge）压在页面底部，
      // 截图时它会正好盖住最后一个板块的内容 —— 真宾客看不到，但会误导看图的人。
      document.querySelectorAll('.wed-edit-badge, [class*="edit-badge"], [id*="edit-bar"]')
        .forEach((el) => { el.style.display = 'none'; });
      document.querySelectorAll('img').forEach((i) => { i.loading = 'eager'; });
      await Promise.all([...document.images].map((i) => i.decode().catch(() => {})));
      await new Promise((r) => setTimeout(r, 600));
      return { h: document.documentElement.scrollHeight, w: document.documentElement.scrollWidth, imgs: document.images.length };
    })()`);
    if (BEFORE) {
      await ev(BEFORE);
      await sleep(700);
    }
    let clip = { x: 0, y: 0, width: 390, height: Math.min(info?.h || 4000, 12000), scale: 1 };
    let suffix = '-long';
    if (SEL) {
      const measure = `(() => {
        const el = document.querySelector(${JSON.stringify(SEL)});
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x + window.scrollX, y: r.y + window.scrollY, w: r.width, h: r.height };
      })()`;
      const first = await ev(measure);
      if (first) {
        await ev(`document.querySelector(${JSON.stringify(SEL)}).scrollIntoView({ block: 'center' })`);
        await sleep(700);
        // scrollIntoView 之后 rect 变了，必须重新量一次
        const again = await ev(measure);
        if (again) {
          clip = {
            x: Math.max(0, again.x - 8),
            y: Math.max(0, again.y - 8),
            width: again.w + 16,
            height: again.h + 16,
            scale: 2,
          };
          suffix = '-part';
        }
      }
    }
    const shot = await send('Page.captureScreenshot',
      { format: 'png', captureBeyondViewport: true, clip },
      sid);
    const file = path.join(OUT, `${tpl}${suffix}.png`);
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
    console.log(`${tpl}\t高 ${info?.h}\t宽 ${info?.w}\t图 ${info?.imgs}\t${file}`);
    await send('Target.closeTarget', { targetId });
  }
} finally {
  try { ws?.close(); } catch { /* 忽略 */ }
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}
