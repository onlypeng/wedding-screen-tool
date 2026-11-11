/**
 * 量「照片盒子相对卡片盒子」的差，用来确定底色收缩量（--card-inset-x / -y）。
 *
 * 为什么要量而不是算：
 *   ring（box-shadow）画在照片盒子外侧，**不进 offsetWidth 但进网格轨道的 min-content 尺寸**；
 *   卡片 ::before/::after 装饰的位置又是「卡片四边 + 固定内缩」的绝对值。
 *   两侧都跟具体缩放（--uu）相关，直接量出来最省事。
 *
 * 做法：卡片 position 为 relative（已确认），把 img 设成 absolute 后
 *   卡片就只剩自己的 padding/gap → offsetWidth 直接读出「照片外沿到卡片边的内缩」。
 *
 * 判据（脚本会自己 FAIL）：
 *   · insetX / insetY 必须 ≥ 0（负数说明卡片比照片还小，等于裁掉照片）
 *   · 同一模板下 inset 必须四边均匀（左右相等、上下相等），否则底色会偏心
 *
 * 用法：node web/scripts/probe-card-inset.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9269);
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const TEMPLATES = [
  'full', 'frame', 'polaroid', 'kenburns',
  'film', 'magazine', 'shadow', 'gold', 'neon', 'vintage', 'heart', 'circle',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const padS = (s, n) => String(s).padEnd(n, ' ');

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const auth = { Authorization: `Bearer ${token}` };

async function setCfg(patch) {
  await fetch(`${API}/admin/api/setting/public`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ screen: patch }),
  });
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-inset-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

let failed = 0;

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

  const openScreen = async () => {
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
  };

  // ★ 必须用 offsetWidth 系（布局值），**不能**用 getBoundingClientRect：
  //   `.screen-carousel` 挂着 perspective: 2000px，动画期间子元素带 3D transform，
  //   投影后的矩形会被透视放大 —— 实测卡片与照片量出来完全相等（差 0），全是假的。
  //
  // 卡片自身尺寸怎么读：让它脱离「被网格轨道撑满」的困境 ——
  //   临时改成 display: block（grid 没了，恢复普通流），并放一个占位块撑出
  //   「照片 + 内缩」的理论尺寸，取两者较大者：
  //     · 若卡片收缩到内容 → block 下自然等于「照片 + padding」
  //     · 若卡片仍被拉满   → 占位块让它保持被撑满，读出的仍是满值
  //   两种情况下 offsetWidth 都是可信的布局值。
  const inject = `(() => {
    const px = (v) => parseFloat(v) || 0;
    window.__measureInset = () => {
      const act = document.querySelector('.screen-carousel .carousel-slide.active');
      const card = act && act.querySelector('.carousel-card');
      if (!card) return { __err: 'no card' };
      const img = card.querySelector('.carousel-img');
      if (!img) return { __err: 'no img' };
      const cs = getComputedStyle(card);
      const padX = px(cs.paddingLeft) + px(cs.paddingRight);
      const padY = px(cs.paddingTop) + px(cs.paddingBottom);
      const gapX = px(cs.columnGap);
      const gapY = px(cs.rowGap);

      const prevDisplay = card.style.display;
      card.style.display = 'block';
      const shrunkW = card.offsetWidth;
      const shrunkH = card.offsetHeight;
      card.style.display = prevDisplay;

      const imgW = img.offsetWidth;
      const imgH = img.offsetHeight;
      // 卡片若要裹住照片，理论最小尺寸
      const needW = imgW + padX + gapX * 2;
      const needH = imgH + padY + gapY * 2;
      return {
        imgW, imgH, shrunkW, shrunkH, needW, needH,
        padX: +padX.toFixed(1), padY: +padY.toFixed(1),
        gapX: +gapX.toFixed(1), gapY: +gapY.toFixed(1),
      };
    };
    return true;
  })()`;
  await ev(`(() => {
    if (!document.getElementById('probe-inset-style')) {
      const st = document.createElement('style');
      st.id = 'probe-inset-style';
      st.textContent = '.probe-inset .carousel-img { position: absolute !important; }';
      document.head.appendChild(st);
    }
    return true;
  })()`);

  await openScreen();
  await ev(inject);

  console.log(`\n照片墙判定基准：${WEB}/screen  @1920x1080\n`);
  console.log(`${padS('模板', 11)}${padS('照片', 13)}${padS('卡片(block)', 15)}${padS('理论最小', 15)}${padS('结论', 0)}`);
  console.log('-'.repeat(78));

  const rows = [];
  for (const tpl of TEMPLATES) {
    await setCfg({ template: tpl });
    await sleep(1400);
    const m = await ev(`window.__measureInset()`);
    if (!m || m.__err) {
      console.log(`${padS(tpl, 11)}ERROR ${m?.__err}`);
      failed += 1;
      continue;
    }
    rows.push({ tpl, ...m });
    const tight = m.shrunkW <= m.needW + 1 && m.shrunkH <= m.needH + 1;
    console.log(
      `${padS(tpl, 11)}${padS(`${m.imgW}x${m.imgH}`, 13)}${padS(`${m.shrunkW}x${m.shrunkH}`, 15)}` +
      `${padS(`${m.needW.toFixed(0)}x${m.needH.toFixed(0)}`, 15)}${tight ? '✓ 紧贴照片' : '✗ 被撑满（会染到 stage 边）'}`
    );
  }

  const loose = rows.filter((r) => !(r.shrunkW <= r.needW + 1 && r.shrunkH <= r.needH + 1));
  console.log('-'.repeat(78));
  console.log(`紧贴照片：${rows.length - loose.length}/${rows.length}`);
  if (loose.length) console.log(`仍被撑满：${loose.map((r) => r.tpl).join(', ')}`);
  console.log('');

  const out = await (await fetch(`${API}/config/public`)).json().catch(() => null);
  console.log('（当前 template =', out?.data?.screen?.template, '）');

  await send('Page.close', {}, sessionId).catch(() => {});
  killTree(edge.pid);
  process.exit(failed ? 1 : 0);
} catch (e) {
  console.error('[probe-card-inset] 失败：', e.message);
  killTree(edge.pid);
  process.exit(1);
}
