#!/usr/bin/env node
/**
 * 一次性探针：管理台预览 iframe 里，`location.search` / audio.muted / localStorage 各是什么。
 * 用来定位 verify-screen-console-fixes ①「首开即静音」失败的真实原因。
 * 用法：node scripts/probe-preview-iframe-mute.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB = 'http://127.0.0.1:3000';
const PWD = 'test-admin-pwd';
const PORT = 9467;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = mkdtempSync(path.join(tmpdir(), 'edge-pvmute-'));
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
  const token = login?.data?.token;
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); } catch (e) {}`,
  }, sid);

  await send('Page.navigate', { url: `${WEB}/admin` }, sid);
  for (let i = 0; i < 60; i += 1) {
    if (await ev(`!!document.querySelector('[data-tab="screen"]')`)) break;
    await sleep(1000);
  }
  await ev(`document.querySelector('[data-tab="screen"]').click()`);
  for (let i = 0; i < 60; i += 1) {
    if (await ev(`!document.querySelector('[data-preview-frame]') === false`)) break;
    await sleep(1000);
  }
  await sleep(6000);

  const out = await ev(`(() => {
    const f = document.querySelector('[data-preview-frame]');
    if (!f) return { err: 'no iframe' };
    const doc = f.contentDocument;
    const audio = doc ? doc.querySelector('audio') : null;
    let ls = {};
    try {
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && k.includes('pv')) ls[k] = localStorage.getItem(k);
      }
    } catch (e) { ls = { err: String(e) }; }
    return {
      iframeSrc: f.getAttribute('src'),
      innerSearch: doc && doc.defaultView ? doc.defaultView.location.search : '(n/a)',
      audioCount: doc ? doc.querySelectorAll('audio').length : -1,
      muted: audio ? audio.muted : null,
      paused: audio ? audio.paused : null,
      readyState: audio ? audio.readyState : null,
      pvKeys: ls,
    };
  })()`);
  console.log(JSON.stringify(out, null, 2));
} finally {
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}
