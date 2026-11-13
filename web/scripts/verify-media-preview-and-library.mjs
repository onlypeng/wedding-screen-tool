/**
 * 端到端验收：控制台预览弹窗 / 图片走带布局 / 图片列表缩略图 / 媒体库去大屏化。
 *
 * 四条断言，各自对应一个真实故障：
 *   1. **预览弹窗能显示图片、能播音乐与视频** —— 曾因 effect 清理里 `removeAttribute('src')`
 *      撞上 `reactStrictMode` 双跑，元素永久失去 src（元素在、readyState=0、连请求都不发）；
 *   2. **图片走带是「⏮ ⏸ ⏭ ⏹」一组** —— 停止不再单独摆到右边，与音乐/视频控制台一致；
 *   3. **列表位用缩略图** —— 原图可能 20MB+，直连会让图片列表半天出不来；
 *   4. **媒体库不再出现任何大屏入口** —— 只是文件管理。
 *
 * 用法：node web/scripts/verify-media-preview-and-library.mjs  （需 8899 后端 + 3000 前端）
 * 退出码：0 全通过；2 有失败
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9234;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '   ' + detail : ''}`);
  if (!ok) failures += 1;
};

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token');
  process.exit(2);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-ui-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

let ws = null;
try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* wait */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
    .find((t) => t.type === 'page').webSocketDebuggerUrl;
  ws = new WebSocket(wsUrl);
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
    const r = await send('Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(2500);
  await ev(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)})`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(6000);

  const clickTab = (label) =>
    ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === ${JSON.stringify(label)}); if (!b) return 'no-tab'; b.click(); return 'ok'; })()`);

  // ---------------- 一、大屏控制台 ----------------
  await clickTab('大屏控制');
  for (let i = 0; i < 40; i += 1) {
    if (await ev(`Boolean(document.querySelector('[data-card="image"]'))`)) break;
    await sleep(1000);
  }
  await sleep(3000);

  console.log('\n----- 1) 图片走带：⏮ ⏸ ⏭ ⏹ 是否同一组 -----');
  const transport = await ev(`
    (() => {
      const card = document.querySelector('[data-card="image"]');
      const stop = card.querySelector('[data-testid="photo-stop-btn"]');
      if (!stop) return { err: '没有停止按钮' };
      const group = stop.parentElement;
      const btns = [...group.querySelectorAll('button')];
      return {
        groupTag: group.tagName,
        groupClass: group.className,
        texts: btns.map((b) => b.textContent.trim()),
        titles: btns.map((b) => b.title),
      };
    })()
  `);
  const inSameGroup =
    transport && Array.isArray(transport.titles) &&
    ['上一张', '下一张'].every((t) => transport.titles.includes(t)) &&
    transport.texts.includes('⏹');
  check('⏮ ⏸ ⏭ ⏹ 在同一个按钮组里（停止不再单独靠右）', inSameGroup,
    JSON.stringify(transport?.titles ?? transport));

  console.log('\n----- 2) 列表位是否用缩略图 -----');
  const listSrc = await ev(`
    (() => {
      const card = document.querySelector('[data-card="image"]');
      const thumbs = [...card.querySelectorAll('[data-thumb-img]')].map((i) => i.getAttribute('src') || '');
      const items = [...card.querySelectorAll('[data-photo-item] img')].map((i) => i.getAttribute('src') || '');
      return { thumbs, items: items.slice(0, 4) };
    })()
  `);
  const allSrc = [...(listSrc?.thumbs ?? []), ...(listSrc?.items ?? [])];
  check('三联缩略用缩略图（/image/thumb）', (listSrc?.thumbs ?? []).length > 0 &&
    (listSrc?.thumbs ?? []).every((s) => s.includes('/image/thumb/')), JSON.stringify(listSrc?.thumbs));
  check('照片列表用缩略图（/image/thumb）', (listSrc?.items ?? []).length > 0 &&
    (listSrc?.items ?? []).every((s) => s.includes('/image/thumb/')), JSON.stringify(listSrc?.items));
  check('列表位没有直连原图', allSrc.every((s) => !s.includes('/image/raw/')), `共 ${allSrc.length} 个`);

  console.log('\n----- 3) 预览弹窗：图片 / 音乐 / 视频 -----');
  const openPreviewIn = async (card) => {
    const r = await ev(`
      (() => {
        const c = document.querySelector('[data-card="${card}"]');
        if (!c) return 'no-card';
        const b = [...c.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === '预览');
        if (!b) return 'no-preview-btn';
        b.click();
        return 'ok';
      })()
    `);
    if (r !== 'ok') return { err: r };
    await sleep(2500);
    return await ev(`
      (() => {
        const d = document.querySelector('[role="dialog"]');
        if (!d) return { err: '弹窗未出现' };
        const img = d.querySelector('img');
        const el = d.querySelector('audio, video');
        const out = { kind: el ? el.tagName : (img ? 'IMG' : 'NONE') };
        if (img) Object.assign(out, { imgW: img.naturalWidth, imgComplete: img.complete, imgSrcEnd: (img.getAttribute('src') || '').split('8899')[1] || '' });
        if (el) Object.assign(out, {
          src: (el.getAttribute('src') || '').split('8899')[1] || '(空)',
          readyState: el.readyState, networkState: el.networkState, paused: el.paused,
          currentTime: el.currentTime, mediaError: el.error ? el.error.code : null,
        });
        return out;
      })()
    `);
  };
  const closeDialog = async () => {
    await ev(`document.querySelector('[role="dialog"] button[aria-label="关闭"]')?.click()`);
    await sleep(600);
  };

  // 图片同样是轮询等（与音频同理）：控制台页面同时还有一批缩略图 + 预览 iframe 里的照片墙
  // 在请求，同源连接数有限，本机哪怕只读一次也可能读到「还在排队」的中间态。
  let imgPv = await openPreviewIn('image');
  for (let i = 0; i < 10 && !(imgPv && imgPv.imgW > 0); i += 1) {
    await sleep(1000);
    imgPv = await ev(`
      (() => { const img = document.querySelector('[role="dialog"] img');
        return img ? { kind: 'IMG', imgW: img.naturalWidth, imgComplete: img.complete,
                       imgSrcEnd: (img.getAttribute('src') || '').split('8899')[1] || '' } : { err: '弹窗未出现' }; })()
    `);
  }
  check('图片预览：弹窗里图片已加载（naturalWidth>0）',
    imgPv && imgPv.kind === 'IMG' && imgPv.imgW > 0, JSON.stringify(imgPv));
  check('图片预览用原图（不是缩略图）', imgPv?.imgSrcEnd?.includes('/image/raw/'), imgPv?.imgSrcEnd);
  await closeDialog();

  const audioPv = await openPreviewIn('music');
  check('音乐预览：弹窗里是 <audio> 且 src 指向 /media/raw', audioPv?.kind === 'AUDIO' &&
    String(audioPv?.src || '').includes('/media/raw/'), JSON.stringify(audioPv));
  // 轮询等它起播：控制台页面上同时还有一批缩略图在请求，同源连接数有限，
  // 预览的音频请求可能排在后面 —— 固定 sleep 会把这种「排队」误判成「播不了」。
  let audioLater = null;
  let audioWaited = 0;
  for (let i = 0; i < 12; i += 1) {
    audioLater = await ev(`
      (() => { const a = document.querySelector('[role="dialog"] audio');
        return a ? { currentTime: a.currentTime, paused: a.paused, readyState: a.readyState, networkState: a.networkState, mediaError: a.error ? a.error.code : null } : null; })()
    `);
    audioWaited = (i + 1);
    if (audioLater && (audioLater.readyState > 0 || audioLater.mediaError)) break;
    await sleep(1000);
  }
  check('音乐预览：元素拿到了源并开始缓冲（readyState>0）',
    Boolean(audioLater) && audioLater.readyState > 0,
    `${JSON.stringify(audioLater)}（等了 ${audioWaited}s）`);
  check('音乐预览：确实在播（未暂停 / 进度前进）',
    Boolean(audioLater) && (audioLater.paused === false || audioLater.currentTime > 0),
    JSON.stringify(audioLater));
  await closeDialog();

  const videoPv = await openPreviewIn('video');
  await sleep(2500);
  const videoLater = await ev(`
    (() => { const v = document.querySelector('[role="dialog"] video');
      return v ? { currentTime: v.currentTime, paused: v.paused, readyState: v.readyState } : null; })()
  `);
  check('视频预览：元素拿到了源并开始缓冲（readyState>0）',
    videoPv && videoPv.kind === 'VIDEO' && videoPv.readyState > 0,
    JSON.stringify(videoPv));
  check('视频预览：确实在播（未暂停 / 进度前进）',
    Boolean(videoLater) && (videoLater.paused === false || videoLater.currentTime > 0),
    JSON.stringify(videoLater));
  await closeDialog();

  // ---------------- 二、媒体库 ----------------
  console.log('\n----- 4) 媒体库是否已去大屏化 -----');
  await clickTab('媒体库');
  await sleep(5000);
  const libTexts = await ev(`
    (() => [...document.querySelectorAll('button')].map((b) => b.textContent.trim()))()
  `);
  const forbidden = ['加入大屏', '移出大屏', '设为邀请函音乐', '设为大屏音乐', '一键推送刷新大屏', '大屏可用', '大屏库'];
  const hits = forbidden.filter((t) => (libTexts ?? []).some((x) => x.includes(t)));
  check('媒体库里没有大屏相关按钮', hits.length === 0, hits.length ? `仍存在：${hits.join(' / ')}` : '');
  /*
   * 2026-11-14：工具条按钮改名了 —— 「新建分组 / 新建标签」→「设为分组 / 加标签」
   * （它们本来就是「应用到已勾选项」，不是「创建」；创建入口移到了下拉与管理弹窗里），
   * 另外多了一个「标签 · 分组」管理入口。判据同步更新，别让它因为改名假红。
   */
  const hasCore = ['＋ 上传', '批量管理', '设为分组', '加标签', '标签 · 分组'].filter((t) =>
    (libTexts ?? []).some((x) => x.includes(t)));
  check('媒体库保留了文件管理主操作', hasCore.length >= 3, hasCore.join(' / '));
  /*
   * 2026-11-13：这句话从「两行正文」收成了一行小字（布局优化），
   * 判据改成「两项关键词都在」——不绑死具体措辞，改文案不必每次改断言。
   */
  const paneText = await ev(`(() => { const t = document.body.innerText; return t.includes('文件本身') && t.includes('大屏控制'); })()`);
  check('媒体库有职责说明（引导去大屏控制设置）', paneText === true);
} catch (err) {
  check(`执行异常：${err instanceof Error ? err.message : err}`, false);
} finally {
  try { ws?.close(); } catch { /* 忽略 */ }
  killTree(edge.pid);
  await sleep(600);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* 忽略 */ }
}

console.log(`\n===== 结果：${failures === 0 ? '全部通过' : failures + ' 项失败'} =====`);
process.exit(failures === 0 ? 0 : 2);
