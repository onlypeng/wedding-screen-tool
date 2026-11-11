/**
 * 图片控制台「图片完整显示」验收（需 8899 后端 + 3000 前端）。
 *
 * <p>为什么要单独钉这一条：控制台里的三联位与照片列表格，作用是<b>让操作者认出是哪张图</b>。
 * 一旦用 {@code object-cover}（铺满裁切），竖图的头、横图的两侧会被切掉 ——
 * 现场挑图时看起来「每张都差不多」，等到大屏放出来才发现选错了。
 * 这类改动在代码评审里极易被当成纯样式调整放过去，所以交给脚本守着。
 *
 * <p><b>判据为什么只看 {@code object-fit}</b>（不测渲染后的缩放比）：
 * `getComputedStyle` 的结果由样式表决定，不随加载进度 / 动画帧变化 ——
 * 反过来，用 `naturalWidth` 去反算绘制区域会因为图片还没解码完而随机红。
 * 因此这里把「样式是 contain」和「图真的加载出来了」拆成两条独立断言，
 * 各自稳定，合起来又能覆盖「改了样式但图是裂的」这种假绿。
 *
 * 用法：node web/scripts/verify-image-contain.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9264;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
/** 看门狗：卡死就自杀，绝不留孤儿 Edge（TaskStop 硬杀会留进程） */
const WATCHDOG_MS = 150000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

const watchdog = setTimeout(() => {
  console.log('\n✗ 看门狗超时，强制退出');
  spawnSync('taskkill', ['/pid', String(process.pid), '/T', '/F'], { stdio: 'ignore' });
  process.exit(3);
}, WATCHDOG_MS);
watchdog.unref?.();

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-imgfit-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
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
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', {
      expression: expr, awaitPromise: true, returnByValue: true, userGesture: true,
    }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  await send('Emulation.setDeviceMetricsOverride',
    { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(3000);
  await ev(`(() => { const b = document.querySelector('aside button[data-tab="screen"]'); if (b) b.click(); return 1; })()`);
  await sleep(4500);

  // 等待 STW三联位渲染：dev server 的首编译可能要几十秒，固定 sleep 会随机假红
  let ready = false;
  for (let i = 0; i < 60; i += 1) {
    const n = await ev(`(() => document.querySelectorAll('[data-card="image"] [data-thumb-img]').length)()`);
    if (typeof n === 'number' && n > 0) { ready = true; break; }
    await sleep(1000);
  }
  if (!ready) console.log('  ⚠ 图片卡里的三联位始终没渲染出来（前端还在编译？）');

  // 再等三张都加载完：next 是预取位，src 写进去时还在下载 ——
  // 库里躺着 21MB 的 PNG（id=49），它的 thumb 首次生成要数秒，
  // 渲染一出来就探 naturalWidth 会随机红（2026-10-22 实测咬过一次）。
  // 裂图时浏览器也会把 complete 置 true（naturalWidth=0），这个等待不会把裂图拖成超时。
  for (let i = 0; i < 40; i += 1) {
    const n = await ev(`(() => {
      const imgs = [...document.querySelectorAll('[data-card="image"] [data-thumb-img]')];
      return imgs.length > 0 && imgs.every((im) => im.complete && im.naturalWidth > 0) ? imgs.length : 0;
    })()`);
    if (typeof n === 'number' && n > 0) break;
    await sleep(500);
  }

  console.log('\n============ ① 三联位（上一张 / 当前 / 下一张）============');
  const th = await ev(`(() => {
    const imgs = [...document.querySelectorAll('[data-card="image"] [data-thumb-img]')];
    return imgs.map((im) => {
      const raw = im.getAttribute('src') || '';
      return {
        role: im.dataset.thumbImg,
        fit: getComputedStyle(im).objectFit,
        loaded: im.complete && im.naturalWidth > 0,
        // 不看 rect / clientWidth 差值：父格子有 border-2 + aspect-video，
        // 「是否铺满盒子的某一维」受盒模型细节影响，一改边框粗细就假红。
        // 真正会伤到现场的是另一个：**用了原图而不是缩略图** ——
        // 库里有 21MB 的 PNG，三联位一旦直连 /image/raw 就会迟迟出不来。
        usesThumb: raw.indexOf('/image/thumb/') >= 0,
        srcTail: raw.split('?')[0].slice(-26),
      };
    });
  })()`);
  const rows = Array.isArray(th) ? th : [];
  check('三联位至少有一张照片', rows.length > 0, `${rows.length} 张`);
  rows.forEach((t) => {
    check(`${t.role} 完整显示（object-fit: contain）`, t.fit === 'contain', t.fit);
    check(`${t.role} 图真的加载出来了`, t.loaded === true);
    check(`${t.role} 用缩略图而非原图（大图会让三联位迟迟不出图）`, t.usesThumb === true, t.srcTail);
  });

  console.log('\n============ ② 照片列表格（媒体库里的都列出来）============');
  const cells = await ev(`(() => {
    const imgs = [...document.querySelectorAll('[data-card="image"] [data-photo-item] img')];
    return {
      total: imgs.length,
      fits: [...new Set(imgs.map((im) => getComputedStyle(im).objectFit))],
      withSrc: imgs.filter((im) => (im.getAttribute('src') || '').length > 0).length,
      thumbs: imgs.filter((im) => (im.getAttribute('src') || '').indexOf('/image/thumb/') >= 0).length,
    };
  })()`);
  check('列表里有照片格子', (cells?.total ?? 0) > 0, `${cells?.total ?? 0} 格`);
  check('列表格一律 contain（不裁切）',
    !!cells && cells.fits.length === 1 && cells.fits[0] === 'contain',
    (cells?.fits || []).join('/'));
  // 不断言「都已加载」：列表是懒加载的，视口外的格子天然 complete=false，
  // 等它加载完再断言会让脚本随机假红（正是「别读运行时状态」那类坑）。
  check('每个格子都有图源且走缩略图',
    !!cells && cells.withSrc === cells.total && cells.thumbs === cells.total,
    `有 src ${cells?.withSrc}/${cells?.total} · 缩略图 ${cells?.thumbs}/${cells?.total}`);

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
  console.log(fail === 0 ? 'RESULT: PASS' : 'RESULT: FAIL');
} catch (e) {
  console.log('脚本异常：', e?.message || e);
  fail += 1;
} finally {
  killTree(edge.pid);
  clearTimeout(watchdog);
}
process.exit(fail === 0 ? 0 : 1);
