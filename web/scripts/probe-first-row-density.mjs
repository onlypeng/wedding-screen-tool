#!/usr/bin/env node
/**
 * 一次性探针：量第一行三张卡（预览 / 现场快捷 / 环节编排+互动）内部的纵向构成，
 * 找出「空白」具体落在哪一块。
 *
 * 用法：node scripts/probe-first-row-density.mjs [视口宽] [视口高]
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB = 'http://127.0.0.1:3000';
const PWD = 'test-admin-pwd';
const PORT = 9475;
const VW = Number(process.argv[2] || 1920);
const VH = Number(process.argv[3] || 1080);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = mkdtempSync(path.join(tmpdir(), 'edge-dens-'));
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
    { width: VW, height: VH, deviceScaleFactor: 1, mobile: false }, sid);
  const login = await (await fetch(`${API}/manage/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pwd: PWD }),
  })).json();
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { localStorage.setItem('wedding_admin_token', ${JSON.stringify(login?.data?.token)}); } catch (e) {}`,
  }, sid);
  await send('Page.navigate', { url: `${WEB}/admin` }, sid);
  for (let i = 0; i < 60; i += 1) {
    if (await ev(`!!document.querySelector('[data-tab="screen"]')`)) break;
    await sleep(1000);
  }
  await ev(`document.querySelector('[data-tab="screen"]').click()`);
  for (let i = 0; i < 60; i += 1) {
    if (await ev(`document.querySelectorAll('[data-card-slot]').length === 6`)) break;
    await sleep(1000);
  }
  await sleep(5000);

  const dump = await ev(`(() => {
    const out = {};
    const measure = (root, label) => {
      const box = root.getBoundingClientRect();
      const kids = [...root.children].map((c) => {
        const r = c.getBoundingClientRect();
        return {
          cls: (c.className || '').toString().slice(0, 46),
          top: Math.round(r.top - box.top),
          h: Math.round(r.height),
        };
      });
      // 卡片内部「内容底 → 卡片底」的空白
      const last = kids.length ? kids[kids.length - 1] : null;
      return {
        label,
        H: Math.round(box.height),
        gapToBottom: last ? Math.round(box.height - box.clientHeight + (box.height - last.top - last.h)) : -1,
        kids,
      };
    };
    const slot = (id) => document.querySelector('[data-card-slot="' + id + '"]');
    ['preview', 'quick'].forEach((id) => {
      const s = slot(id);
      const card = s && s.querySelector('.card');
      if (card) out[id] = measure(card, id);
    });
    const merged = slot('cueInteract');
    if (merged) {
      const halves = [...merged.querySelectorAll('[data-split-half]')];
      out.cueInteract = { halves: halves.map((h) => { const c = h.querySelector('.card'); return c ? measure(c, h.getAttribute('data-split-half')) : null; }) };
    }
    return out;
  })()`);
  console.log(JSON.stringify(dump, null, 2));

  const shot = await send('Page.captureScreenshot', { format: 'png' }, sid);
  const out = path.join(tmpdir(), `first-row-${VW}.png`);
  writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log('shot:', out);
} finally {
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}
