/**
 * 邀请函照片「缩略图化」端到端验收（上传图治理 P0-2，需 8899 后端 + 3000 前端）。
 *
 * 用法：node web/scripts/verify-invite-photo-thumb.mjs
 *
 * 背景：库里躺着 2MB 起步的原图（甚至一张 21MB 的 PNG），而邀请函是手机屏。
 * 治理分两半：上传时夹边长/体积（后端单测管），**展示时默认走 thumb**（本脚本管）。
 *
 * 这里钉的是四件「改了不报错、只会静静裂图/静静变慢」的事：
 *   ① 运行时三条照片落地路径（applyPhotoTags / applyBackgrounds / photoUrl 导出）
 *      必须都过 displayPhotoUrl —— 漏一条就是「有的槽位走 thumb、有的走原图」，
 *      而两者看起来都正常，只是慢的那个在婚礼当天转圈。
 *   ② 宾客页同源相对路径打 /image/thumb/** ⇒ Next rewrites 与 Nginx 必须登记
 *      （踩过：只有 /image/raw 的代理，thumb 请求 404，整页照片槽全裂）。
 *      所以脚本不只查 URL 长得像 thumb，还查 **naturalWidth > 0**（真的加载出来）。
 *   ③ 宾客页不该出现任何 /image/raw/（大屏轮播与本机预览仍看原图，但它们不经过这里）。
 *   ④ 外链 / data: 照片不能被误伤（displayPhotoUrl 只换 /image/raw/{id} 形态）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..');
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB_BASE = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9388;
const WATCHDOG_MS = 180_000;
const VW = 430;
const VH = 900;

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '\u2713' : '\u2717'} ${name}${extra ? ' \u00b7 ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ================================================================ ① 静态：三条路径都过闸
console.log('\n============ ① 运行时：三条照片落地路径都必须过 displayPhotoUrl ============');
const RUNTIME_REL = 'public/invite/public/js/invite-runtime.js';
const runtime = readFileSync(path.join(WEB, RUNTIME_REL), 'utf8');

check('定义了 displayPhotoUrl', /function displayPhotoUrl\s*\(/.test(runtime));
check('只换 /image/raw/{id} 形态（外链/data: 不误伤）',
  /\/image\/raw\//.test(runtime) && /match\(\/\^\\\/image\\\/raw\\\/\(\\d\+\)/.test(runtime));

/** 从源码里抠出常量值（写法: var PHOTO_THUMB_EDGE = 1080;） */
const EDGE_RE = /PHOTO_THUMB_EDGE\s*=\s*(\d+)/;
const edgeMatch = EDGE_RE.exec(runtime);
const thumbEdge = edgeMatch ? Number(edgeMatch[1]) : null;
// 服务端 thumbBytes 会把入参夹到 64–1280：超出区间要么没效果、要么被悄悄改小
check('PHOTO_THUMB_EDGE 在服务端夹取区间内（64–1280）',
  thumbEdge != null && thumbEdge >= 64 && thumbEdge <= 1280, `值=${thumbEdge}`);

check('applyPhotoTags 用了 displayPhotoUrl',
  /applyPhotoTags[\s\S]{0,900}?abs\(displayPhotoUrl\(url\)\)/.test(runtime));
check('applyBackgrounds 用了 displayPhotoUrl',
  /url\(' \+ abs\(displayPhotoUrl\(url\)\) \+ '\)/.test(runtime));
check('photoUrl 导出（模板引擎入口）用了 displayPhotoUrl',
  /photoUrl: function[\s\S]{0,500}?abs\(displayPhotoUrl\(/.test(runtime));

// ================================================================ ② 静态：代理登记
console.log('\n============ ② 代理：/image/thumb/** 必须登记（否则宾客页 404 裂图） ============');
const nextCfg = readFileSync(path.join(WEB, 'next.config.mjs'), 'utf8');
check('next.config.mjs 有 /image/thumb/:path* rewrite',
  /source:\s*'\/image\/thumb\/:path\*'/.test(nextCfg));
const checklist = readFileSync(path.join(WEB, 'deploy-checklist.md'), 'utf8');
check('deploy-checklist Nginx 段登记了 /image/thumb/',
  /location \/image\/thumb\//.test(checklist));

// ================================================================ ③ 端到端：真实页面
console.log('\n============ ③ 真实页面：照片槽走 thumb 且真的加载出来 ============');

/** 配置里有没有照片：没有就只验「不出现 raw」，不硬派照片断言 */
let cfgPhotos = [];
let cfgLayout = '';
try {
  const pub = await (await fetch(`${API}/config/public`, { cache: 'no-store' })).json();
  const root = pub?.data ?? pub;
  cfgLayout = String(root?.invite?.layout || '').trim();
  cfgPhotos = Array.isArray(root?.invite?.photos) ? root.invite.photos.filter((p) => p && p.url) : [];
  console.log(`  · 配置：layout=${cfgLayout || '(空)'} photos=${cfgPhotos.length}`);
} catch {
  console.log(`  \u26a0 拿不到 ${API}/config/public，端到端部分跳过（后端在跑吗？）`);
}

if (cfgPhotos.length > 0) {
  const profile = mkdtempSync(path.join(tmpdir(), 'edge-thumb-'));
  const edge = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' });
  const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  const watchdog = setTimeout(() => {
    console.error('WATCHDOG  超时，强制结束');
    killTree(edge.pid);
    process.exit(3);
  }, WATCHDOG_MS);
  watchdog.unref?.();

  /** 收集页面上所有「库内照片」地址：img src + 行内 background-image 都算 */
  const PHOTO_PROBE = `(() => {
    const isPhoto = (s) => /\\/image\\/(raw|thumb)\\//.test(s || '');
    const srcs = [...document.querySelectorAll('img')]
      .map((i) => i.getAttribute('src') || '').filter(isPhoto);
    const bgs = [...document.querySelectorAll('[style]')].map((n) => {
      const m = /url\\((['"]?)([^'")]+)\\1\\)/.exec(getComputedStyle(n).backgroundImage || '');
      return m ? m[2] : '';
    }).filter(isPhoto);
    const all = [...srcs, ...bgs];
    const imgs = [...document.querySelectorAll('img')].filter((i) => isPhoto(i.getAttribute('src')));
    return {
      total: all.length,
      thumbs: all.filter((s) => s.indexOf('/image/thumb/') >= 0),
      raws: all.filter((s) => s.indexOf('/image/raw/') >= 0),
      broken: imgs.filter((i) => i.complete && i.naturalWidth === 0)
        .map((i) => i.getAttribute('src')),
      pending: imgs.filter((i) => !i.complete).length,
    };
  })()`;

  /**
   * 等到「照片被运行时换上库内地址」**且全部加载完成**再探。
   *
   * <p>为什么不能只看 src 换上：thumb 是异步下载的，src 刚写进去时
   * {@code complete} 还是 false——那一刻探「naturalWidth>0」会假红
   * （film 模板引擎渲染快，第一版脚本就在这里翻过车）。
   * 裂图时浏览器也会把 {@code complete} 置 true（naturalWidth=0），
   * 所以这个等待对「坏图」一样会准时结束，不会把裂图拖成超时。
   */
  const waitPhotos = async (ev, label, timeoutMs = 60_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const p = await ev(PHOTO_PROBE);
      if (p && !p.__err && p.total > 0 && p.pending === 0) return p;
      await sleep(400);
    }
    console.log(`  \u26a0 等待超时（${label}）`);
    return null;
  };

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
    const { sessionId: sid } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sid);
    await send('Runtime.enable', {}, sid);
    const ev = async (expr) => {
      const r = await send('Runtime.evaluate', {
        expression: expr, awaitPromise: true, returnByValue: true, userGesture: true,
      }, sid);
      if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
      return r.result.value;
    };
    // 手机尺寸：邀请函就是给手机看的，且 430 宽能踩到 xl 以下的所有分支
    await send('Emulation.setDeviceMetricsOverride',
      { width: VW, height: VH, deviceScaleFactor: 2, mobile: true }, sid);

    const judge = (p, tag) => {
      if (!p || p.__err) { check(`${tag}：探测`, false, String(p?.__err || 'no result')); return; }
      check(`${tag}：照片槽全部走 thumb（0 个原图）`,
        p.total > 0 && p.raws.length === 0 && p.thumbs.length === p.total,
        `共 ${p.total} 个（thumb ${p.thumbs.length} / raw ${p.raws.length}）`);
      const widths = [...new Set(p.thumbs.map((s) => {
        const m = /[?&]w=(\d+)/.exec(s);
        return m ? Number(m[1]) : null;
      }).filter((n) => n != null))];
      check(`${tag}：thumb 宽度一致且在 64–1280`, widths.length === 1 && widths[0] >= 64 && widths[0] <= 1280,
        `w=${widths.join(',')}`);
      check(`${tag}：thumb 真的加载出来了（naturalWidth>0，代理没漏）`,
        p.broken.length === 0 && p.pending === 0,
        p.broken.length ? `裂图 ${p.broken.length} 张：${p.broken[0]}` : (p.pending ? `${p.pending} 张未加载完` : '全部 OK'));
    };

    // ① 配置里的布局（模板引擎走 photoUrl 导出这条路径）
    const layout = cfgLayout || 'film';
    await send('Page.navigate', { url: `${WEB_BASE}/invite/${layout}/?__noframe=1` }, sid);
    const p1 = await waitPhotos(ev, `${layout} 照片落地`);
    judge(p1, `${layout}（模板引擎路径）`);

    // ② 一个老静态布局（走 applyPhotoTags / applyBackgrounds 两条路径）
    const CLASSIC = process.env.IVPT_CLASSIC || 'ins';
    await send('Page.navigate', { url: `${WEB_BASE}/invite/${CLASSIC}/?__noframe=1` }, sid);
    const p2 = await waitPhotos(ev, `${CLASSIC} 照片落地`);
    judge(p2, `${CLASSIC}（经典布局路径）`);

    // ③ 覆盖度：配置里的照片 id 都应出现在页面上（槽位够的前提下）
    const wantIds = [...new Set(cfgPhotos.map((p) => {
      const m = /\/image\/raw\/(\d+)/.exec(p.url || '');
      return m ? m[1] : null;
    }).filter(Boolean))].sort();
    const gotIds = [...new Set([...(p1?.thumbs || []), ...(p2?.thumbs || [])].map((s) => {
      const m = /\/image\/thumb\/(\d+)/.exec(s);
      return m ? m[1] : null;
    }).filter(Boolean))].sort();
    const missing = wantIds.filter((x) => !gotIds.includes(x));
    check('配置里的照片都在页面上（没有槽位被漏掉）', missing.length === 0,
      missing.length ? `缺 id=${missing.join(',')}` : `共 ${gotIds.length} 张`);
  } finally {
    killTree(edge.pid);
  }
} else {
  console.log('  - 配置里没有照片，跳过页面断言（静态部分已全部校验）');
}

console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
process.exitCode = fail === 0 ? 0 : 1;
