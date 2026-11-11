/**
 * 邀请函「模板能力」验收：新增板块 / 动画声明 / 氛围特效（需 8899 + 3000）。
 *
 * 管三件事：
 *   ① 板块：6 种新板块（时间轴 / 流程表 / 人物介绍 / 引言 / 拼贴 / 轮播）真能渲染出来；
 *   ② 动画：模板 `motion.*` 声明真的落到根元素上，板块入场方式随之变化；
 *   ③ 特效：`ambient` 粒子层真的生成，且**该不生成时不生成**（排版模式要停）。
 *
 * 外加一条静态校验：**模板声明里用到的照片槽号，必须都在管理台 LAYOUT_SLOTS 里**。
 * 这条最容易被漏 —— 给模板加了个「轮播」要 6、7 号照片，忘了扩槽位表，
 * 预览里就是两个空框，而任何编译/启动/既有测试都不会报错。
 *
 * 用法：node web/scripts/verify-invite-tpl-blocks.mjs
 *
 * ⚠️ 与其它验收脚本一样**不能并行跑**（共用一个 Edge 调试端口会互抢）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** web/ 根：本脚本的文件读取一律以它为准，不依赖 cwd（从仓库根跑也曾全文崩掉） */
const WEB_DIR = path.resolve(HERE, '..');
const read = (rel) => readFileSync(path.join(WEB_DIR, rel), 'utf8');

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9299;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const WATCHDOG_MS = 420_000;

/** 引擎模板（classic / modern / chinese / ins 不走模板引擎，不在本脚本范围） */
const TPLS = ['forest', 'night', 'cream', 'film', 'garden'];

/** 新板块 → 它的根类名（渲染不出来就是没接上） */
const BLOCK_CLASS = {
  timeline: 'tpl-timeline',
  schedule: 'tpl-sched',
  people: 'tpl-people',
  quote: 'tpl-quote',
  collage: 'tpl-collage',
  slides: 'tpl-slides',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '\u2713' : '\u2717'} ${name}${extra ? ' \u00b7 ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

// ============================================================ 静态
console.log('\n============ 静态：引擎与声明 ============');
const tplSrc = read('public/invite/public/js/invite-tpl.js');
const fxSrc = read('public/invite/public/js/invite-fx.js');
const cssSrc = read('public/invite/public/css/tpl-common.css');
const editorSrc = read('src/components/admin/InviteEditor.tsx');

for (const [type, cls] of Object.entries(BLOCK_CLASS)) {
  /*
    类名按「前后是引号或空格」匹配，不能直接 includes(`'${cls}'`) ——
    有些板块的类是拼在一段里的（`'tpl-sec tpl-quote'`），精确带引号匹配不到，
    那样红的是检查器而不是代码。
  */
  const hasClass = new RegExp(`['\\s]${cls}['\\s]`).test(tplSrc);
  check(`引擎有 ${type} 构建器，且产出 .${cls}`,
    new RegExp(`\\b${type}: function`).test(tplSrc) && hasClass);
}
check('模板级 motion 落到根元素（data-enter / data-cover / data-text）',
  /data-enter/.test(tplSrc) && /data-cover/.test(tplSrc) && /data-text/.test(tplSrc));
check('板块级可覆盖入场（s.enter）', /s\.enter/.test(tplSrc));

// 性能红线：粒子是常驻动画，碰 filter 就全程掉帧（大屏端已踩过一次）
check('粒子层不用 filter / backdrop-filter（只走 transform / opacity）',
  !/filter\s*:/.test(fxSrc) && !/backdrop-filter/.test(fxSrc));
check('粒子层整层 pointer-events:none（挡住点击按钮就废了）',
  /pointerEvents\s*=\s*'none'/.test(fxSrc) && /pointer-events:\s*none/.test(cssSrc));
check('粒子层 z-index 低于灯箱 90 / 抽屉 95',
  /z-index:\s*40/.test(cssSrc));
check('尊重 prefers-reduced-motion（系统要静就静）',
  /prefers-reduced-motion/.test(fxSrc) && /prefers-reduced-motion/.test(cssSrc));

// ---- 静态：槽位表必须覆盖模板声明里用到的每一个槽号
console.log('\n============ 静态：槽位表 vs 模板声明 ============');
const slotsBlock = editorSrc.match(/const LAYOUT_SLOTS[^=]*=\s*\{([\s\S]*?)\n\};/);
check('读得到 LAYOUT_SLOTS', !!slotsBlock);
const declared = {};
if (slotsBlock) {
  for (const line of slotsBlock[1].split('\n')) {
    const m = line.match(/^\s*(\w+):\s*\[([0-9,\s]+)\]/);
    if (m) declared[m[1]] = m[2].split(',').map((s) => Number(s.trim())).filter((n) => n > 0);
  }
}
for (const tpl of TPLS) {
  const src = read(`public/invite/public/js/templates/${tpl}.js`);
  // 声明里所有 `slot: N` 与 `slots: [...]` 的号码
  const used = new Set();
  for (const m of src.matchAll(/\bslot:\s*(\d+)/g)) used.add(Number(m[1]));
  for (const m of src.matchAll(/\bslots:\s*\[([0-9,\s]+)\]/g)) {
    m[1].split(',').map((s) => Number(s.trim())).filter((n) => n > 0).forEach((n) => used.add(n));
  }
  const have = new Set(declared[tpl] ?? []);
  const missing = [...used].filter((n) => !have.has(n)).sort((a, b) => a - b);
  check(`${tpl}：声明用到的槽号都在 LAYOUT_SLOTS 里`, missing.length === 0,
    missing.length ? `缺 ${missing.join(',')}（预览里会是空框）` : `用到 ${[...used].sort((a, b) => a - b).join(',')}`);
  // 页面也引了粒子脚本，否则 ambient 声明是张空头支票
  const html = read(`public/invite/${tpl}/index.html`);
  check(`${tpl}：页面引了 invite-fx.js`, html.includes('invite-fx.js'));
  check(`${tpl}：声明了 motion 与 ambient`,
    /\bmotion:/.test(src) && /\bambient:/.test(src));
}

// ============================================================ 准备
const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const auth = { Authorization: `Bearer ${token}` };
const setSetting = (patch) => fetch(`${API}/admin/api/setting/public`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...auth }, body: JSON.stringify(patch),
});

const origin = await (await fetch(`${API}/config/public`)).json();
const originLayout = origin?.data?.invite?.layout || 'classic';
console.log(`\n  原 layout = ${originLayout}（跑完还原）`);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-tpl-blocks-'));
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

let restorePromise = Promise.resolve();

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

  /** 捕获页面里的未捕获错误：注入到每个新文档的最前面 */
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `window.__ERRS__=[];window.addEventListener('error',function(e){window.__ERRS__.push(String(e.message||e))});`,
  });

  // ============================================================ 逐套模板渲染
  for (const tpl of TPLS) {
    console.log(`\n============ ${tpl}：渲染 ============`);
    const specSrc = read(`public/invite/public/js/templates/${tpl}.js`);
    // 声明里出现的板块类型
    const types = [...specSrc.matchAll(/type:\s*'([a-z]+)'/g)].map((m) => m[1]);
    const newTypes = types.filter((t) => BLOCK_CLASS[t]);
    const ambientType = (specSrc.match(/\btype:\s*'(\w+)'/) || [])[1];
    const enterOf = (specSrc.match(/enter:\s*'(\w+)'/) || [])[1];
    const coverOf = (specSrc.match(/cover:\s*'(\w+)'/) || [])[1];

    // 宾客页会按 layout 路由，先把它切成当前这套
    await setSetting({ invite: { layout: tpl } });
    await sleep(300);

    const { targetId, sessionId: sid } = await send('Target.createTarget', { url: 'about:blank' })
      .then((r) => send('Target.attachToTarget', { targetId: r.targetId, flatten: true })
        .then((s) => ({ targetId: r.targetId, sessionId: s.sessionId })));
    await send('Page.enable', {}, sid);
    await send('Runtime.enable', {}, sid);
    await send('Emulation.setDeviceMetricsOverride',
      { width: 420, height: 900, deviceScaleFactor: 1, mobile: true }, sid);
    /*
      headless Edge 默认 prefers-reduced-motion: reduce，而 invite-fx.js 对此
      **就地躺平**（无障碍特性，正确行为）——不仿这一条，粒子层断言全假红
      （type=null 粒子=0），会让人以为是模板引擎坏了。显式对齐普通用户。
    */
    await send('Emulation.setEmulatedMedia',
      { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] }, sid);
    await send('Page.navigate', { url: `${WEB}/invite/${tpl}/?__noframe=1` }, sid);

    const ev = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true }, sid);
      if (r.exceptionDetails) return null;
      return r.result.value;
    };
    const waitFor = async (expr, ms = 40_000) => {
      const dl = Date.now() + ms;
      while (Date.now() < dl) {
        if ((await ev(expr)) === true) return true;
        await sleep(500);
      }
      return false;
    };

    const ready = await waitFor(
      `Boolean(document.querySelector('#tpl-root[data-tpl-rendered]'))`);
    check(`${tpl}：模板已渲染`, ready);

    const info = await ev(`(() => {
      const root = document.getElementById('tpl-root');
      const fx = document.getElementById('inviteFx');
      return {
        sections: root ? root.children.length : 0,
        errs: (window.__ERRS__ || []).slice(0, 3),
        enter: document.documentElement.getAttribute('data-enter'),
        cover: document.documentElement.getAttribute('data-cover'),
        text: document.documentElement.getAttribute('data-text'),
        fxType: fx ? fx.getAttribute('data-fx') : null,
        fxCount: fx ? fx.children.length : 0,
        blocks: ${JSON.stringify(BLOCK_CLASS)} && (function () {
          var out = {};
          for (var k in ${JSON.stringify(BLOCK_CLASS)}) {
            out[k] = document.querySelectorAll('.' + ${JSON.stringify(BLOCK_CLASS)}[k]).length;
          }
          return out;
        })()
      };
    })()`);

    check(`${tpl}：板块渲染出来了（> 3 段）`, !!info && info.sections > 3, `段落=${info?.sections}`);
    check(`${tpl}：没有 JS 报错`, !!info && (info.errs || []).length === 0,
      JSON.stringify(info?.errs || []));
    for (const t of newTypes) {
      check(`${tpl}：新板块 ${t} 渲染出来了`, !!info && info.blocks[t] > 0,
        `.${BLOCK_CLASS[t]} × ${info?.blocks?.[t]}`);
    }
    check(`${tpl}：入场方式按声明落到根元素（${enterOf}）`,
      !!info && info.enter === enterOf, `实际=${info?.enter}`);
    check(`${tpl}：封面动画按声明落到根元素（${coverOf}）`,
      !!info && info.cover === coverOf, `实际=${info?.cover}`);
    if (ambientType && ambientType !== 'none') {
      check(`${tpl}：粒子层按声明生成（${ambientType}）`,
        !!info && info.fxType === ambientType && info.fxCount > 0,
        `type=${info?.fxType} 粒子=${info?.fxCount}`);
    } else {
      check(`${tpl}：声明了不铺粒子，就一个都没有`,
        !!info && info.fxCount === 0, `粒子=${info?.fxCount}`);
    }

    await send('Target.closeTarget', { targetId }).catch(() => undefined);
  }

  restorePromise = (async () => {
    await setSetting({ invite: { layout: originLayout } });
    const back = (await (await fetch(`${API}/config/public`)).json())?.data?.invite?.layout;
    console.log(`\n  还原 layout：${back === originLayout ? 'OK' : '失败 ' + back}`);
    if (back === originLayout) pass += 1; else fail += 1;
  })();
  await restorePromise;

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
  ws.close();
  killTree(edge.pid);
  process.exitCode = fail === 0 ? 0 : 1;
} catch (err) {
  console.error('FATAL', err?.message || err);
  await restorePromise.catch(() => undefined);
  killTree(edge.pid);
  process.exit(4);
} finally {
  clearTimeout(watchdog);
}
