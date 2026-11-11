/**
 * 验证「后台导航改到左侧 + 可折叠成只显示图标的窄轨」。
 *
 * ① **省下的垂直空间**：量内容区第一个子元素的 top；对照组是按改造前的结构
 *    （sticky 顶栏 + 7 个按钮 + main py-6）在同一页面里复现一份 DOM 后实测的高度；
 * ② **折叠 / 展开**：点折叠开关 → 侧栏 208px → 56px，文案隐藏、图标仍在，
 *    且文案**仍留在 DOM 里**（既有端到端脚本靠按钮文本找入口，不能断）；
 * ③ **折叠态气泡提示**：CDP 派发真实 mousemove 触发 :hover，量提示是否显示；
 * ④ **刷新后仍记得折叠状态**（本机 localStorage）；
 * ⑤ **窄屏抽屉**：390px 下侧栏默认移出屏幕，点汉堡按钮后滑入；
 * ⑥ **网格列数**：内容区变窄后 1366 下仍是 3 列（没被挤成 2 列导致变高）。
 *
 * 用法：node web/scripts/verify-admin-sidebar.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9251;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

/** 改造前的顶栏结构（用于实测「原来占多高」，而不是拍脑袋估） */
const OLD_HEADER_HTML = `<header class="sticky top-0 z-10 border-b border-gray-200 bg-white"><div class="mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3 py-3"><nav class="flex flex-wrap items-center gap-1"><button class="rounded-md px-3 py-1.5 text-sm bg-rose-600 font-medium text-white">概览</button><button class="rounded-md px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100">抽奖活动</button><button class="rounded-md px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100">弹幕管理</button><button class="rounded-md px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100">媒体库</button><button class="rounded-md px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100">用户</button><button class="rounded-md px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100">邀请函</button><button class="rounded-md px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100">大屏控制</button></nav><button class="shrink-0 rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100">退出登录</button></div></header>`;

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-nav-'));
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
  const setViewport = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, sessionId);
  // 轮询等管理台壳，不要固定 sleep：dev 模式下 /admin 可能正在现编译，
  // 也可能先跳一次 /invitation（无 token 时），3s 偶发不够 ⇒ 采样时壳还没挂上，
  // 判据全假失败（实测复现过：同一份代码两连跑，第二跑 section ① 全 undefined）
  const waitShell = async (label) => {
    for (let i = 0; i < 60; i += 1) {
      if (await ev(`Boolean(document.querySelector('[data-testid="admin-sidebar"]'))`)) return true;
      await sleep(500);
    }
    console.log(`  ✗ ${label}：等不到管理台壳（60s）`);
    return false;
  };
  const reload = async () => { await send('Page.navigate', { url: `${WEB}/admin` }, sessionId); await waitShell('reload 后'); };

  await setViewport(1366, 768);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); localStorage.removeItem('wedding-admin-nav-collapsed'); return 1; })()`);
  await reload();

  // ---------------------------------------------------------------- ① 垂直空间
  console.log('\n============ ① 垂直空间 ============');
  const space = await ev(`(() => {
    const main = document.querySelector('main');
    const first = main && main.firstElementChild;
    // 对照组：把改造前的顶栏插到 body 最前面量一次真实高度
    const probe = document.createElement('div');
    probe.id = '__old_header';
    probe.style.cssText = 'position:absolute;top:0;left:0;width:100%;z-index:-1;';
    probe.innerHTML = ${JSON.stringify(OLD_HEADER_HTML)};
    document.body.appendChild(probe);
    const oldHeaderH = probe.firstElementChild.offsetHeight;
    probe.remove();
    return {
      newTop: first ? Math.round(first.getBoundingClientRect().top + window.scrollY) : -1,
      oldHeaderH,
      sidebarW: Math.round(document.querySelector('[data-testid="admin-sidebar"]').getBoundingClientRect().width),
      hasTopHeader: !!document.querySelector('body > div > header'),
    };
  })()`);
  const oldTop = space.oldHeaderH + 24; // 改造前：顶栏 + main py-6(24px)
  console.log(`  改造前内容区起始 top：${oldTop}px（顶栏 ${space.oldHeaderH} + main py-6 24）`);
  console.log(`  改造后内容区起始 top：${space.newTop}px`);
  check(`省下垂直空间 ${oldTop - space.newTop}px`, space.newTop > 0 && space.newTop < oldTop, `${space.newTop} < ${oldTop}`);
  check('顶部已无整条 Tab 栏', space.hasTopHeader === false);
  check('侧栏展开宽度 208px', Math.abs(space.sidebarW - 208) <= 1, `${space.sidebarW}px`);

  // ---------------------------------------------------------------- ② 折叠
  console.log('\n============ ② 折叠成图标窄轨 ============');
  await ev(`(() => { const b = document.querySelector('[data-testid="nav-collapse-toggle"]'); if (b) b.click(); return 1; })()`);
  await sleep(400);
  const rail = await ev(`(() => {
    const aside = document.querySelector('[data-testid="admin-sidebar"]');
    const btns = [...aside.querySelectorAll('nav button')];
    const screen = aside.querySelector('[data-tab="screen"]');
    const label = screen ? screen.querySelector('span:not([aria-hidden])') : null;
    const svg = screen ? screen.querySelector('svg') : null;
    const labelSpan = screen ? [...screen.querySelectorAll('span')].find(s => s.textContent.trim() === '大屏控制') : null;
    return {
      w: Math.round(aside.getBoundingClientRect().width),
      collapsed: aside.dataset.collapsed,
      count: btns.length,
      labelDisplay: labelSpan ? getComputedStyle(labelSpan).display : 'missing',
      svgVisible: svg ? Math.round(svg.getBoundingClientRect().width) : 0,
      textContent: screen ? screen.textContent.trim() : '',
      btnH: Math.round(screen.getBoundingClientRect().height),
      btnW: Math.round(screen.getBoundingClientRect().width),
      labelW: labelSpan ? Math.round(labelSpan.getBoundingClientRect().width) : -1,
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  })()`);
  // 60px：nav 左右 8px 内边距后，图标按钮正好 44×44（WCAG 触控目标下限）
  check('侧栏收起到 60px', Math.abs(rail.w - 60) <= 1, `${rail.w}px`);
  // 5 个：概览 / 媒体库 / 邀请函 / 大屏控制 / 小程序
  // （抽奖·弹幕·用户已并入「小程序」子导航；互动游戏已并入大屏控制的「互动控制台」卡；
  //   2026-11-08「回执」并入邀请函页的一级页签，左导航因此从 6 项收成 5 项）
  check('5 个入口全在', rail.count === 5, `${rail.count} 个`);
  check('图标仍显示', rail.svgVisible >= 18, `图标 ${rail.svgVisible}px`);
  check('文案已隐藏（display:none）', rail.labelDisplay === 'none' && rail.labelW === 0, `display=${rail.labelDisplay}`);
  check('文案仍留在 DOM 里（端到端脚本靠文本找入口）', rail.textContent.includes('大屏控制'), `「${rail.textContent}」`);
  check('触控目标 ≥40×40', rail.btnH >= 40 && rail.btnW >= 40, `${rail.btnW}×${rail.btnH}`);
  check('无横向溢出', rail.overflowX <= 0, `溢出 ${rail.overflowX}px`);

  // ---------------------------------------------------------------- ③ 气泡提示
  console.log('\n============ ③ 折叠态悬停提示 ============');
  const box = await ev(`(() => {
    const b = document.querySelector('[data-tab="screen"]');
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  })()`);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y, buttons: 0 }, sessionId);
  await sleep(300);
  const tip = await ev(`(() => {
    const b = document.querySelector('[data-tab="screen"]');
    const t = b.querySelector('.nav-tip');
    if (!t) return { found: false };
    const cs = getComputedStyle(t);
    const r = t.getBoundingClientRect();
    return {
      found: true,
      display: cs.display,
      text: getComputedStyle(t, '::after').content,
      left: Math.round(r.left),
      w: Math.round(r.width),
      inView: r.left > 40 && r.right < window.innerWidth,
    };
  })()`);
  check('悬停出现气泡提示', tip.found && tip.display === 'block', `display=${tip.display} 文案 ${tip.text} 宽 ${tip.w}px`);
  check('气泡没被侧栏裁掉', tip.inView === true, `left=${tip.left}`);

  // ---------------------------------------------------------------- ④ 记忆
  console.log('\n============ ④ 刷新后仍记得折叠 ============');
  await reload();
  /*
   * ★ 必须**轮询到折叠态真的生效**再量。折叠状态是在 mount 后的 effect 里从
   * localStorage 读出来的（SSR 首帧一律按展开渲染，避免水合不一致）——
   * 冷启动/刚编译完时，量得太早会读到「还没水合」的展开宽度（实测 208px、偶发 84px 过渡中值），
   * 于是同一条断言一会儿绿一会儿红。这里等 `data-collapsed` 变成 '1' 且宽度稳定。
   */
  const collapsedApplied = await (async () => {
    for (let i = 0; i < 60; i += 1) {
      const ok = await ev(`(() => {
        const a = document.querySelector('[data-testid="admin-sidebar"]');
        if (!a || a.dataset.collapsed !== '1') return false;
        const w = Math.round(a.getBoundingClientRect().width);
        return w >= 50 && w <= 80;
      })()`);
      if (ok) return true;
      await sleep(250);
    }
    return false;
  })();
  const after = await ev(`(() => {
    const a = document.querySelector('[data-testid="admin-sidebar"]');
    return { collapsed: a.dataset.collapsed, w: Math.round(a.getBoundingClientRect().width), ls: localStorage.getItem('wedding-admin-nav-collapsed') };
  })()`);
  check('刷新后折叠态已重新应用（轮询到生效）', collapsedApplied, `w=${after.w} ls=${after.ls}`);
  // 宽度用带宽不用严格相等：收起态约 60px，展开约 200px+，实测遇到过
  // 亚像素取整 61 的偶发假红（2026-10-24 复跑一次绿一次红）——带宽仍然
  // 能抓住「没记住折叠」（那会是 200+），但不再被 1px 的取整抖动咬。
  check('刷新后仍是收起态', after.collapsed === '1' && after.w >= 50 && after.w <= 80,
    `w=${after.w} localStorage=${after.ls}`);

  // ---------------------------------------------------------------- ⑥ 网格列数
  console.log('\n============ ⑤ 控制台网格列数（内容区变窄后） ============');
  // 先展开：这是内容区最窄的情况（导航占 208px）
  await ev(`(() => { const b = document.querySelector('[data-testid="nav-collapse-toggle"]'); if (b) b.click(); return 1; })()`);
  await sleep(400);
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return 1; })()`);
  await sleep(2500);
  const grid = await ev(`(() => {
    const g = document.querySelector('[data-testid="screen-console-grid"]');
    if (!g) return { err: '没找到网格' };
    const cols = getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean);
    return { n: cols.length, first: Math.round(parseFloat(cols[0])), w: Math.round(g.getBoundingClientRect().width) };
  })()`);
  check('1366 下仍是 3 列', grid.n === 3, `${grid.n} 列 × ${grid.first}px（容器 ${grid.w}px）`);

  // ---------------------------------------------------------------- 六个 Tab 冒烟
  console.log('\n============ ⑥ 五个 Tab 冒烟（横向溢出 / 内容非空） ============');
  // 2026-11-08：回执并入「邀请函」（页内一级页签），左导航从 6 项收成 5 项
  const TAB_KEYS = ['overview', 'mediaLibrary', 'invite', 'screen', 'mini'];
  for (const key of TAB_KEYS) {
    await ev(`(() => { const b = document.querySelector('[data-tab="${key}"]'); if (b) b.click(); return 1; })()`);
    await sleep(1400);
    const r = await ev(`(() => {
      const m = document.querySelector('main');
      return {
        overflow: m.scrollWidth - m.clientWidth,
        text: (m.innerText || '').replace(/\\s+/g, '').length,
        pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      };
    })()`);
    check(`${key} · 无横向溢出且内容非空`, r.overflow <= 1 && r.pageOverflow <= 0 && r.text > 40, `溢出 ${r.overflow}/${r.pageOverflow}px 文本 ${r.text} 字`);
  }

  // ---------------------------------------------------------------- ⑤ 窄屏抽屉
  console.log('\n============ ⑦ 窄屏抽屉 ============');
  await setViewport(390, 844);
  await sleep(600);
  const closed = await ev(`(() => {
    const a = document.querySelector('[data-testid="admin-sidebar"]');
    const r = a.getBoundingClientRect();
    const bar = document.querySelector('[aria-label="打开导航"]');
    return { left: Math.round(r.left), right: Math.round(r.right), barH: bar ? Math.round(bar.closest('div').getBoundingClientRect().height) : -1 };
  })()`);
  check('窄屏默认收起（移出屏幕）', closed.right <= 0, `right=${closed.right}`);
  check('窄屏顶栏高度 44px', closed.barH === 44, `${closed.barH}px`);
  await ev(`(() => { const b = document.querySelector('[aria-label="打开导航"]'); if (b) b.click(); return 1; })()`);
  await sleep(500);
  const opened = await ev(`(() => {
    const a = document.querySelector('[data-testid="admin-sidebar"]');
    const r = a.getBoundingClientRect();
    const label = [...a.querySelectorAll('span')].find(s => s.textContent.trim() === '大屏控制');
    return { left: Math.round(r.left), labelDisplay: label ? getComputedStyle(label).display : 'missing' };
  })()`);
  check('点汉堡后抽屉滑入', opened.left === 0, `left=${opened.left}`);
  check('抽屉里显示完整文案', opened.labelDisplay !== 'none', `display=${opened.labelDisplay}`);

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
  process.exitCode = fail > 0 ? 1 : 0;
} catch (e) {
  console.error('脚本异常：', e);
  process.exitCode = 3;
} finally {
  killTree(edge.pid);
}
