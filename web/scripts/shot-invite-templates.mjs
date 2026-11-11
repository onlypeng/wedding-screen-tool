#!/usr/bin/env node
/**
 * 批量截图：8 套邀请函模板在 **PC（1920×1080）** 下的呈现。
 *
 * 目的：验证「只能手机样式」——桌面打开应被 device-frame.js 转进 frame.html 的
 * 390:844 竖版画幅，壳内 iframe 用手机视口加载真实模板。
 *
 * 同时记录最终 URL、画幅尺寸、iframe 视口尺寸，便于一眼看出「有没有真的套壳」。
 *
 * 用法：node scripts/shot-invite-templates.mjs [输出目录]
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const PORT = 9481;
const OUT = process.argv[2] || path.join(tmpdir(), 'invite-shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TEMPLATES = ['chinese', 'cream', 'film', 'forest', 'garden', 'ins', 'modern', 'night'];

const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = mkdtempSync(path.join(tmpdir(), 'edge-invtpl-'));
mkdirSync(OUT, { recursive: true });

const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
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
  // 关缓存：8 个模板是同一条 frame.html 路径，只差 ?src=，开缓存时 iframe 会复用上一张
  // （2026-11-04 实测：cream 截出来和 film 一模一样就是这么来的）
  await send('Network.enable', {}, sid);
  await send('Network.setCacheDisabled', { cacheDisabled: true }, sid);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sid);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  await send('Emulation.setDeviceMetricsOverride',
    { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sid);

  for (const tpl of TEMPLATES) {
    // 必须带 __edit=1：模板页里是 `InviteTpl.render(__INVITE_EDIT__ ? 'cream' : layout)` ——
    // 不带这个参数时 8 个 URL 全都渲染「站点配置里的那一个模板」，截出来一模一样。
    await send('Page.navigate', { url: `${WEB}/invite/${tpl}?__edit=1` }, sid);
    // 等跳转到壳页（或停留在模板页 —— 那就说明没套壳）
    for (let i = 0; i < 30; i += 1) {
      const url = await ev('location.href');
      if (typeof url === 'string' && (url.includes('frame.html') || url.includes('/invite/'))) {
        if (i > 3) break;
      }
      await sleep(500);
    }
    await sleep(5200);

    const info = await ev(`(() => {
      const stage = document.querySelector('.stage');
      const frame = document.getElementById('inviteFrame');
      const r = stage ? stage.getBoundingClientRect() : null;
      return {
        url: location.href,
        framed: !!stage,
        stageW: r ? Math.round(r.width) : -1,
        stageH: r ? Math.round(r.height) : -1,
        iframeW: frame ? frame.clientWidth : -1,
        iframeH: frame ? frame.clientHeight : -1,
        docW: document.documentElement.scrollWidth,
        bodyBg: getComputedStyle(document.body).backgroundColor,
        // 壳内文档是否横向溢出（模板按 390 基准写，画幅 460 时最容易露馅）
        innerDocW: (() => { try { const d = frame.contentDocument; return d ? d.documentElement.scrollWidth : -1; } catch (e) { return -2; } })(),
        innerVw: (() => { try { const w = frame.contentWindow; return w ? w.innerWidth : -1; } catch (e) { return -2; } })(),
      };
    })()`);
    console.log(`\n[${tpl}] ${JSON.stringify(info)}`);

    // 横向溢出时把「谁超宽」指出来（模板按 390 基准写，壳里是 460，最容易露馅的一类）
    if (info && info.innerDocW > info.innerVw + 2) {
      const wide = await ev(`(() => {
        const f = document.getElementById('inviteFrame');
        const d = f.contentDocument;
        if (!d) return null;
        const out = [];
        d.querySelectorAll('*').forEach((el) => {
          const r = el.getBoundingClientRect();
          if (r.width > f.clientWidth + 2 || r.right > f.clientWidth + 2) {
            out.push({
              sel: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''),
              w: Math.round(r.width), right: Math.round(r.right),
            });
          }
        });
        return out.slice(0, 8);
      })()`);
      console.log('  ⚠ 横向溢出元素：', JSON.stringify(wide));
    }

    const shot = await send('Page.captureScreenshot', { format: 'png' }, sid);
    const file = path.join(OUT, `${tpl}.png`);
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
  }
  console.log(`\n截图目录：${OUT}`);
} finally {
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}
