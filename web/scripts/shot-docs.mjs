/**
 * 生成 README 用的功能截图（docs/images/*.jpg）。
 *
 * <p>用途只有一个：文档配图。跑之前需要后端 8899 + 前端 3000 都在。
 * 输出 8 张：邀请函封面 / 邀请函内容屏 / 现场大屏 / 邀请函编辑器 / 大屏控制台 /
 * 媒体库 / 抽奖活动 / 出席回执。
 *
 * <p>★ 必须用**局域网地址**打开：`toViewerHost()` 对 localhost 会直连 8899、绕过 rewrites，
 * 截出来的图与「别人用手机打开」不是一回事（历史上因此长期假绿）。
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const API = process.env.API || 'http://127.0.0.1:8899';
const WEB = process.env.WEB || 'http://192.168.10.13:3000';
const OUT = process.env.OUT
  || path.resolve(process.cwd(), '..', 'docs', 'images');
const PORT = Number(process.env.CDP_PORT || 9931);
const EDGE = process.env.EDGE
  || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

mkdirSync(OUT, { recursive: true });

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ pwd: process.env.ADMIN_PWD || 'test-admin-pwd' }),
})).json();
if (login.code !== 200 || !login.data?.token) throw new Error(`登录失败：${JSON.stringify(login).slice(0, 200)}`);
const token = login.data.token;

const profile = mkdtempSync(path.join(tmpdir(), 'edge-docs-'));
const edge = spawn(EDGE, [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--force-device-scale-factor=1', 'about:blank',
], { stdio: 'ignore' });

let ws;
try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* 还没起来 */ }
    if (i > 60) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);

  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    const q = pending.get(m.id);
    if (!q) return;
    pending.delete(m.id);
    m.error ? q.reject(new Error(JSON.stringify(m.error))) : q.resolve(m.result);
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });

  const send = (method, params = {}) => {
    const id = ++seq;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  };
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) return null;
    return r.result.value;
  };
  const viewport = (width, height, mobile = false) =>
    send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  const go = async (url) => {
    await send('Page.navigate', { url });
    await sleep(1200);
  };
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
    const file = path.join(OUT, `${name}.jpg`);
    writeFileSync(file, Buffer.from(r.data, 'base64'));
    console.log('✓', path.relative(process.cwd(), file));
  };
  /** 点左侧导航的某个 Tab，并等内容出来 */
  const tab = async (key, waitMs = 4000) => {
    const ok = await ev(`(() => {
      const b = document.querySelector('aside button[data-tab="${key}"]');
      if (!b) return false;
      b.click();
      return true;
    })()`);
    if (!ok) throw new Error(`找不到导航项 ${key}`);
    await sleep(waitMs);
  };

  await send('Page.enable');
  await send('Runtime.enable');

  /* ---------- 邀请函（宾客视角，竖屏） ---------- */
  await viewport(390, 844, true);
  await go(`${WEB}/invitation`);
  await sleep(9000);
  await shot('invitation-cover');

  await go(`${WEB}/invitation?__edit=1`);
  await sleep(7000);
  await ev('window.__INVITE_GOTO__ && window.__INVITE_GOTO__(2)');
  await sleep(14000);
  await shot('invitation-page');

  /* ---------- 现场大屏（横向） ---------- */
  await viewport(1600, 900, false);
  await go(`${WEB}/screen`);
  await sleep(10000);
  await shot('screen');

  /* ---------- 管理台 ---------- */
  await viewport(1600, 1000, false);
  await go(`${WEB}/admin`);
  await ev(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)})`);
  await send('Page.navigate', { url: `${WEB}/admin` });
  await sleep(6000);

  await tab('overview', 5000);
  await shot('admin-overview');

  await tab('invite', 9000);
  await ev(`(() => { const b = document.querySelector('[data-invite-page="edit"]'); if (b) b.click(); return true; })()`);
  await sleep(6000);
  await shot('admin-invite');

  await ev(`(() => { const b = document.querySelector('[data-invite-page="rsvp"]'); if (b) b.click(); return true; })()`);
  await sleep(3000);
  await shot('admin-rsvp');

  await tab('screen', 8000);
  await shot('admin-screen');

  await tab('mediaLibrary', 5000);
  // 图片子库：网格缩略比音乐列表更能说明「统一媒体库」
  await ev(`(() => { const b = document.querySelector('[data-media-kind="image"]'); if (b) b.click(); return true; })()`);
  await sleep(6000);
  await shot('admin-media');

  await tab('mini', 4000);
  await ev(`(() => { const b = document.querySelector('[data-sub="activity"]'); if (b) b.click(); return true; })()`);
  await sleep(5000);
  await shot('admin-activity');

  console.log('\n完成，输出目录：', OUT);
} finally {
  try { ws?.close(); } catch { /* 忽略 */ }
  edge.kill();
}
