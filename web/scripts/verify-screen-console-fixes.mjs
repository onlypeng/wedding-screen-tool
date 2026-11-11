/**
 * 端到端验收：本轮六项改动。
 *
 *   ① 预览静音「首次打开就生效」—— 之前靠 iframe load 时 postMessage，子页监听器还没注册，
 *      消息直接丢；现在地址带 pvMuted + 子页 hello 握手；
 *   ② 图片控制台的照片列表不再上下重叠（行高 max-content）；
 *   ③ 视频控制台显示首帧 + 有进度条；
 *   ④ 音乐 / 视频控制台的音量开关只剩一个图标，放在音量条左侧；
 *   ⑤ 现场快捷卡按现场操作顺序重排；
 *   ⑥ 环节 / 仪式设置：五个设置项（音乐/视频/图片/背景/公告）×（开始时 / 结束时），
 *      开始侧「选择资源…」展开二级列表（多选 + 循环 / 公告常驻与时长 / 背景样式）；
 *      图片「整墙替换」，仪式默认「恢复仪式前」。
 *   ⑦ 三处「导入 …」按钮文案与样式统一；视频播放选项弹窗两列紧凑布局。
 *
 * 用法：node web/scripts/verify-screen-console-fixes.mjs   （需 8899 后端 + 3000 前端）
 * 退出码：0 全通过；2 有失败
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9236;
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
const auth = { Authorization: `Bearer ${token}` };
const getJson = async (p) => (await fetch(`${API}${p}`, { headers: auth })).json();
const post = async (p, body) =>
  (
    await fetch(`${API}${p}`, {
      method: 'POST',
      headers: body ? { ...auth, 'Content-Type': 'application/json' } : auth,
      body: body ? JSON.stringify(body) : undefined,
    })
  ).json();

/** 照片墙当前张数（进大屏的照片） */
const wallCount = async () => {
  const res = await (await fetch(`${API}/image/list`)).json();
  return (res.data ?? []).filter((x) => x.screenEnabled).length;
};

const profile = mkdtempSync(path.join(tmpdir(), 'edge-fix-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

// 现场状态的存档（验收过程中会改，末尾还原）
const originalCeremony = (await getJson('/admin/api/cue/list'))?.data?.cue?.ceremony ?? null;
const originalWall = await wallCount();
/*
 * 歌单也要存档：这条链路上会打开「导入歌曲」弹窗（哪怕只是读按钮文案 / 试勾选），
 * 只要有一次误确认，用户的歌单里就会多出几首测试曲。以前没存，跑完没人发现。
 */
const originalPlaylist = (await getJson('/admin/api/setting/public'))?.data?.config?.screen?.musicPlaylist ?? [];
let pushedVideo = false;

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
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
    writeFileSync(name, Buffer.from(r.data, 'base64'));
  };

  // ---------------- 打开后台（先写好登录态与「预览静音已开」的记忆） ----------------
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(3500);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)});
                     localStorage.setItem('wedding-admin-pv-muted', '1'); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(9000);
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return 1; })()`);
  for (let i = 0; i < 40; i += 1) {
    if (await ev(`Boolean(document.querySelector('[data-card="quick"]'))`)) break;
    await sleep(800);
  }
  await sleep(3500);

  // ---------------- ① 预览静音：首次打开就生效 ----------------
  console.log('\n----- ① 预览静音（首次打开） -----');
  for (let i = 0; i < 30; i += 1) {
    if (await ev(`(() => { const f = document.querySelector('[data-preview-frame]');
      return Boolean(f && f.contentDocument && f.contentDocument.querySelector('audio')); })()`)) break;
    await sleep(1000);
  }
  /*
   * ★ 「audio 元素出现」≠「静音已经落到元素上」。
   * 大屏页的静音是 `useEffect(applyGate)` 里写的，比元素挂载晚一拍；
   * 早先这里拿到元素就立刻读 `audio.muted`，于是「已设静音」这条会随机读到
   * 首帧的 false（2026-10-28 实测：元素在、readyState=0、muted=false，而手工探针
   * 等 6s 后读同一 iframe 是 true）。改成轮询到 true（最多 15s）再取值：
   * 真回归会等满 15s 仍是 false，照样红；只是不再被这一拍时序骗。
   */
  const readMute = `(() => {
      const f = document.querySelector('[data-preview-frame]');
      if (!f) return { err: '没有预览 iframe' };
      const doc = f.contentDocument;
      const audio = doc ? doc.querySelector('audio') : null;
      return {
        src: f.getAttribute('src'),
        hasAudio: Boolean(audio),
        muted: audio ? audio.muted : null,
        paused: audio ? audio.paused : null,
        readyState: audio ? audio.readyState : null,
      };
    })()`;
  for (let i = 0; i < 30; i += 1) {
    const s = await ev(readMute);
    if (s && s.muted === true) break;
    await sleep(500);
  }
  const muteState = await ev(readMute);
  check('预览 iframe 地址带上初始静音态（pvMuted=1）',
    typeof muteState?.src === 'string' && muteState.src.includes('pvMuted=1'), muteState?.src ?? JSON.stringify(muteState));
  check('已设的静音在首次打开时就落到大屏页的 <audio> 上（不再等一次 postMessage）',
    muteState?.hasAudio === true && muteState?.muted === true, JSON.stringify(muteState));

  // 反向：点「预览声音」应真的解除静音（证明 postMessage 通道仍然有效）
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('预览静音')); if (b) b.click(); return 1; })()`);
  await sleep(2500);
  const afterUnmute = await ev(`
    (() => { const f = document.querySelector('[data-preview-frame]');
      const a = f && f.contentDocument ? f.contentDocument.querySelector('audio') : null;
      return a ? { muted: a.muted } : { err: 'no audio' }; })()
  `);
  check('点「预览声音」后大屏页的 <audio> 真的解除静音（消息通道未坏）',
    afterUnmute?.muted === false, JSON.stringify(afterUnmute));
  // 还原成静音，避免后面验收时预览出声
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => (x.textContent || '').includes('预览声音')); if (b) b.click(); return 1; })()`);
  await sleep(1200);

  // ---------------- ② 照片列表不再上下重叠 ----------------
  console.log('\n----- ② 图片控制台照片列表 -----');
  const grid = await ev(`
    (() => {
      const list = document.querySelector('[data-testid="photo-wall-list"]');
      if (!list) return { err: '没有照片列表' };
      const items = [...list.querySelectorAll('[data-photo-item]')];
      const ys = items.map((e) => Math.round(e.getBoundingClientRect().y));
      const cellH = Math.round(items[0].getBoundingClientRect().height);
      const uniq = [...new Set(ys)];
      return { rows: uniq.length, rowPitch: uniq.length > 1 ? uniq[1] - uniq[0] : null,
               cellH, items: items.length, gridAutoRows: getComputedStyle(list).gridAutoRows };
    })()
  `);
  check('照片列表行距 ≥ 单元格高度（不再上下重叠）',
    grid && grid.rowPitch !== null && grid.rowPitch >= grid.cellH, JSON.stringify(grid));

  // ---------------- ③ 视频控制台：首帧 + 进度条 ----------------
  console.log('\n----- ③ 视频控制台（首帧 / 进度条） -----');
  for (let i = 0; i < 20; i += 1) {
    // 缩略是「拍下来的首帧图」，不再是 <video>（见 VideoThumb：页面上不留 video）
    if (await ev(`Boolean(document.querySelector('[data-video-item] [data-video-thumb-state="poster"]'))`)) break;
    await sleep(1000);
  }
  const thumb = await ev(`
    (() => {
      const items = [...document.querySelectorAll('[data-video-item]')];
      if (!items.length) return { err: '没有视频格子' };
      const wraps = items.map((it) => it.querySelector('[data-video-thumb]')).filter(Boolean);
      const imgs = wraps
        .map((w) => w.querySelector('img[data-video-poster]'))
        .filter((img) => Boolean(img && img.complete && img.naturalWidth > 0));
      return {
        items: items.length,
        thumbs: wraps.length,
        states: wraps.map((w) => w.getAttribute('data-video-thumb-state')),
        posters: imgs.length,
        posterW: imgs.length ? imgs[0].naturalWidth : 0,
        videos: document.querySelectorAll('[data-video-item] video').length,
        frag: wraps.some((w) => {
          const img = w.querySelector('img[data-video-poster]');
          return img ? String(img.getAttribute('src') || '').includes('#t=') : false;
        }),
      };
    })()
  `);
  /*
   * 2026-11-08 第三版起，缩略**不再是页面里的 <video>**：临时造离屏 video 拍下首帧
   * → `toDataURL` → 立刻 pause/摘 src/移除，React 只渲染 <img>。
   * 原因是鸿蒙 ArkWeb 无视 `preload`/`pause` 自己起播、还会带出系统播放器浮窗挡住操作面板。
   * 所以判据变成：拿到的是一张**有像素的首帧图**，且格子里没有任何可播的 video。
   */
  /*
   * 判据只钉「这条链路的结构」，不钉「这段视频能不能解码」：
   * 库里存在本机没有解码器的片子（实测两段 HEVC），它们只会停在 🎬 占位；
   * 「能解码的一定出图」由 verify-video-no-autoplay 用库里可解码的那几段钉住。
   * 这里要的是：格子里的缩略已从「取帧中」落到终态（poster|failed）、**没有任何可播 video**、没有 #t=。
   */
  check('选片格子渲染视频首帧（静态图，格子里没有 video）',
    Boolean(thumb) && thumb.thumbs > 0 && thumb.videos === 0 && thumb.frag === false
      && thumb.states.every((st) => st === 'poster' || st === 'failed'),
    JSON.stringify(thumb));

  // 进度条：推一段视频后应出现可拖拽进度条
  const videoMeta = { url: '/media/raw/44.mp4', name: '婚礼开场-测试.mp4' };
  await post('/admin/api/screen/video?url=%2Fmedia%2Fraw%2F44.mp4&mode=full&name=' + encodeURIComponent(videoMeta.name));
  pushedVideo = true;
  let progress = null;
  for (let i = 0; i < 20; i += 1) {
    progress = await ev(`
      (() => {
        const el = document.querySelector('[data-testid="video-progress"]');
        return el ? { max: el.max, value: el.value, tag: el.tagName } : null;
      })()
    `);
    if (progress) break;
    await sleep(1000);
  }
  check('推流后视频控制台出现进度条（可拖拽的 range）',
    Boolean(progress) && progress.tag === 'INPUT' && Number(progress.max) > 1, JSON.stringify(progress));

  // ---------------- ④ 音量只剩图标 ----------------
  console.log('\n----- ④ 音量开关只剩图标 -----');
  const musicVol = await ev(`
    (() => {
      const card = document.querySelector('[data-card="music"]');
      if (!card) return { err: '没有音乐卡' };
      const btn = card.querySelector('[data-testid="music-mute-btn"]');
      // 注意：卡片里有两条 range（进度条 + 音量条），必须取「和图标同一行」的那条
      const range = btn ? btn.parentElement.querySelector('input[type=range]') : null;
      return {
        hasIconBtn: Boolean(btn),
        text: btn ? btn.textContent.trim() : null,
        sameRowAsSlider: Boolean(btn && range && btn.parentElement === range.parentElement),
        cardText: card.innerText.replace(/\\n/g, ' | ').slice(0, 220),
      };
    })()
  `);
  const videoVol = await ev(`
    (() => {
      const card = document.querySelector('[data-card="video"]');
      if (!card) return { err: '没有视频卡' };
      const btn = card.querySelector('[data-testid="video-mute-btn"]');
      const range = btn ? btn.parentElement.querySelector('input[type=range]') : null;
      return { hasIconBtn: Boolean(btn), text: btn ? btn.textContent.trim() : null,
               sameRowAsSlider: Boolean(btn && range && btn.parentElement === range.parentElement),
               cardText: card.innerText.replace(/\\n/g, ' | ').slice(0, 220) };
    })()
  `);
  check('音乐：音量条左侧是可点击的喇叭图标（不再写「音量」二字）',
    musicVol?.hasIconBtn === true && musicVol?.sameRowAsSlider === true && !musicVol.cardText.includes('音量'),
    JSON.stringify(musicVol?.cardText));
  check('视频：音量条左侧是可点击的喇叭图标（不再写「音量」二字）',
    videoVol?.hasIconBtn === true && videoVol?.sameRowAsSlider === true && !videoVol.cardText.includes('音量'),
    JSON.stringify(videoVol?.cardText));

  /*
   * 点图标真的能切静音。
   *
   * 2026-10-27 修正断言口径：这颗喇叭切的是 **musicMute（只静音背景音乐）**，
   * 不是预览卡那个 masterMute（大屏总闸）。早先这里读 `/config/public` 的
   * `screen.masterMute`，语义演进后恒为 false →「false → false」永久假红。
   * 现在读按钮自己的 `aria-pressed`：它由 `screenCfg.musicMute` 驱动（写回配置后再回流），
   * 既证明点了有效、也证明配置真的落库并回流，且不依赖 public 配置是否暴露该字段。
   */
  const muteBtn = `document.querySelector('[data-testid="music-mute-btn"]')`;
  const before = await ev(`${muteBtn} && ${muteBtn}.getAttribute('aria-pressed')`);
  await ev(`(() => { const b = ${muteBtn}; if (b) b.click(); return 1; })()`);
  await sleep(2000);
  const after = await ev(`${muteBtn} && ${muteBtn}.getAttribute('aria-pressed')`);
  check('点音乐喇叭图标真的切换了背景音乐静音', before !== null && after !== null && before !== after,
    `aria-pressed ${before} → ${after}`);
  await ev(`(() => { const b = ${muteBtn}; if (b) b.click(); return 1; })()`);
  await sleep(1500);

  // ---------------- ⑤ 现场快捷排版 ----------------
  console.log('\n----- ⑤ 现场快捷卡排版 -----');
  const quick = await ev(`
    (() => {
      const card = document.querySelector('[data-card="quick"]');
      if (!card) return { err: '没有快捷卡' };
      const q = (sel) => card.querySelector(sel);
      /**
       * 「行」按**垂直中心 + 容差**判定，而不是「top 分桶」或「离卡片最近的祖先」：
       * - top 分桶会被「控件高度不同」骗到 —— 下拉 24px、按钮 20.8px，同一个 flex items-center
       *   行里 top 差 1.6px（视觉上完全对齐），分桶却可能落到相邻两桶；
       * - DOM 深度在卡片正文改成栅格后恒为同一个节点（见 QuickDeckCard 的两列栅格）。
       * 用中心点比，与控件高度、DOM 结构都无关。
       */
      const centerY = (el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
      const sameRow = (a, b) => Math.abs(centerY(a) - centerY(b)) <= 4;
      const pos = q('[data-testid="announce-position"]');
      const phrase = q('[data-testid="announce-phrase"]');
      const input = q('[data-testid="announce-input"]');
      const push = q('[data-testid="announce-push"]');
      const close = q('[data-testid="announce-close"]');
      const act = q('[data-testid="winner-activity"]');
      const win = q('[data-testid="winners-toggle"]');
      const bgSel = q('[data-testid="bg-select"]');
      const bgApply = q('[data-testid="bg-apply"]');
      if (!pos || !phrase || !input || !push || !close || !act || !win || !bgSel || !bgApply) {
        return { err: '有控件缺失', found: { pos: !!pos, phrase: !!phrase, input: !!input, push: !!push, close: !!close, act: !!act, win: !!win, bgSel: !!bgSel, bgApply: !!bgApply } };
      }
      return {
        posPhraseSameRow: sameRow(pos, phrase),
        inputOwnRow: !sameRow(input, pos) && !sameRow(input, push),
        pushCloseSameRow: sameRow(push, close),
        // 「推送在输入之后」直接比 **DOM 顺序**（比几何稳：同一行里左右关系也能判）
        pushAfterInput: !!(push.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_PRECEDING),
        winnerSelectBeforeButton: !!(win.compareDocumentPosition(act) & Node.DOCUMENT_POSITION_PRECEDING),
        bgApplyInSameRow: sameRow(bgSel, bgApply),
        hasCurrentBg: card.innerText.includes('当前应用：'),
      };
    })()
  `);
  check('公告行 = 位置 + 快捷短语（同一行）', quick?.posPhraseSameRow === true, JSON.stringify(quick));
  check('手动公告输入独占一行，推送 / 关闭在它之后', quick?.inputOwnRow === true && quick?.pushAfterInput === true, JSON.stringify(quick));
  check('中奖：先选活动，再点展示 / 关闭', quick?.winnerSelectBeforeButton === true, JSON.stringify(quick));
  check('背景：样式 + 应用同一行，并显示当前应用的背景', quick?.bgApplyInSameRow === true && quick?.hasCurrentBg === true, JSON.stringify(quick));

  // ---------------- ⑥ 环节 / 仪式：五个设置项 + 二级资源 ----------------
  console.log('\n----- ⑥ 仪式设置：五项（开始 / 结束）+ 二级资源 -----');
  // 仪式开 / 关按钮应在「仪式设置」左边（同一行）
  const headerBtns = await ev(`
    (() => {
      const card = document.querySelector('[data-card="cue"]');
      const main = card.querySelector('[data-testid="cue-ceremony-btn"]');
      const cfg = [...card.querySelectorAll('button')].find((b) => b.textContent.trim() === '仪式设置');
      if (!main || !cfg) return { err: '缺按钮' };
      return {
        sameRow: main.parentElement === cfg.parentElement,
        before: !!(cfg.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_PRECEDING),
        label: main.textContent.trim(),
      };
    })()
  `);
  check('仪式开 / 关按钮就在「仪式设置」左边（同一行、在其之前）',
    headerBtns?.sameRow === true && headerBtns?.before === true, JSON.stringify(headerBtns));

  await ev(`(() => { const card = document.querySelector('[data-card="cue"]');
    const b = [...card.querySelectorAll('button')].find(x => x.textContent.trim() === '仪式设置'); if (b) b.click(); return 1; })()`);
  for (let i = 0; i < 10; i += 1) {
    if (await ev(`Boolean(document.querySelector('[data-testid="ceremony-save"]'))`)) break;
    await sleep(500);
  }
  await sleep(1500);
  const items = await ev(`
    (() => {
      const modal = document.querySelector('[role="dialog"]');
      if (!modal) return { err: '没有弹窗' };
      const keys = ['music', 'video', 'image', 'background', 'announce'];
      const res = {};
      keys.forEach((k) => {
        const start = modal.querySelector('[data-cue-start="' + k + '"]');
        const end = modal.querySelector('[data-cue-end="' + k + '"]');
        res[k] = {
          start: Boolean(start), end: Boolean(end),
          startOptions: start ? [...start.options].map((o) => o.textContent.trim()) : [],
          endOptions: end ? [...end.options].map((o) => o.textContent.trim()) : [],
          endValue: end ? end.value : null,
        };
      });
      return { res, text: modal.innerText.slice(0, 200) };
    })()
  `);
  const fiveOk = ['music', 'video', 'image', 'background', 'announce']
    .every((k) => items?.res?.[k]?.start && items?.res?.[k]?.end);
  check('五项各有「开始时 / 结束时」两个下拉（音乐·视频·图片·背景·公告）', fiveOk, JSON.stringify(items?.res));
  check('开始侧的动作是「不干预 / 暂停 / 停止 / 选择资源…」',
    JSON.stringify(items?.res?.music?.startOptions) === JSON.stringify(['不干预', '暂停', '停止', '选择资源…']),
    JSON.stringify(items?.res?.music?.startOptions));
  check('仪式结束侧多一档「恢复仪式前」且默认选中',
    (items?.res?.music?.endOptions ?? []).includes('恢复仪式前') && items?.res?.music?.endValue === 'restore',
    JSON.stringify({ opts: items?.res?.music?.endOptions, val: items?.res?.music?.endValue }));

  // 选「选择资源…」→ 展开二级列表
  await ev(`(() => {
    const sel = document.querySelector('[data-cue-start="music"]');
    sel.value = 'resource'; sel.dispatchEvent(new Event('change', { bubbles: true })); return 1;
  })()`);
  await sleep(600);
  const musicPanel = await ev(`
    (() => {
      const modal = document.querySelector('[role="dialog"]');
      const panel = modal.querySelector('[data-cue-resource="music"]');
      const pick = modal.querySelector('[data-cue-pick="music"]');
      return { hasPanel: Boolean(panel), hasPickBtn: Boolean(pick),
               pickText: pick ? pick.textContent.trim() : null,
               hasLoop: Boolean(modal.querySelector('[data-cue-loop]')) };
    })()
  `);
  // 2026-11-07：音乐/视频改为「按钮唤起独立挑选弹窗」，行内只留已选项
  check('音乐选「选择资源…」后展开面板（挑选弹窗入口 + 循环播放）',
    musicPanel?.hasPanel === true && musicPanel?.hasPickBtn === true
      && musicPanel?.hasLoop === true && /选择音乐/.test(musicPanel?.pickText || ''),
    JSON.stringify(musicPanel));

  // 公告：常驻 / 限时
  await ev(`(() => {
    const sel = document.querySelector('[data-cue-start="announce"]');
    sel.value = 'resource'; sel.dispatchEvent(new Event('change', { bubbles: true })); return 1;
  })()`);
  await sleep(600);
  const announcePanel = await ev(`
    (() => {
      const modal = document.querySelector('[role="dialog"]');
      const cb = modal.querySelector('[data-cue-persist]');
      if (!cb) return { err: '没有常驻勾选' };
      // 受控复选框：直接改 .checked 不会触发 React 的 onChange，必须真点一下
      cb.click();
      return { hasPersist: true };
    })()
  `);
  await sleep(600);
  const announceDur = await ev(`Boolean(document.querySelector('[data-cue-duration]'))`);
  check('公告可设「常驻」或「显示时长后自动关闭」',
    announcePanel?.hasPersist === true && announceDur === true, JSON.stringify({ announcePanel, announceDur }));

  await shot('fix-ceremony-modal.png');

  // 保存往返：资源的 id 必须原样落库（服务端只在执行时按 id 现解析地址）
  const audios = (await (await fetch(`${API}/media/list?kind=audio`)).json())?.data ?? [];
  const pickAudio = String(audios[0]?.id ?? '');
  // 走独立挑选弹窗：点开 → 选中那一行（data-pick-id）→ 确定选择
  await ev(`(() => {
    const b = document.querySelector('[data-cue-pick="music"]');
    if (b) b.click();
    return Boolean(b);
  })()`);
  for (let i = 0; i < 20 && !(await ev(`Boolean(document.querySelector('[data-pick-id="${pickAudio}"]'))`)); i += 1) {
    await sleep(300);
  }
  await ev(`(() => {
    const row = document.querySelector('[data-pick-id="${pickAudio}"]');
    if (row) row.click();
    return Boolean(row);
  })()`);
  await sleep(400);
  await ev(`(() => {
    const ok = [...document.querySelectorAll('[role="dialog"] button')]
      .find((b) => (b.textContent || '').includes('确定选择'));
    if (ok) ok.click();
    return Boolean(ok);
  })()`);
  await sleep(600);
  await ev(`document.querySelector('[data-testid="ceremony-save"]').click()`);
  await sleep(2500);
  const savedCeremony = (await (await fetch(`${API}/config/public`)).json()).data.cue.ceremony;
  check('保存后配置里能读到五项结构（channels.music.start.targets 带上所选曲目 id）',
    savedCeremony?.channels?.music?.start?.mode === 'resource' &&
      (savedCeremony?.channels?.music?.start?.targets ?? []).includes(pickAudio),
    JSON.stringify(savedCeremony?.channels?.music?.start));

  // 端到端：图片整墙替换 + 结束按「恢复仪式前」还原
  const beforeWall = await wallCount();
  /*
   * 目标 id 不能写死：素材会变（2026-11-11 清掉 25 张动漫图后 53/52 已不存在，
   * 这条断言曾因此「24 → 0」假红）。取当前照片墙上真实存在的两张。
   */
  const wallIds = ((await (await fetch(`${API}/image/screen-list`)).json()).data || [])
    .filter((x) => x.screenEnabled).slice(0, 2).map((x) => String(x.id));
  if (wallIds.length < 2) throw new Error('照片墙可用图片不足 2 张，无法验证整墙替换');
  const keepImageIds = wallIds;
  const ceremonies = {
    ...savedCeremony,
    channels: {
      ...savedCeremony.channels,
      image: { start: { mode: 'resource', targets: keepImageIds, loop: true, persist: true, durationSec: 30 }, end: { mode: 'restore' } },
      music: { start: { mode: '', targets: [], loop: true, persist: true, durationSec: 30 }, end: { mode: 'restore' } },
    },
  };
  await post('/admin/api/setting/public', { cue: { ceremony: ceremonies } });
  await post('/admin/api/cue/start?id=ceremony');
  await sleep(1200);
  const wallAfterStart = await wallCount();
  check('仪式开始时图片「选择资源」整墙替换生效（照片墙只剩所选那组）',
    wallAfterStart === keepImageIds.length, `${beforeWall} → ${wallAfterStart}（应为 ${keepImageIds.length}）`);
  await post('/admin/api/cue/stop');
  await sleep(1200);
  const wallAfterStop = await wallCount();
  check('结束仪式按「恢复仪式前」把照片墙还原',
    wallAfterStop === beforeWall, `${wallAfterStart} → ${wallAfterStop}（应为 ${beforeWall}）`);

  // ---------------- ⑦ 命名统一 / 视频选项弹窗紧凑 ----------------
  console.log('\n----- ⑦ 导入按钮命名统一 + 视频播放选项布局 -----');
  const importBtns = await ev(`
    (() => {
      const grab = (card) => {
        const c = document.querySelector('[data-card="' + card + '"]');
        if (!c) return null;
        const b = [...c.querySelectorAll('button')].find((x) => x.textContent.trim().startsWith('导入'));
        return b ? { text: b.textContent.trim(), cls: b.className } : null;
      };
      return { image: grab('image'), audio: grab('music'), video: grab('video') };
    })()
  `);
  check('三处导入按钮文案统一为「导入图片 / 导入歌曲 / 导入视频」',
    importBtns?.image?.text === '导入图片' && importBtns?.audio?.text === '导入歌曲' && importBtns?.video?.text === '导入视频',
    JSON.stringify(importBtns));
  check('三处导入按钮样式一致',
    importBtns?.image?.cls && importBtns.image.cls === importBtns.audio?.cls &&
      importBtns.audio.cls === importBtns.video?.cls,
    importBtns?.audio?.cls ?? '');

  await ev(`(() => { const card = document.querySelector('[data-card="video"]');
    const b = [...card.querySelectorAll('button')].find(x => x.textContent.trim() === '播放选项'); if (b) b.click(); return 1; })()`);
  for (let i = 0; i < 10; i += 1) {
    if (await ev(`Boolean(document.querySelector('[role="dialog"] input[role="switch"]'))`)) break;
    await sleep(400);
  }
  await sleep(800);
  const vcfg = await ev(`
    (() => {
      const modal = document.querySelector('[role="dialog"]');
      if (!modal) return { err: '没有弹窗' };
      const switches = [...modal.querySelectorAll('[role="switch"]')];
      const grid = switches[0] ? switches[0].closest('div[class*="grid-cols-2"]') : null;
      const modeBtns = [...modal.querySelectorAll('button')].filter((b) => ['整屏铺满', '居中窗口'].includes(b.textContent.trim()));
      return {
        switchCount: switches.length,
        twoColumns: Boolean(grid),
        cols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0,
        modeBtnsAreSmall: modeBtns.length === 2 && modeBtns.every((b) => !b.className.includes('flex-1') && !b.className.includes('py-1.5')),
      };
    })()
  `);
  check('视频播放选项：5 个开关排成两列', vcfg?.switchCount === 5 && vcfg?.twoColumns === true && vcfg?.cols === 2,
    JSON.stringify(vcfg));
  check('播放方式改成小号分段按钮（不再整行大按钮）', vcfg?.modeBtnsAreSmall === true, JSON.stringify(vcfg));
  await shot('fix-video-options.png');
  await ev(`(() => { const b = [...document.querySelectorAll('[role="dialog"] button')].find(x => x.textContent.trim() === '完成'); if (b) b.click(); return 1; })()`);
  await sleep(600);

  await shot('fix-console.png');
} finally {
  // 还原现场：收起视频、把仪式设置写回原样
  try {
    if (pushedVideo) await post('/admin/api/screen/video?url=');
    if (originalCeremony) await post('/admin/api/setting/public', { cue: { ceremony: originalCeremony } });
    if (Array.isArray(originalPlaylist)) {
      await post('/admin/api/setting/public', { screen: { musicPlaylist: originalPlaylist } });
    }
  } catch { /* 还原失败不影响结论 */ }
  try { ws?.close(); } catch { /* ignore */ }
  killTree(edge.pid);
  setTimeout(() => process.exit(failures ? 2 : 0), 500);
}
