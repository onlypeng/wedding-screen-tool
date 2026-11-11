/**
 * 管理台「小程序」Tab 聚合验收（需 8899 后端 + 3000 前端）。
 *
 * 接口层与静态检查都盖不到「三个入口收进小程序页之后还能不能用」——这脚本补这半边：
 *   ① 左侧导航只剩 5 项，「抽奖活动 / 弹幕管理 / 用户」不再各自占一条，
 *      「互动游戏」也收回大屏控制里成为一张「互动控制台」卡；
 *   ② 点「小程序」里有四个子入口（功能开关 / 抽奖活动 / 弹幕管理 / 用户）；
 *   ③ 逐个点开，各自的页面真的渲染出来（不是空白），且用户页的列表请求也真的回来了；
 *   ④ 用户页头像列：库里的相对直链被补成绝对地址、且真的出图。
 *
 * <p><b>判据为什么用 {@code data-tab} / {@code data-sub}</b>：按钮文案会随折叠状态重复进 DOM，
 * 直接按文本找会被气泡提示那一份干扰；这两个属性是给端到端脚本留的稳定落点。
 *
 * 用法：npm run verify:mini --prefix web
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
const WATCHDOG_MS = 180000;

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

const profile = mkdtempSync(path.join(tmpdir(), 'edge-mini-'));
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
    const r = await send('Runtime.evaluate', {
      expression: expr, awaitPromise: true, returnByValue: true, userGesture: true,
    }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  await send('Emulation.setDeviceMetricsOverride',
    { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);

  // 等管理台壳渲染出来再断言：冷启动（.next 刚被清）时 /admin 首编译要十几秒，
  // 固定 sleep 会在「页面还没出来」的时刻采样，判据全红但不是代码错
  let shellReady = false;
  for (let i = 0; i < 60; i += 1) {
    const n = await ev(`document.querySelectorAll('aside button[data-tab]').length`);
    if (n > 0) { shellReady = true; break; }
    await sleep(1000);
  }
  check('管理台壳渲染出来了（左导航有入口）', shellReady);
  await sleep(800);

  // ------------------------------------------------------------ ① 左导航 6 项
  console.log('\n============ ① 左导航 5 项：三个入口收进「小程序」、回执并入「邀请函」 ============');
  const tabs = await ev(`(() => [...document.querySelectorAll('aside button[data-tab]')].map(b => b.dataset.tab))()`);
  const tabSet = new Set(tabs || []);
  check('左导航 5 项', (tabs || []).length === 5, (tabs || []).join('/'));
  check('含「小程序」、不含「回执」，也不带已下线的四个入口',
    tabSet.has('mini') &&
      !tabSet.has('rsvp') &&
      !tabSet.has('activity') &&
      !tabSet.has('bullets') &&
      !tabSet.has('users') &&
      !tabSet.has('games'),
    (tabs || []).join('/'));

  const miniLabel = await ev(`(() => document.querySelector('aside button[data-tab="mini"]')?.textContent?.trim())()`);
  check('「小程序互动」已改名为「小程序」', miniLabel === '小程序', `实际「${miniLabel}」`);

  // ------------------------------------------------------------ ② 子导航四项
  console.log('\n============ ② 小程序页内的四个子入口 ============');
  await ev(`(() => { const b = document.querySelector('aside button[data-tab="mini"]'); if (b) b.click(); return 1; })()`);
  await sleep(2500);
  const subs = await ev(`(() => [...document.querySelectorAll('[data-testid="mini-subnav"] button[data-sub]')].map(b => b.dataset.sub))()`);
  check('子导航四项齐全', ['config', 'activity', 'bullets', 'users'].every((k) => (subs || []).includes(k)),
    (subs || []).join('/'));

  /** 切子页：返回该页首个 h2 文案（没有则空串） */
  const goto = async (sub) => {
    await ev(`(() => { const b = document.querySelector('[data-testid="mini-subnav"] button[data-sub="${sub}"]'); if (b) b.click(); return 1; })()`);
    await sleep(2600);
    return ev(`(() => {
      const h2 = [...document.querySelectorAll('h2')].map(x => x.textContent.trim()).filter(Boolean);
      const h3 = [...document.querySelectorAll('h3')].map(x => x.textContent.trim()).filter(Boolean);
      return { h2, h3 };
    })()`);
  };

  // ------------------------------------------------------------ ③ 四个子页都真的渲染
  console.log('\n============ ③ 四个子页逐个点开 ============');
  const cfg = await goto('config');
  check('功能开关页：开关卡片在', (cfg?.h3 || []).some((t) => t.startsWith('功能开关')), (cfg?.h3 || []).join('/'));

  const act = await goto('activity');
  check('抽奖活动页渲染出来了', (act?.h2 || []).some((t) => t.startsWith('抽奖活动')), (act?.h2 || []).join('/'));

  const bul = await goto('bullets');
  check('弹幕管理页渲染出来了', (bul?.h2 || []).some((t) => t.startsWith('弹幕管理')), (bul?.h2 || []).join('/'));

  const usr = await goto('users');
  const userH2 = (usr?.h2 || []).find((t) => t.startsWith('用户')) || '';
  check('用户页渲染出来了', userH2.length > 0, (usr?.h2 || []).join('/'));
  // 「共 N 人」只在列表请求回来后才出现 —— 顺带验证嵌套后数据也照常加载
  check('用户列表真的取到了数据（出现「共 N 人」）', /共\s*\d+\s*人/.test(userH2), userH2);

  // ------------------------------------------------------------ ④ 用户页头像列
  // 库里存的是 /avatar/raw/{uid} 这类相对直链：不补 origin 喂进 img 就是「有列没图」，
  // 而这种失败没有任何报错，只有肉眼可见的空白方块。
  console.log('\n============ ④ 用户页头像列（相对直链必须补全域名） ============');
  for (let i = 0; i < 20; i += 1) {
    const waiting = await ev(
      `[...document.querySelectorAll('img[data-avatar]')].filter((im) => !im.complete).length`,
    );
    if (waiting === 0) break;
    await sleep(500);
  }
  const avatars = await ev(`(() => {
    const imgs = [...document.querySelectorAll('img[data-avatar]')];
    const rows = document.querySelectorAll('table tbody tr').length;
    return {
      rows,
      imgs: imgs.length,
      cells: imgs.length + document.querySelectorAll('[data-avatar-fallback]').length,
      absolute: imgs.filter((im) => (im.getAttribute('src') || '').indexOf('http') === 0).length,
      loaded: imgs.filter((im) => im.complete && im.naturalWidth > 0).length,
      broken: imgs.filter((im) => im.complete && im.naturalWidth === 0).length,
      sample: imgs.length ? imgs[0].getAttribute('src').slice(-30) : '',
    };
  })()`);
  check('用户表每行都有头像格（img 或占位）',
    !!avatars && avatars.rows > 0 && avatars.cells === avatars.rows,
    `${avatars?.cells}/${avatars?.rows} 行`);
  check('还在渲染的头像都是绝对地址（相对直链已补全）',
    !!avatars && avatars.absolute === avatars.imgs,
    `${avatars?.absolute}/${avatars?.imgs} · ${avatars?.sample}`);
  // 悬空引用（图片行已删 / 微信外链失效）必须已退成占位字，而不是留一块透明方块
  check('没有裂图（取不到的都已降级成占位）', avatars?.broken === 0, `裂图 ${avatars?.broken} 个`);
  check('至少有一张头像真的出图或已降级', avatars?.loaded > 0 || (avatars?.cells ?? 0) > 0,
    `出图 ${avatars?.loaded} / 占位 ${(avatars?.cells ?? 0) - (avatars?.loaded ?? 0)}`);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
  ws.close();
  killTree(edge.pid);
  process.exit(fail === 0 ? 0 : 1);
} catch (e) {
  console.log('\n✗ 脚本异常：' + e.message);
  try { killTree(edge.pid); } catch { /* ignore */ }
  process.exit(2);
}
