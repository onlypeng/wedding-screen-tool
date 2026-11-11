/**
 * 验收：照片墙（大屏端渲染） + 图片控制台照片列表（手机 / 桌面列数与按钮占位）
 *
 * 覆盖两个 2026-11-05 的实际缺陷：
 *   [A] 大屏「图片显示不正常」
 *       A1 `--frame-w/--frame-h` 必须真的写进 `.screen-carousel`（相框底色 / 胶片齿孔 /
 *          杂志金线全按它算尺寸；为空串时那几套模板的相框整块消失，0×0 且零报错）。
 *          根因是首图未解码时量到 0 就放弃了，而之后没有任何触发器。
 *       A2 当前张必须真的解码完成（complete && naturalWidth > 0）且可见。
 *       A3 当前张拿 `fetchpriority="high"`（25 张同时排队时，当前张要插队）。
 *   [B] 图片控制台照片列表
 *       B1 手机（390）3 列、桌面（1600）5 列 —— 列数按**卡片宽度**走容器查询。
 *       B2 每格底部 ▶👁🗑 不许溢出（scrollWidth <= clientWidth），手机曾溢出 3px、🗑 被切。
 *       B3 手机每格 ≥ 90px（59px 时按钮条要占掉 42% 的画面）。
 *
 * 只读：不改任何业务配置（不切模板、不动图片墙）。
 * 用法：node web/scripts/verify-photo-wall-layout.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

/**
 * ★ 必须用**非 localhost** 的地址打开页面（2026-11-06 血的教训）。
 *
 * `toViewerHost()` 命中 `localhost / 127.0.0.1` 时会**提前返回、直连 8899**，
 * 于是 `/image/screen-list`（同源相对路径）根本走不到 `next.config.mjs` 的 rewrites。
 * 用 127.0.0.1 跑验收就永远绿 —— 而现场（局域网 IP / 域名）那两条 rewrite 一旦漏登记，
 * 列表请求变 404 HTML、`images` 为空、大屏上一张照片都没有。
 * 这里默认取本机第一块非内部 IPv4，让断言跑在**宾客/现场真正走的那条链路**上。
 */
const LAN_IP = (() => {
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const item of list ?? []) {
      if (item.family === 'IPv4' && !item.internal) return item.address;
    }
  }
  return null;
})();

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || (LAN_IP ? `http://${LAN_IP}:3000` : 'http://127.0.0.1:3000');
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9340);
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

let pass = 0;
let fail = 0;
const results = [];
const ok = (name, detail) => { pass += 1; results.push(['PASS', name, detail ?? '']); };
const bad = (name, detail) => { fail += 1; results.push(['FAIL', name, detail ?? '']); };
const check = (cond, name, detail) => (cond ? ok(name, detail) : bad(name, detail));

// ---------- 看门狗：到点必须杀干净（硬杀会留孤儿 Edge） ----------
const profile = mkdtempSync(path.join(tmpdir(), 'edge-vpw-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
let closed = false;
function shutdown(code) {
  if (!closed) { closed = true; killTree(edge.pid); }
  process.exit(code);
}
const watchdog = setTimeout(() => {
  console.log('WATCHDOG  超时退出');
  shutdown(3);
}, 180000);

async function targetUrl() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const p = list.find((t) => t.type === 'page');
      if (p) return p.webSocketDebuggerUrl;
    } catch { /* 还没起来 */ }
    await sleep(200);
  }
  throw new Error('拿不到 CDP 目标');
}

const ws = new WebSocket(await targetUrl());
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  const p = pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result);
};
const send = (method, params = {}, sessionId) => new Promise((res, rej) => {
  seq += 1;
  pending.set(seq, { res, rej });
  ws.send(JSON.stringify({ id: seq, method, params, ...(sessionId ? { sessionId } : {}) }));
});
const evalJs = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'evaluate failed');
  return r.result?.value;
};
/** 轮询到 predicate 为真（别用固定 sleep 等页面） */
async function waitFor(expression, tries = 60) {
  for (let i = 0; i < tries; i += 1) {
    const v = await evalJs(expression);
    if (v) return v;
    await sleep(300);
  }
  return null;
}

await send('Page.enable');
await send('Runtime.enable');
console.log(`（前端地址：${WEB} —— 非 localhost 才会走 rewrites 同源转发）`);

// ============================ [A] 大屏端 ============================
await send('Emulation.setDeviceMetricsOverride', {
  width: 1600, height: 900, deviceScaleFactor: 1, mobile: false,
});
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
await send('Page.navigate', { url: `${WEB}/screen` });

const carouselReady = await waitFor(`(() => {
  const r = document.querySelector('.screen-carousel');
  if (!r || !r.querySelector('.carousel-slide.active .carousel-img')) return null;
  return { slides: r.querySelectorAll('.carousel-slide').length };
})()`);
check(Boolean(carouselReady), 'A0 大屏照片墙渲染出当前张',
  carouselReady ? `${carouselReady.slides} 张（列表取数走同源转发）` : '没有任何 slide ⇒ 列表接口没拿到数据');

// A2 当前张真的解码完成（大屏「一片星空没有照片」的判定）
const decoded = await waitFor(`(() => {
  const el = document.querySelector('.screen-carousel .carousel-slide.active .carousel-img');
  if (!el) return null;
  if (!(el.complete && el.naturalWidth > 0)) return null;
  const s = getComputedStyle(el);
  const box = el.getBoundingClientRect();
  return { nw: el.naturalWidth, nh: el.naturalHeight, opacity: s.opacity, w: Math.round(box.width), h: Math.round(box.height) };
})()`, 80);
check(Boolean(decoded), 'A2 当前张解码完成', decoded ? `${decoded.nw}x${decoded.nh}` : '超时仍未解码');
if (decoded) {
  check(decoded.w > 200 && decoded.h > 200, 'A2b 当前张有实际绘制尺寸', `${decoded.w}x${decoded.h}`);
  check(Number(decoded.opacity) > 0.5, 'A2c 当前张可见（opacity > 0.5）', decoded.opacity);
}

// A1 相框尺寸变量：给 5 秒（首图解码 + 最多 120ms 一次的重试）后仍然为空 = 回归
const frameVars = await waitFor(`(() => {
  const r = document.querySelector('.screen-carousel');
  if (!r) return null;
  const w = r.style.getPropertyValue('--frame-w');
  const h = r.style.getPropertyValue('--frame-h');
  return w && h ? { w, h } : null;
})()`, 40);
check(Boolean(frameVars), 'A1 --frame-w / --frame-h 已写入', frameVars ? `${frameVars.w} × ${frameVars.h}` : '仍为空串（相框底色会 0×0）');

// 相框底色层必须拿到非零尺寸（gold/neon/vintage/magazine/film 的可见性靠它）
const bgBox = await evalJs(`(() => {
  const bg = document.querySelector('.screen-carousel .carousel-slide.active .carousel-card-bg');
  if (!bg) return null;
  const b = bg.getBoundingClientRect();
  return { w: Math.round(b.width), h: Math.round(b.height) };
})()`);
if (bgBox) check(bgBox.w > 0 && bgBox.h > 0, 'A1b 相框底色层尺寸非零', `${bgBox.w}×${bgBox.h}`);

// A3 当前张插队下载
const prio = await evalJs(`(() => {
  const act = document.querySelector('.screen-carousel .carousel-slide.active .carousel-img');
  const other = [...document.querySelectorAll('.screen-carousel .carousel-img')].find((el) => el !== act);
  return { active: act ? act.getAttribute('fetchpriority') : null, other: other ? other.getAttribute('fetchpriority') : null };
})()`);
check(prio?.active === 'high', 'A3 当前张 fetchpriority=high', String(prio?.active));
check(prio?.other === 'low', 'A3b 其余张 fetchpriority=low', String(prio?.other));

// 相框「紧贴照片」：底色只比照片大 2 × 环厚（shadow 模板环厚 0 ⇒ 等宽等高）
// 并排两张时底色要罩住**两张 + 中间缝**（2026-11-06），所以按合计宽度比
const tight = await evalJs(`(() => {
  const act = document.querySelector('.screen-carousel .carousel-slide.active');
  if (!act) return null;
  const frame = act.querySelector('.carousel-frame');
  const imgs = [...act.querySelectorAll('.carousel-img')];
  const bg = act.querySelector('.carousel-card-bg');
  if (!frame || !imgs.length || !bg) return null;
  const gap = parseFloat(getComputedStyle(frame).columnGap) || 0;
  const iw = imgs.reduce((s, i) => s + i.getBoundingClientRect().width, 0) + gap * (imgs.length - 1);
  return {
    iw: Math.round(iw),
    bw: Math.round(bg.getBoundingClientRect().width),
    n: imgs.length,
  };
})()`);
if (tight) {
  const diff = Math.abs(tight.bw - tight.iw);
  check(diff <= 80, 'A1c 相框底色贴合照片（差值 ≤ 80px）',
    `${tight.n} 张合计 ${tight.iw} / 底色 ${tight.bw}`);
}

// ============================ [B] 图片控制台 ============================
const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) {
  bad('B0 拿到管理员 token', '登录失败，跳过管理台部分');
} else {
  await send('Page.navigate', { url: `${WEB}/invitation` });
  await sleep(1200);
  await evalJs(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); 'ok'`);
  await send('Page.navigate', { url: `${WEB}/admin` });

  const tabOk = await waitFor(`(() => {
    const b = document.querySelector('[data-tab="screen"]');
    if (!b) return false;
    b.click();
    return true;
  })()`);
  check(Boolean(tabOk), 'B0 进入大屏控制 Tab');

  await waitFor(`!!document.querySelector('[data-testid="photo-wall-list"]')`, 80);

  /** 采样照片列表：列数 / 每格尺寸 / 按钮条是否溢出 */
  const listProbe = `(() => {
    const list = document.querySelector('[data-testid="photo-wall-list"]');
    if (!list) return { error: 'no list' };
    const cells = [...list.children];
    if (!cells.length) return { error: 'empty list' };
    const cols = getComputedStyle(list).gridTemplateColumns.split(' ').length;
    const cell = cells[0].getBoundingClientRect();
    const bars = cells.map((c) => c.querySelector('div.absolute.inset-x-0.bottom-0')).filter(Boolean);
    const overflows = bars.map((b) => b.scrollWidth - b.clientWidth);
    const btnW = bars[0] ? [...bars[0].querySelectorAll('button')].map((b) => Math.round(b.getBoundingClientRect().width)) : [];
    return {
      cols,
      cellW: Math.round(cell.width),
      barH: bars[0] ? Math.round(bars[0].getBoundingClientRect().height) : 0,
      maxOverflow: Math.max(...overflows),
      btnW,
      count: cells.length,
    };
  })()`;

  for (const [tag, w, h, mobile, wantCols, minCell] of [
    ['手机 390', 390, 844, true, 3, 90],
    ['桌面 1600', 1600, 1000, false, 5, 60],
  ]) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: w, height: h, deviceScaleFactor: 1, mobile, screenWidth: w, screenHeight: h,
    });
    // 视口变化后重新布局需要一帧以上；轮询到列数稳定
    let info = null;
    for (let i = 0; i < 20; i += 1) {
      await sleep(300);
      info = await evalJs(listProbe);
      if (info && info.cols === wantCols) break;
    }
    check(info && !info.error, `B1[${tag}] 照片列表可采样`, info?.error);
    if (!info || info.error) continue;
    check(info.cols === wantCols, `B1[${tag}] 列数 = ${wantCols}`, String(info.cols));
    check(info.maxOverflow <= 0, `B2[${tag}] 按钮条不溢出`, `maxOverflow=${info.maxOverflow}px`);
    check(info.cellW >= minCell, `B3[${tag}] 每格宽度 ≥ ${minCell}`, `${info.cellW}px`);
    check(info.btnW.length === 3 && Math.max(...info.btnW) - Math.min(...info.btnW) <= 1, `B4[${tag}] 三个按钮等宽`, info.btnW.join('/'));
    check(info.barH <= 28, `B5[${tag}] 按钮条高度 ≤ 28px（不遮挡照片）`, `${info.barH}px`);
  }

  /*
   * B6 容器查询的「containing block」陷阱：`.console-photo-list` 上的
   * `container-type: inline-size` 会带 layout containment。只要它被挂到整张卡上，
   * 卡片里那三个 `position: fixed` 且**没有 portal** 的 Modal 就会被关进卡片里。
   * 这条断言就是「弹窗仍然铺满视口」——挂错层立刻变红。
   */
  await send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 1, mobile: true, screenWidth: 390, screenHeight: 844,
  });
  await sleep(800);
  const opened = await evalJs(`(() => {
    const card = document.querySelector('[data-card="image"]');
    if (!card) return false;
    const btn = [...card.querySelectorAll('button')].find((b) => (b.textContent || '').indexOf('导入图片') >= 0);
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  check(Boolean(opened), 'B6 打开「导入图片」弹窗');
  const dialog = await waitFor(`(() => {
    const d = document.querySelector('[role="dialog"]');
    if (!d) return null;
    const r = d.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), top: Math.round(r.top), left: Math.round(r.left) };
  })()`, 30);
  if (dialog) {
    check(dialog.w >= 380 && dialog.h >= 800, 'B7 弹窗铺满视口（没被 container-type 关进卡片）',
      `${dialog.w}×${dialog.h} @ ${dialog.left},${dialog.top}`);
  } else {
    bad('B7 弹窗铺满视口（没被 container-type 关进卡片）', '弹窗没出现');
  }
  // 收摊：点遮罩关掉，别把弹窗留给下一个脚本
  await evalJs(`(() => { const d = document.querySelector('[role="dialog"]'); if (d) d.click(); return 'ok'; })()`);
  await sleep(400);

  /*
   * ---- C. 并排功能删干净了（2026-11-07）----
   *
   * 「舞台宽 + 照片窄时自动并排两张」要求每块屏按自己的几何算出「一格几张」，
   * 再由服务端按它跳步 —— 多块不同尺寸的屏在线时，谁报的都只是它自己那一块的几何，
   * 服务端只能采信最后一条 ⇒ 推进节拍跟任何一块屏都对不齐（用户：进度冲突）。已整套删除。
   *
   * 这条守住「不留半套」：窄照片不并排、控制台不再说「并排」、⏭ 只跳一张。
   */
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false, screenWidth: 1600, screenHeight: 1000,
  });
  await sleep(1200);

  const adminPost = (p) => fetch(`${API}/admin/api/screen/${p}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  });
  const wall = await (await fetch(`${API}/admin/api/image/screen-list`, { headers: { Authorization: `Bearer ${token}` } })).json();
  const wallTotal = (wall.data || []).length;
  await adminPost('photo-ctrl?action=pause');
  await adminPost('photo-jump?index=2');
  await sleep(3000);

  /** 读控制台与预览窗里的「一格几张」痕迹 */
  const READ_SPAN = `(() => {
    const frame = document.querySelector('iframe');
    let pairAttr = null;
    let imgs = null;
    try {
      const doc = frame && frame.contentDocument;
      const el = doc && doc.querySelector('.screen-carousel .carousel-slide.active .carousel-frame');
      pairAttr = el ? el.getAttribute('data-pair') : null;
      imgs = el ? el.querySelectorAll('.carousel-img').length : null;
    } catch { pairAttr = 'x-origin'; }
    return {
      pairAttr, imgs,
      badge: document.querySelector('[data-testid="photo-span-badge"]')
        ? document.querySelector('[data-testid="photo-span-badge"]').textContent.trim()
        : null,
      counter: (document.querySelector('[data-testid="photo-counter"]')?.textContent || '').trim(),
      mate: document.querySelectorAll('[data-photo-item] .bg-sky-600').length,
    };
  })()`;

  // 等控制台对齐到第 3 张（服务端 index=2），再采样；半拍延迟会读到上一次跳转的计数
  let cur = null;
  for (let i = 0; i < 40; i += 1) {
    await sleep(400);
    cur = await evalJs(READ_SPAN);
    if ((cur?.counter || '').startsWith('3 /')) break;
  }
  check(cur?.imgs === 1, 'C1 窄照片在预览窗里也只有 1 张（并排已删除）', `imgs=${cur?.imgs}`);
  check(!cur?.pairAttr, 'C2 相框上没有 data-pair 属性', String(cur?.pairAttr));
  check(!cur?.badge, 'C3 控制台没有「并排 ×2」徽标', String(cur?.badge));
  check(/^\d+\s*\/\s*\d+$/.test(cur?.counter || ''), 'C4 计数是单张格式（N / M）', String(cur?.counter));
  check(cur?.mate === 0, 'C5 列表里没有「并排」角标', `角标数=${cur?.mate}`);

  /*
   * C6 ⏭ 必须只跳一张。
   * 并排时代这里要 +2；现在 `±span` 已回退成 `±1`，跳两张就是「漏了一张没看」。
   */
  const beforeCounter = cur?.counter || '';
  const m0 = /^(\d+)\s*\/\s*(\d+)$/.exec(beforeCounter);
  await evalJs(`(() => {
    const card = document.querySelector('[data-card="image"]');
    const btns = [...(card ? card.querySelectorAll('button') : [])]
      .filter((b) => (b.textContent || '').includes('⏭'));
    if (btns[0]) btns[0].click();
    return btns.length;
  })()`);
  let afterCounter = beforeCounter;
  for (let i = 0; i < 20; i += 1) {
    await sleep(300);
    afterCounter = await evalJs(`(document.querySelector('[data-testid="photo-counter"]')?.textContent || '').trim()`);
    if (afterCounter !== beforeCounter) break;
  }
  const m1 = /^(\d+)\s*\/\s*(\d+)$/.exec(afterCounter || '');
  check(Boolean(m0 && m1) && Number(m1[1]) === (Number(m0[1]) % wallTotal) + 1,
    'C6 控制台 ⏭ 只跳一张（+1，不是 +2）', `${beforeCounter} → ${afterCounter}`);
  console.log(`  （窄图 counter=${cur?.counter} · 跳一张后 ${afterCounter} · 共 ${wallTotal} 张）`);

  // 收摊：恢复自动轮播（脚本不能把现场留在暂停态）
  await adminPost('photo-ctrl?action=resume');
}

clearTimeout(watchdog);
const width = Math.max(...results.map((r) => r[1].length)) + 2;
for (const [state, name, detail] of results) {
  console.log(`${state === 'PASS' ? 'PASS' : 'FAIL'}  ${name.padEnd(width)}${detail}`);
}
console.log(`\n通过 ${pass} / 失败 ${fail}（共 ${pass + fail}）`);
ws.close();
shutdown(fail ? 1 : 0);
