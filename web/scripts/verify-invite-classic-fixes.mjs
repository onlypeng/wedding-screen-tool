/**
 * 经典（classic）邀请函两处修复的验收（2026-11-09）：
 *
 *   ① 第 3 屏「钻石不在圆中间」——`.circle-box` 旧写法用 `line-height: 44px` 撑行框，
 *      而 40px 的盒子（border-box）内容区只有 36px：行框比内容盒高 8px，内联图片按行框中线
 *      摆放 ⇒ 实测偏上 7.1px、偏左 3.8px。改用 flex 居中后偏移应为 0。
 *   ② 「这个主题图片不显示」——`mediaUrl()` 早先返回 `${API_BASE_URL}${url}`：
 *      服务端没有 window ⇒ SSR 出来的是 `http://localhost:8899/image/raw/…`；
 *      客户端水合时算出来是同源地址，React 水合不修属性、后续重渲染又与「水合时的虚拟 DOM」
 *      比较判定没变 ⇒ 真实 DOM 永远停在 `localhost:8899`。本机打开一切正常，
 *      **手机/别的电脑打开全部裂图**（localhost 指向设备自己）。改成站内相对路径后，
 *      同源请求交给 next.config 的 rewrites 转发。
 *
 * 断言分三层：
 *   ① 静态：CSS 用了 flex 居中且不再有 `line-height: 44px`；mediaUrl 不再拼 API_BASE_URL；
 *   ② SSR 层：**服务端直出的 HTML 里不许出现 `localhost:8899/image/`**（这条最能防回归——
 *      它是上面那个水合缺陷的根，页面上看不出来）；
 *   ③ 运行时（局域网地址）：第 3 屏钻石/圆心偏移 < 1.5px；整段浏览中所有照片与 <img>
 *      都真的加载成功，且没有任何请求打到 `localhost:8899`。
 *
 * 用法：node scripts/verify-invite-classic-fixes.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, '.logs');
mkdirSync(OUT, { recursive: true });
const PORT = Number(process.env.CDP_PORT || 9917);
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) { pass += 1; console.log(`  ✓ ${name}${extra ? ' · ' + extra : ''}`); }
  else { fail += 1; console.log(`  ✗ ${name}${extra ? ' · ' + extra : ''}`); }
};

/* ---------------------------------------------------------------- ① 静态 */
console.log('\n===== ① 源码：圆心居中写法 + 媒体地址不再拼后端域名 =====');
const css = readFileSync(path.join(ROOT, 'src/app/globals.css'), 'utf8');
const circle = css.match(/\.circle-box\s*\{[\s\S]*?\n\}/)?.[0] ?? '';
const circleImg = css.match(/\.circle-box img\s*\{[\s\S]*?\n\}/)?.[0] ?? '';

check('.circle-box 用 flex 居中（display/align-items/justify-content 三件套）',
  /display:\s*flex/.test(circle) && /align-items:\s*center/.test(circle) && /justify-content:\s*center/.test(circle));
check('.circle-box 不再用 line-height 撑行框（旧写法的偏移来源）',
  // 先剥掉注释再判：注释里就写着「旧写法是 line-height: 44px」，不剥会把说明当成代码
  !/line-height:\s*44px/.test(circle.replace(/\/\*[\s\S]*?\*\//g, '')));
check('.circle-box img 同时约束宽高（竖图不会顶出圆）',
  /max-width:\s*7\d%/.test(circleImg) && /max-height:\s*7\d%/.test(circleImg));

const pub = readFileSync(path.join(ROOT, 'src/lib/publicConfig.ts'), 'utf8');
const mediaFn = pub.match(/export function mediaUrl\([\s\S]*?\n\}/)?.[0] ?? '';
check('mediaUrl 不再把 API_BASE_URL 拼进站内地址',
  mediaFn !== '' && !/API_BASE_URL/.test(mediaFn) && /url\.startsWith\('\/'\)/.test(mediaFn));
check('mediaUrl 对外链 / data: / blob: 仍原样返回',
  /https\?:/.test(mediaFn) && /'data:'/.test(mediaFn) && /'blob:'/.test(mediaFn));

/* ---------------------------------------------------------------- ② SSR 直出 */
const LAN_IP = (() => {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) if (item.family === 'IPv4' && !item.internal) return item.address;
  }
  return '127.0.0.1';
})();
const WEB = process.env.SCREEN_WEB || `http://${LAN_IP}:3000`;

console.log('\n===== ② 服务端直出的 HTML：照片必须是站内相对路径 =====');
const html = await (await fetch(`${WEB}/invitation`, { headers: { 'Cache-Control': 'no-cache' } })).text();
check('HTML 里没有 localhost:8899 的图片地址',
  !/localhost:8899\/image\//.test(html), /localhost:8899\/image\//.test(html) ? '仍有' : '干净');
check('HTML 里确实是相对路径 /image/raw/{id}',
  /\/image\/raw\/\d+/.test(html), (html.match(/\/image\/raw\/\d+/) || [''])[0]);

/* ---------------------------------------------------------------- ③ 运行时 */
const profile = mkdtempSync(path.join(tmpdir(), 'edge-classicfix-'));
const edge = spawn(EDGE, [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });

let ws;
try {
  let wsUrl = null;
  for (let i = 0; i < 80 && !wsUrl; i += 1) {
    try {
      const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      wsUrl = l.find((t) => t.type === 'page')?.webSocketDebuggerUrl ?? null;
    } catch { /* 等启动 */ }
    if (!wsUrl) await sleep(250);
  }
  ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0;
  const pending = new Map();
  const imgReqs = [];
  const localhostHits = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Network.requestWillBeSent') {
      const u = m.params.request.url;
      if (/\/image\/|\.png|\.jpe?g|\/media\/raw/.test(u)) {
        if (u.includes('localhost:8899') || u.includes('127.0.0.1:8899')) localhostHits.push(u);
      }
      if (/\/image\/|\.png|\.jpe?g/.test(u)) imgReqs.push(u);
    }
    if (m.method === 'Network.responseReceived') {
      const r = m.params.response;
      if (/\/image\/|\.png|\.jpe?g/.test(r.url) && r.status >= 400) imgReqs.push(`FAIL ${r.status} ${r.url}`);
    }
    const q = pending.get(m.id);
    if (!q) return;
    pending.delete(m.id);
    m.error ? q.j(new Error(JSON.stringify(m.error))) : q.r(m.result);
  };
  const send = (method, params = {}) => new Promise((r, j) => {
    seq += 1;
    pending.set(seq, { r, j });
    ws.send(JSON.stringify({ id: seq, method, params }));
  });
  const ev = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) throw new Error(JSON.stringify(res.exceptionDetails).slice(0, 240));
    return res.result?.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: `${WEB}/invitation?__edit=1` });
  await sleep(9000);

  console.log('\n===== ③ 第 3 屏：钻石是否在圆心 =====');
  await ev('window.__INVITE_GOTO__(2)');
  await sleep(5200);
  const dia = await ev(`(() => {
    const box = document.querySelector('.circle-box');
    const img = box && box.querySelector('img');
    if (!box || !img) return { err: '没找到钻石圆' };
    // 冻住二次退场（shake/swing 旋转）再量，避免旋转后的 AABB 干扰读数
    box.setAttribute('data-frozen', '1');
    box.style.animation = 'none';
    const b = box.getBoundingClientRect();
    const i = img.getBoundingClientRect();
    return {
      dx: +((i.x + i.width / 2) - (b.x + b.width / 2)).toFixed(2),
      dy: +((i.y + i.height / 2) - (b.y + b.height / 2)).toFixed(2),
      boxW: Math.round(b.width),
      imgW: Math.round(i.width),
      imgH: Math.round(i.height),
      loaded: img.complete && img.naturalWidth > 0,
    };
  })()`);
  check('钻石与圆心的偏移 < 1.5px（左右 / 上下）',
    !dia?.err && Math.abs(dia.dx) < 1.5 && Math.abs(dia.dy) < 1.5,
    dia?.err || `dx=${dia.dx}px dy=${dia.dy}px（圆 ${dia.boxW}px / 图 ${dia.imgW}×${dia.imgH}）`);
  check('钻石图片真的加载出来了', dia?.loaded === true);

  // ★ 量完必须把 animation 还回去：`.inv-section .anim` 的基准 opacity 是 0，
  //   挂着 `animation: none` 截图会把钻石整块隐形（第一版就这么拍出了一张「没有钻石」的图）。
  await ev(`(() => {
    const box = document.querySelector('.circle-box');
    if (box) { box.style.animation = ''; box.removeAttribute('data-frozen'); }
    return true;
  })()`);
  await sleep(600);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(OUT, 'verify-classic-diamond.png'), Buffer.from(shot.data, 'base64'));

  console.log('\n===== ④ 逐屏浏览：照片全部同源加载 =====');
  for (const page of [1, 3, 4]) {
    await ev(`window.__INVITE_GOTO__(${page})`);
    await sleep(2200);
  }
  const imgs = await ev(`(() => {
    const rows = [];
    document.querySelectorAll('.inv-section').forEach((sec, i) => {
      sec.querySelectorAll('.full-bg').forEach((b) => {
        const m = (getComputedStyle(b).backgroundImage || '').match(/url\\("?([^")]+)"?\\)/);
        rows.push({ sec: i, kind: 'bg', url: m ? m[1] : '', abs: /^https?:/.test((m || ['', ''])[1] || '') });
      });
      sec.querySelectorAll('img').forEach((im) => rows.push({
        sec: i, kind: 'img', url: im.getAttribute('src') || '', ok: im.complete && im.naturalWidth > 0,
      }));
    });
    return rows;
  })()`);
  const bgs = (imgs || []).filter((r) => r.kind === 'bg');
  const broken = (imgs || []).filter((r) => r.kind === 'img' && !r.ok);
  // 背景图必须是站内相对路径（mediaUrl 的产出）；绝对地址只允许指向当前这个站点
  check('每张照片背景都是「同源地址」（不是 localhost:8899）',
    bgs.length > 0 && bgs.every((r) => r.url.startsWith('/') || r.url.startsWith(WEB)),
    `${bgs.length} 张，首张 ${bgs[0]?.url || '无'}`);
  check('所有 <img>（花字 / 钻石 / 人物 / 邀请函）都加载成功',
    broken.length === 0, broken.map((r) => r.url).join(', ') || `${(imgs || []).filter((r) => r.kind === 'img').length} 张全绿`);
  check('全程没有任何请求打到 localhost:8899', localhostHits.length === 0,
    localhostHits.slice(0, 3).join(' | ') || '0 次');
  check('图片请求无 4xx/5xx', !imgReqs.some((u) => String(u).startsWith('FAIL')),
    imgReqs.filter((u) => String(u).startsWith('FAIL')).slice(0, 3).join(' | ') || `${imgReqs.length} 个请求全 200`);

  await ev('window.__INVITE_GOTO__(4)');
  await sleep(2000);
  const shot2 = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(OUT, 'verify-classic-photo.png'), Buffer.from(shot2.data, 'base64'));

  /* -------------------------------------------------- ⑤ 编辑态草稿照片 */
  console.log('\n===== ⑤ 管理台预览：__draft 里的照片必须真的替换进画面 =====');
  /*
   * 管理台「照片」页签改一张就重载 iframe，把未保存的槽位以 __draft 传进来。
   * 静态模板的 invite-runtime.js 一直在读它；classic 之前**没读** ⇒
   * 「照片选好了，右边预览还是旧图」，看着就是「这个主题的图片不显示」。
   */
  const draftPair = [
    { n: 1, url: '/image/raw/9117' },
    { n: 2, url: '/image/raw/9109' },
  ];
  await send('Page.navigate', {
    url: `${WEB}/invitation?__edit=1&__draft=${encodeURIComponent(JSON.stringify(draftPair))}`,
  });
  await sleep(9000);
  const drafted = await ev(`(() => {
    const sec = document.querySelectorAll('.inv-section')[1];
    return [...sec.querySelectorAll('.full-bg')].map((b) => {
      // 不用正则：这段代码是**字符串**传给页面执行的，模板字面量会把 \\( 吃掉变成 '('
      return String(getComputedStyle(b).backgroundImage || '')
        .replace('url(', '').replace(')', '').replace(/["']/g, '');
    });
  })()`);
  check('__draft 里「槽位 1 / 槽位 2」的照片真的替换进了第 2 屏',
    (drafted || []).length >= 2
      && String(drafted[0]).endsWith('/image/raw/9117')
      && String(drafted[1]).endsWith('/image/raw/9109'),
    (drafted || []).join(' , '));
} finally {
  try { ws?.close(); } catch { /* 忽略 */ }
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}

console.log(`\n===== 结果：${pass} PASS / ${fail} FAIL =====`);
if (fail > 0) process.exitCode = 1;
