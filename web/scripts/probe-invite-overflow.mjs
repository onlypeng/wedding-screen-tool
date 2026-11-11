#!/usr/bin/env node
/**
 * 诊断：当前 layout（film）在**管理台预览**里，图片/板块是否超出 390 宽的模板坐标系。
 *
 * 用户反馈「图片脱离模板大小控制，右侧一大空白」—— 先量出来是谁超宽、宽多少，
 * 再看缩放后的画幅有没有把内容切掉。
 *
 * 用法：node scripts/probe-invite-overflow.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB = 'http://127.0.0.1:3000';
const PWD = 'test-admin-pwd';
const PORT = 9487;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = mkdtempSync(path.join(tmpdir(), 'edge-ovf-'));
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
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sid);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  await send('Emulation.setDeviceMetricsOverride',
    { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sid);

  const login = await (await fetch(`${API}/manage/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pwd: PWD }),
  })).json();
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { localStorage.setItem('wedding_admin_token', ${JSON.stringify(login?.data?.token)}); } catch (e) {}`,
  }, sid);

  await send('Page.navigate', { url: `${WEB}/admin` }, sid);
  for (let i = 0; i < 60; i += 1) {
    if (await ev(`!!document.querySelector('[data-tab="invite"]')`)) break;
    await sleep(1000);
  }
  await ev(`document.querySelector('[data-tab="invite"]').click()`);
  for (let i = 0; i < 60; i += 1) {
    if (await ev(`!!document.querySelector('[data-testid="invite-preview-frame"]')`)) break;
    await sleep(1000);
  }
  await sleep(6000);

  const out = await ev(`(() => {
    const box = document.querySelector('[data-testid="invite-preview-frame"]');
    const f = box && box.querySelector('iframe');
    if (!f) return { err: 'no preview iframe' };
    const br = box.getBoundingClientRect();
    const fr = f.getBoundingClientRect();
    let d = null;
    try { d = f.contentDocument; } catch (e) { return { err: 'cross-origin' }; }
    if (!d) return { err: 'no contentDocument' };
    const sel = (el) => el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\\s+/).slice(0, 3).join('.') : '');
    const wide = [];
    d.querySelectorAll('*').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width > f.clientWidth + 2 || r.right > f.clientWidth + 2) {
        wide.push({ sel: sel(el), w: Math.round(r.width), left: Math.round(r.left), right: Math.round(r.right) });
      }
    });
    const imgs = [...d.querySelectorAll('img')].slice(0, 8).map((im) => {
      const r = im.getBoundingClientRect();
      const cs = getComputedStyle(im);
      return { w: Math.round(r.width), h: Math.round(r.height), left: Math.round(r.left), fit: cs.objectFit, src: (im.currentSrc || '').slice(-24) };
    });
    return {
      box: { w: Math.round(br.width), h: Math.round(br.height) },
      frame: { w: Math.round(fr.width), h: Math.round(fr.height), clientW: f.clientWidth, clientH: f.clientHeight, transform: getComputedStyle(f).transform },
      docScrollW: d.documentElement.scrollWidth,
      docClientW: d.documentElement.clientWidth,
      innerVw: f.contentWindow ? f.contentWindow.innerWidth : -1,
      bodyScrollW: d.body ? d.body.scrollWidth : -1,
      // 真正要保证的是「拖不出横向滚动」，不是 scrollWidth 数字好看
      canScrollX: (() => {
        const w = f.contentWindow;
        if (!w) return -1;
        const before = w.scrollX;
        w.scrollTo(9999, 0);
        const after = w.scrollX;
        w.scrollTo(before, w.scrollY);
        return after;
      })(),
      collage: (() => {
        const g = d.querySelector('.tpl-collage');
        if (!g) return null;
        const cs = getComputedStyle(g);
        const gr = g.getBoundingClientRect();
        return {
          display: cs.display,
          cols: cs.gridTemplateColumns,
          autoRows: cs.gridAutoRows,
          w: Math.round(gr.width),
          parentW: g.parentElement ? Math.round(g.parentElement.getBoundingClientRect().width) : -1,
          kids: [...g.children].map((k) => {
            const r = k.getBoundingClientRect();
            const ks = getComputedStyle(k);
            return { w: Math.round(r.width), left: Math.round(r.left), span: k.getAttribute('data-span') || '-', ratio: k.getAttribute('data-ratio') || '-', minW: ks.minWidth };
          }),
        };
      })(),
      wideCount: wide.length,
      wide: wide.slice(0, 10),
      imgs,
    };
  })()`);
  console.log(JSON.stringify(out, null, 2));

  // 滚到拼贴板块再截一张：只看封面看不出 collage 有没有塌
  await ev(`(() => {
    const f = document.querySelector('[data-testid="invite-preview-frame"] iframe');
    try {
      const g = f.contentDocument && f.contentDocument.querySelector('.tpl-collage');
      if (g) g.scrollIntoView({ block: 'center' });
    } catch (e) {}
    return 1;
  })()`);
  await sleep(1500);
  const shotCollage = await send('Page.captureScreenshot', { format: 'png' }, sid);
  const fileCollage = path.join(tmpdir(), 'invite-collage.png');
  writeFileSync(fileCollage, Buffer.from(shotCollage.data, 'base64'));
  console.log('shotCollage:', fileCollage);

  const shot = await send('Page.captureScreenshot', { format: 'png' }, sid);
  const file = path.join(tmpdir(), 'invite-overflow.png');
  writeFileSync(file, Buffer.from(shot.data, 'base64'));
  console.log('shot:', file);
} finally {
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}
