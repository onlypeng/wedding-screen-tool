#!/usr/bin/env node
/**
 * 临时探针：大屏控制页宽度利用率 / 缩放系数 / 字号实测。
 * 跑法：node scripts/probe-screen-width.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB_BASE = 'http://127.0.0.1:3000';
const PWD = 'test-admin-pwd';
const PORT = 9455;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SIZES = [
  { w: 1920, h: 1080 },
  { w: 1600, h: 900 },
  { w: 1440, h: 800 },
];

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = mkdtempSync(path.join(tmpdir(), 'edge-probe-'));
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
  const waitFor = async (expr, timeoutMs = 60_000) => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const v = await ev(expr);
      if (v === true || (v && !v.__err && v.ok)) return v;
      if (Date.now() > deadline) return null;
      await sleep(500);
    }
  };

  const login = await (await fetch(`${API}/manage/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pwd: PWD }),
  })).json();
  const token = login?.data?.token;
  if (!token) throw new Error('登录失败');
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); } catch (e) {}`,
  }, sid);

  await send('Emulation.setDeviceMetricsOverride',
    { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sid);
  await send('Page.navigate', { url: `${WEB_BASE}/admin` }, sid);
  await waitFor(`!!document.querySelector('[data-tab="screen"]')`);
  await ev(`document.querySelector('[data-tab="screen"]').click()`);
  await waitFor(`!!document.querySelector('[data-testid="screen-console-grid"]')`);

  for (const s of SIZES) {
    await send('Emulation.setDeviceMetricsOverride',
      { width: s.w, height: s.h, deviceScaleFactor: 1, mobile: false }, sid);
    await sleep(1600);
    const info = await ev(`(() => {
      const grid = document.querySelector('[data-testid="screen-console-grid"]');
      const inner = document.querySelector('[data-testid="console-fit-inner"]');
      const outer = document.querySelector('[data-testid="console-fit-outer"]');
      const main = document.querySelector('main[data-full-bleed]');
      const cards = [...document.querySelectorAll('[data-card-slot]')];
      const m = /scale\\(([\\d.]+)\\)/.exec((inner && inner.style.transform) || '');
      const k = m ? Number(m[1]) : 1;
      const gRect = grid.getBoundingClientRect();
      const cs = getComputedStyle(grid);
      const cols = cs.gridTemplateColumns.split(' ').filter(Boolean);
      const btn = document.querySelector('.console-dense button');
      return {
        vw: window.innerWidth, vh: window.innerHeight,
        mainW: main ? Math.round(main.getBoundingClientRect().width) : 0,
        innerW: inner ? Math.round(inner.offsetWidth) : 0,
        gridRenderedW: Math.round(gRect.width),
        gridLeft: Math.round(gRect.left),
        usedRatio: Math.round((gRect.width / window.innerWidth) * 100) / 100,
        blankEachSide: Math.round(gRect.left),
        k,
        colCount: cols.length,
        colWidths: cols.map((c) => Math.round(parseFloat(c))),
        naturalH: inner ? inner.offsetHeight : 0,
        outerH: outer ? Math.round(outer.getBoundingClientRect().height) : 0,
        slotW: cards.map((c) => Math.round(c.getBoundingClientRect().width)),
        slotH: cards.map((c) => Math.round(c.getBoundingClientRect().height)),
        bandH: cards.length ? Math.round(cards[0].getBoundingClientRect().height) : 0,
        btnFont: btn ? getComputedStyle(btn).fontSize : '-',
        bodyFont: getComputedStyle(document.querySelector('[data-testid="screen-control-tab"]')).fontSize,
        h3Font: (() => { const h = document.querySelector('.console-dense h3'); return h ? getComputedStyle(h).fontSize : '-'; })(),
        cardTitleFont: (() => { const h = document.querySelector('.console-dense .card h3'); return h ? getComputedStyle(h).fontSize : '-'; })(),
        pageScrollH: document.documentElement.scrollHeight,
      };
    })()`);
    console.log(`\n=== ${s.w}x${s.h} ===`);
    for (const [k, v] of Object.entries(info || {})) console.log(`  ${k}: ${JSON.stringify(v)}`);

    const shot = await send('Page.captureScreenshot', { format: 'png' }, sid);
    const out = path.join(tmpdir(), `screen-ctrl-${s.w}x${s.h}.png`);
    writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log(`  shot: ${out}`);

    const fonts = await ev(`(() => {
      const m = {};
      document.querySelectorAll('.console-dense *').forEach((e) => {
        const f = getComputedStyle(e).fontSize;
        m[f] = (m[f] || 0) + 1;
      });
      return m;
    })()`);
    console.log(`  fontSizes: ${JSON.stringify(fonts)}`);

    const band = await ev(`(() => {
      const row = document.querySelector('[data-testid="screen-status-chips"]');
      if (!row) return null;
      const chips = [...row.querySelectorAll('[data-status]')];
      return {
        rowW: Math.round(row.getBoundingClientRect().width),
        chips: chips.map((c) => {
          const v = c.querySelector('.truncate');
          const r = c.getBoundingClientRect();
          return {
            txt: c.innerText.replace(/\\s+/g, ' '),
            w: Math.round(r.width),
            fs: getComputedStyle(c).fontSize,
            vScroll: v ? v.scrollWidth : -1,
            vClient: v ? v.clientWidth : -1,
            cut: v ? v.scrollWidth > v.clientWidth + 1 : false,
          };
        }),
      };
    })()`);
    console.log(`  band: ${JSON.stringify(band)}`);

    const split = await ev(`(() => {
      const slot = document.querySelector('[data-card-slot="cueInteract"]');
      if (!slot) return null;
      const halves = [...slot.querySelectorAll('[data-split-half]')];
      return {
        slotH: Math.round(slot.getBoundingClientRect().height),
        slotW: Math.round(slot.getBoundingClientRect().width),
        halves: halves.map((h) => Math.round(h.getBoundingClientRect().height)),
        clip: halves.map((h) => { const c = h.querySelector('.card'); return c ? c.scrollHeight - c.clientHeight : -1; }),
      };
    })()`);
    console.log(`  split: ${JSON.stringify(split)}`);
  }
} finally {
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}
