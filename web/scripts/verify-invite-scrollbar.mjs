/**
 * 邀请函「不出现滚动条」验收（静态部分免服务；端到端部分需 8899 + 3000）。
 *
 * 用法：node web/scripts/verify-invite-scrollbar.mjs
 *
 * 钉的是一件**改起来太容易改错**的事：
 *
 *   邀请函是一整条纵向滚动的长页，桌面打开（手机壳 / 管理台预览 iframe）时
 *   浏览器会画出经典滚动条 —— 它又宽又显眼，还会占掉画面宽度，让「宾客看到的
 *   比例」和真机对不上。所以默认一律不画，但**必须保留滚动能力**：
 *   写成 `overflow: hidden` 是最省事的，也是最错的 —— 那是把照片和留言永久埋掉。
 *
 *   唯一的例外是管理台「排版模式」：编辑时要靠滚动条当尺子，看出内容还剩多长、
 *   哪里还能往下滚。
 *
 * 判据用 **`innerWidth - clientWidth`（滚动条占位宽度）**，而不是看截图：
 * 前者是浏览器自己算出来的数，不受采样时机影响；后者随动画 / 懒加载变。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9279;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
/** 看门狗：卡住就杀浏览器 + exit 3，绝不留孤儿进程 */
const WATCHDOG_MS = 240_000;
const VW = 1600;
const VH = 900;

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '\u2713' : '\u2717'} ${name}${extra ? ' \u00b7 ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HERE = path.dirname(fileURLToPath(import.meta.url));
/** web/ 根：文件读取以它为准，不依赖 cwd（从仓库根跑会全文崩掉） */
const WEB_DIR = path.resolve(HERE, '..');
const read = (rel) => readFileSync(path.join(WEB_DIR, rel), 'utf8');

// ================================================================ 静态部分
console.log('\n============ ① 规则写法：只藏滚动条，不许藏内容 ============');
const CSS_REL = 'public/invite/public/css/scroll-common.css';
const EDIT_REL = 'public/invite/public/js/invite-edit.js';
const css = read(CSS_REL);
const editJs = read(EDIT_REL);

check('有隐藏滚动条的规则（scrollbar-width: none）', /scrollbar-width:\s*none/.test(css));
check('有 WebKit 分支（::-webkit-scrollbar 归零）', /::-webkit-scrollbar[\s\S]{0,120}?(width:\s*0|height:\s*0)/.test(css));

/*
 * 这条是整个需求里最容易改错的地方：想「不要滚动条」的人第一反应是
 * `overflow: hidden` —— 它确实没有滚动条了，因为内容被永久裁掉了。
 * 邀请函是一整条长页，这么一写，第二屏往下的照片、留言、地图全都没了，
 * 而且**编译不报错、启动不报错**，只有滑到底才发现是空的。
 */
const overflowHidden = css.match(/html\s*,?[\s\S]{0,200}?overflow[^:;]*:\s*hidden/gi) || [];
check('没有用 overflow:hidden 一刀切（会埋掉内容）', overflowHidden.length === 0,
  overflowHidden.length ? `发现 ${overflowHidden.length} 处` : '');

check('排版模式有例外规则（.wed-reveal 把滚动条放回来）', /html\.wed-reveal[\s\S]{0,400}?scrollbar-width:\s*auto/.test(css));
check('排版模式例外由 class 切换，不是内联样式', /classList\.toggle\(\s*['"]wed-reveal['"]/.test(editJs));

// ================================================================ 端到端部分
const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('\nSKIP  拿不到管理员 token，端到端部分跳过（后端 8899 在跑吗？）');
  console.log(`\nRESULT: ${fail === 0 ? 'PASS' : 'FAIL'}（静态 ${pass} 通过 / ${fail} 失败）`);
  process.exit(fail === 0 ? 0 : 1);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-sb-'));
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

  await send('Emulation.setDeviceMetricsOverride',
    { width: VW, height: VH, deviceScaleFactor: 1, mobile: false }, sid);

  const waitFor = async (expr, timeoutMs = 60_000, label = '') => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if ((await ev(expr)) === true) return true;
      await sleep(500);
    }
    console.log(`  \u26a0 等待超时（${label}）`);
    return false;
  };

  // ============================================================ ② 宾客端：长页模板
  console.log('\n============ ② 宾客端（模板引擎长页）：无滚动条，但滚得动 ============');
  const TPL = process.env.IVS_TPL || 'film';

  /** 滚动条占位宽度 + 滚动能力。文档级滚动走 viewport 传播，computed overflow 看不出来。 */
  const GUEST_PROBE = `(() => {
    const de = document.documentElement;
    const before = window.scrollY;
    window.scrollTo(0, 99999);
    const bottom = window.scrollY;
    window.scrollTo(0, before);
    return {
      gutter: window.innerWidth - de.clientWidth,
      sbw: getComputedStyle(de).scrollbarWidth,
      docH: de.scrollHeight,
      viewH: window.innerHeight,
      canScroll: bottom,
      reveal: de.classList.contains('wed-reveal'),
      /*
        关键：overflow 取 hidden 时 window.scrollTo() 照样能改 scrollY ——
        它只挡住「用户的手指和滚轮」，不挡脚本。所以上面那条 canScroll 单独用会
        漏掉最危险的写法：页面看起来滚得动（脚本测出来能动），宾客却一屏也翻不过去。
        这里把 computed overflow 一起带回来，判「用户能不能滑」。
      */
      htmlOv: getComputedStyle(de).overflowY,
      bodyOv: getComputedStyle(document.body).overflowY,
    };
  })()`;

  /** 用户视角能不能滑：overflow hidden / clip 都会挡住手指与滚轮 */
  const userScrollable = (p) => !/^(hidden|clip)$/.test(String(p?.htmlOv))
    && !/^(hidden|clip)$/.test(String(p?.bodyOv));

  await send('Page.navigate', { url: `${WEB}/invite/${TPL}/?__noframe=1` }, sid);
  await waitFor(`(() => { const r = document.getElementById('tpl-root'); return Boolean(r && r.getAttribute('data-tpl-rendered')); })()`,
    90_000, '模板渲染完成');
  await sleep(800);
  const g = await ev(GUEST_PROBE);
  if (!g || g.__err) {
    check('宾客端探测', false, String(g?.__err || 'no result'));
  } else {
    check('滚动条不占位（gutter = 0）', g.gutter === 0, `gutter=${g.gutter}`);
    check('scrollbar-width 计算值 = none', g.sbw === 'none', `实际=${g.sbw}`);
    check('内容仍然滚得动（没被 overflow:hidden 埋掉）', g.canScroll > 0,
      `滚到底=${g.canScroll}px，文档高=${g.docH}`);
    check('宾客滑得动（根元素没被 hidden/clip 锁死）', userScrollable(g),
      `html=${g.htmlOv} body=${g.bodyOv}`);
    check('宾客端不带排版模式标记', g.reveal === false);
  }

  // ============================================================ ③ 宾客端：老静态长页
  console.log('\n============ ③ 宾客端（老静态长页）：横向容器也不画条 ============');
  for (const tpl of ['ins', 'modern', 'chinese']) {
    await send('Page.navigate', { url: `${WEB}/invite/${tpl}/?__noframe=1` }, sid);
    // 老静态页的高度由照片撑出来，照片是异步的 —— 只按固定秒数等会量到「还没撑开」
    // 的空页面，横向滚动条那条断言会假红。等「文档高过视口」才是真的排完了。
    await waitFor(`document.documentElement.scrollHeight > window.innerHeight + 200`, 60_000, `${tpl} 内容撑开`);
    await sleep(600);
    const s = await ev(GUEST_PROBE);
    if (!s || s.__err) { check(`${tpl} 探测`, false, String(s?.__err || '')); continue; }
    check(`${tpl}：无滚动条占位、宾客滑得动`,
      s.gutter === 0 && s.canScroll > 0 && userScrollable(s),
      `gutter=${s.gutter} 滚到底=${s.canScroll}px html=${s.htmlOv} body=${s.bodyOv}`);
  }

  // chinese 的相册是横向滚动的：横向滚动条同样不该出现（高度方向不占位）
  console.log('\n============ ③b 横向滚动容器：也不画条 ============');
  await send('Page.navigate', { url: `${WEB}/invite/chinese/?__noframe=1` }, sid);
  await sleep(2600);
  const hx = await ev(`(() => {
    const nodes = [...document.querySelectorAll('*')].filter((el) => {
      const cs = getComputedStyle(el);
      return /auto|scroll/.test(cs.overflowX) && el.scrollWidth - el.clientWidth > 1;
    });
    if (!nodes.length) return { none: true };
    return nodes.slice(0, 3).map((el) => ({
      id: el.id, cls: (el.className || '').toString().slice(0, 40),
      overflowX: getComputedStyle(el).overflowX,
      // 横向滚动条会吃掉容器高度
      gutterH: el.offsetHeight - el.clientHeight,
      dx: el.scrollWidth - el.clientWidth,
    }));
  })()`);
  if (hx && hx.none) {
    check('没有横向滚动容器（本页无需检查）', true);
  } else if (Array.isArray(hx)) {
    for (const h of hx) {
      check(`#${h.id || h.cls} 横向滚动条不占高度`, h.gutterH === 0, `dx=${h.dx} 占高=${h.gutterH}`);
    }
  }

  // ============================================================ ④ 管理台：排版模式例外
  console.log('\n============ ④ 管理台预览：默认无条，排版模式放回来 ============');
  await send('Page.navigate', { url: `${WEB}/admin` }, sid);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sid);
  await waitFor(`Boolean(document.querySelector('aside button[data-tab="invite"]'))`, 60_000, '侧边导航');
  await ev(`(() => { const b = document.querySelector('aside button[data-tab="invite"]'); if (b) b.click(); return 1; })()`);
  const okFrame = await waitFor(
    `Boolean(document.querySelector('[data-testid="invite-preview-frame"] iframe'))`, 90_000, '预览 iframe');
  check('预览 iframe 渲染出来了', okFrame);

  /** 量 iframe 内部：同源，可以直接摸 contentWindow */
  const FRAME_PROBE = `(() => {
    const f = document.querySelector('[data-testid="invite-preview-frame"] iframe');
    if (!f || !f.contentDocument) return null;
    const w = f.contentWindow;
    const de = f.contentDocument.documentElement;
    const before = w.scrollY;
    w.scrollTo(0, 99999);
    const bottom = w.scrollY;
    w.scrollTo(0, before);
    return {
      gutter: w.innerWidth - de.clientWidth,
      sbw: w.getComputedStyle(de).scrollbarWidth,
      canScroll: bottom,
      reveal: de.classList.contains('wed-reveal'),
      docH: de.scrollHeight,
      htmlOv: w.getComputedStyle(de).overflowY,
      bodyOv: w.getComputedStyle(f.contentDocument.body).overflowY,
    };
  })()`;

  /**
   * 等 iframe 里的内容排完。
   *
   * 判据是「能滚到底」，不是「docH > 0」：iframe 刚 load 时文档已经存在，
   * 但照片还在路上、页面高度还没撑开，那时量 canScroll 必是 0 —— 假红。
   */
  const iframeReady = async () => {
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      const r = await ev(FRAME_PROBE);
      if (r && !r.__err && r.docH > 0 && r.canScroll > 0) return r;
      await sleep(600);
    }
    return null;
  };

  const p1 = await iframeReady();
  if (!p1) {
    check('预览 iframe 内部可读', false);
  } else {
    check('动画预览：无滚动条', p1.gutter === 0, `gutter=${p1.gutter}`);
    check('动画预览：内容滚得动', p1.canScroll > 0, `滚到底=${p1.canScroll}px`);
    check('动画预览：宾客滑得动（没被 hidden 锁死）', userScrollable(p1),
      `html=${p1.htmlOv} body=${p1.bodyOv}`);
    check('动画预览：不带 wed-reveal', p1.reveal === false);
  }

  // 切到排版模式：滚轮/点击都要等水合，点完留足时间让 iframe 内样式生效
  await waitFor(`Boolean(document.querySelector('[data-testid="invite-reveal-toggle"]'))`, 60_000, '排版模式按钮');
  await ev(`(() => { const b = document.querySelector('[data-testid="invite-reveal-toggle"]'); if (b) b.click(); return 1; })()`);
  await sleep(2500);
  const p2 = await ev(FRAME_PROBE);
  if (p2 && !p2.__err) {
    check('排版模式：wed-reveal class 已挂上', p2.reveal === true);
    check('排版模式：滚动条放回来了（gutter > 0）', p2.gutter > 0, `gutter=${p2.gutter}`);
  } else {
    check('排版模式：iframe 内部可读', false, String(p2?.__err || ''));
  }

  // 切回动画预览：滚动条必须收回去（class 只切不写内联，才回得来）
  await ev(`(() => { const b = document.querySelector('[data-testid="invite-reveal-toggle"]'); if (b) b.click(); return 1; })()`);
  await sleep(2000);
  const p3 = await ev(FRAME_PROBE);
  if (p3 && !p3.__err) {
    check('切回动画预览：滚动条收回去', p3.gutter === 0 && p3.reveal === false, `gutter=${p3.gutter}`);
    check('切回动画预览：内容照样滚得动', p3.canScroll > 0 && userScrollable(p3), `滚到底=${p3.canScroll}px`);
  } else {
    check('切回动画预览：iframe 内部可读', false, String(p3?.__err || ''));
  }

  ws.close();
} catch (e) {
  console.error('ERR', e?.message || e);
  fail += 1;
} finally {
  killTree(edge.pid);
  console.log(`\nRESULT: ${fail === 0 ? 'PASS' : 'FAIL'} \u00b7 ${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}
