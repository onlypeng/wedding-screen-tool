/**
 * 对照实验：确认「卡片底色收缩」与「ring 描边」两件事各自的现状。
 * 只做量测、不改配置（模板从后端读当前值）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9273);
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
const auth = { Authorization: `Bearer ${token}` };
const setCfg = (patch) =>
  fetch(`${API}/admin/api/setting/public`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ screen: patch }),
  });

const profile = mkdtempSync(path.join(tmpdir(), 'edge-x-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* wait */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
    .find((t) => t.type === 'page').webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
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
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
  for (let i = 0; i < 40; i += 1) {
    await sleep(400);
    const ok = await ev(`(() => {
      const img = document.querySelector('.screen-carousel .carousel-slide.active .carousel-img');
      return Boolean(img && img.complete && img.naturalWidth > 0);
    })()`);
    if (ok) break;
  }
  await sleep(900);

  const probe = `(() => {
    const root = document.querySelector('.screen-carousel');
    const act = root && root.querySelector('.carousel-slide.active');
    const card = act && act.querySelector('.carousel-card');
    const img = card && card.querySelector('.carousel-img');
    if (!card || !img) return { __err: 'no card/img' };
    const csC = getComputedStyle(card), csI = getComputedStyle(img), csA = getComputedStyle(act);
    return {
      tpl: (root.className.match(/tpl-[\\w-]+/) || [''])[0],
      // 舞台 / 卡片 / 照片 的布局尺寸（offset 系，不含 transform / 透视）
      stagePad: csA.padding,
      slideW: act.clientWidth, slideH: act.clientHeight,
      cardW: card.offsetWidth, cardH: card.offsetHeight,
      imgW: img.offsetWidth, imgH: img.offsetHeight,
      // 底色：卡片有没有真的铺？（收缩后应只覆盖照片范围）
      cardBg: csC.background.slice(0, 70),
      cardPad: csC.padding,
      // ring
      cssRing: csI.getPropertyValue('--ring').trim(),
      cssImgShadow: csI.getPropertyValue('--img-shadow').trim().slice(0, 60),
      boxShadow: csI.boxShadow.slice(0, 140),
      border: csI.borderTopWidth,
      // 卡片是否紧贴：把卡片变 block 后读布局宽
      cardTightW: (() => { const p = card.style.display; card.style.display='block'; const w=card.offsetWidth; card.style.display=p; return w; })(),
    };
  })()`;

  console.log('\n模板/舞台/卡片/照片/ring 对照  @1920x1080\n');
  for (const tpl of ['frame', 'film', 'gold', 'polaroid', 'shadow', 'vintage']) {
    await setCfg({ template: tpl });
    await sleep(1400);
    const r = await ev(probe);
    if (r.__err) { console.log(tpl, 'ERROR', r.__err); continue; }
    console.log(`── ${tpl}  (${r.tpl})`);
    console.log(`   舞台 舞台留白=${r.stagePad}   slide=${r.slideW}x${r.slideH}`);
    console.log(`   卡片 ${r.cardW}x${r.cardH} (block下 ${r.cardTightW}x?)   padding=${r.cardPad}`);
    console.log(`   照片 ${r.imgW}x${r.imgH}`);
    console.log(`   底色 ${r.cardBg || '(none)'}`);
    console.log(`   ring --ring=${JSON.stringify(r.cssRing)}  border=${r.border}`);
    console.log(`   box-shadow = ${r.boxShadow}`);
    console.log(`   --img-shadow = ${JSON.stringify(r.cssImgShadow)}`);
    console.log('');
  }

  killTree(edge.pid);
  process.exit(0);
} catch (e) {
  console.error('失败：', e.message);
  killTree(edge.pid);
  process.exit(1);
}
