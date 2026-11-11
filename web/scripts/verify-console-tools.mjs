/**
 * 验证「页头运维工具下放进现场快捷 + 公告定时自动关闭 + 状态带压缩 + 折叠开关上移」。
 *
 * ① 页头已移除，五个工具按钮**落在现场快捷卡内**（`closest('[data-card="quick"]')`）；
 * ② 清理缓存 / 密码两个弹层仍定位在视口正中（没被 ConsoleFitScale 的 transform 带偏）；
 * ③ 公告「自动关闭」：勾 3s + 推送 → 后端 `status.announce` 先有值，约 3s 后自动变空；
 * ④ 状态带压成一行（高度 ≤ 32px），四项信息一个不少；
 * ⑤ 折叠开关在侧栏顶部（y 小于第一个导航项）。
 *
 * 用法：node web/scripts/verify-console-tools.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9257;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const readStatus = async () => {
  const j = await fetch(`${API}/admin/api/screen/status`, {
    headers: { Authorization: `Bearer ${token}` },
  }).then((r) => r.json()).catch(() => null);
  return { announce: j?.data?.announce ?? null };
};

const profile = mkdtempSync(path.join(tmpdir(), 'edge-tools-'));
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
  // 轮询等管理台壳 / 大屏页：固定 sleep 会在「壳还没挂上」时点按钮、点空，
  // 之后所有判据假失败（实测复现过：verify-admin-sidebar 同一份代码两连跑，
  // 第二跑 section ① 全 undefined——dev 现编译 + 无 token 先跳 /invitation 都会拖慢）
  const waitFor = async (expr, label, rounds = 60) => {
    for (let i = 0; i < rounds; i += 1) {
      if (await ev(expr)) return true;
      await sleep(500);
    }
    console.log(`  ✗ ${label}：等不到（${rounds / 2}s）`);
    return false;
  };
  const reload = async () => {
    await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
    await waitFor(`Boolean(document.querySelector('[data-testid="admin-sidebar"]'))`, 'reload 后管理台壳');
  };

  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await reload();
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return 1; })()`);
  await waitFor(`Boolean(document.querySelector('[data-testid="screen-control-tab"]'))`, '大屏控制页');

  // ---------------------------------------------------------------- ① 工具下放
  console.log('\n============ ① 运维工具下放进现场快捷卡 ============');
  const layout = await ev(`(() => {
    const sec = document.querySelector('[data-testid="screen-control-tab"]');
    const ids = ['tools-refresh', 'tools-copy-url', 'cache-sync-btn', 'cache-clear-btn', 'cache-clear-local', 'tools-password'];
    const out = {};
    ids.forEach((id) => {
      const el = document.getElementById(id) || document.querySelector('[data-testid="' + id + '"]');
      out[id] = el ? (el.closest('[data-card="quick"]') ? 'quick' : 'elsewhere') : 'missing';
    });
    return {
      out,
      hasH2: !!sec && [...sec.querySelectorAll('h2')].some((h) => h.textContent.includes('大屏控制台')),
      sectionTop: Math.round(sec.getBoundingClientRect().top + window.scrollY),
    };
  })()`);
  const allInQuick = Object.values(layout.out).every((v) => v === 'quick');
  check('五个工具 + 连本机勾选都在现场快捷卡内', allInQuick, JSON.stringify(layout.out));
  check('页头标题行已移除', layout.hasH2 === false);
  console.log(`  内容区起始 top：${layout.sectionTop}px`);

  // ---------------------------------------------------------------- ② 弹层定位
  console.log('\n============ ② 弹层定位（不被 transform 带偏） ============');
  // 点「开着的弹层内部」的按钮，绝不能全局 find：
  // 主内容区也有同文案按钮——公告区的「关闭」就在 QuickDeckCard 里，而 portal 弹层
  // 挂在 body 尾部，全局 find 按文档序先命中它 ⇒ 触发一次空文本公告推送，
  // busy='announce' 被占住约 2s，③ 的推送按钮落在 disabled 窗口里被点空
  // （实测复现：时间线显示 POST announce {"text":""} 后按钮立刻 DIS）。
  // 真实用户有遮罩挡着点不到外面，这是脚本自己的坑。
  const clickDialogBtn = (names) => ev(`(() => {
    const dlg = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!dlg) return 'no-dialog';
    const b = [...dlg.querySelectorAll('button')].find((x) => ${JSON.stringify(names)}.includes(x.textContent.trim()));
    if (!b) return 'no-button';
    b.click();
    return 'clicked';
  })()`);
  await ev(`(() => { const b = document.querySelector('[data-testid="cache-clear-btn"]'); if (b) b.click(); return 1; })()`);
  await sleep(500);
  const dlg = await ev(`(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { found: false };
    const box = d.querySelector('div');
    const r = (box || d).getBoundingClientRect();
    return {
      found: true,
      title: d.innerText.split('\\n')[0],
      cx: Math.round(r.left + r.width / 2),
      cy: Math.round(r.top + r.height / 2),
      vw: window.innerWidth, vh: window.innerHeight,
    };
  })()`);
  const centered = dlg.found && Math.abs(dlg.cx - dlg.vw / 2) < 40 && Math.abs(dlg.cy - dlg.vh / 2) < 60;
  check('清理缓存二次确认弹层居中', centered, `中心 ${dlg.cx},${dlg.cy} / 视口 ${dlg.vw},${dlg.vh}`);
  await clickDialogBtn(['取消']);
  await sleep(400);
  await ev(`(() => { const b = document.querySelector('[data-testid="tools-password"]'); if (b) b.click(); return 1; })()`);
  await sleep(600);
  const pwd = await ev(`(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    if (!d) return { found: false };
    const r = d.getBoundingClientRect();
    return { found: true, text: d.innerText.slice(0, 20), left: Math.round(r.left), top: Math.round(r.top) };
  })()`);
  check('密码弹层已打开且在视口内', pwd.found && pwd.left >= 0 && pwd.top >= 0, `「${pwd.text}」 @ ${pwd.left},${pwd.top}`);
  await clickDialogBtn(['取消', '关闭']);
  await sleep(400);

  // ---------------------------------------------------------------- ③ 公告自动关闭
  console.log('\n============ ③ 公告定时自动关闭（3 秒） ============');
  await ev(`(() => {
    const cb = document.querySelector('[data-testid="announce-autoclose"]');
    if (cb && !cb.checked) cb.click();
    const sec = document.querySelector('[data-testid="announce-autoclose-sec"]');
    if (sec) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(sec, '3');
      sec.dispatchEvent(new Event('input', { bubbles: true }));
    }
    return 1;
  })()`);
  await sleep(200);
  const before = await ev(`(() => {
    const sec = document.querySelector('[data-testid="announce-autoclose-sec"]');
    const cb = document.querySelector('[data-testid="announce-autoclose"]');
    return { sec: sec ? sec.value : 'missing', on: cb ? cb.checked : null };
  })()`);
  check('自动关闭设置项在推送按钮左侧', before.sec === '3' && before.on === true, `${before.sec}s 勾选=${before.on}`);

  await ev(`(() => {
    const input = document.querySelector('[data-testid="announce-input"]');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, '自动关闭测试公告');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return 1;
  })()`);
  await sleep(200);
  await ev(`(() => { const b = document.querySelector('[data-testid="announce-push"]'); if (b) b.click(); return 1; })()`);
  await sleep(1200);
  const pushed = await readStatus();
  check('推送后大屏公告有值', Boolean(pushed.announce), `「${pushed.announce}」`);
  /*
   * 轮询等公告清空（最多 8 秒），不要用固定 sleep(3200)：
   * 自动关闭是「前端 3s 定时器 → 调 closeAnnounce → 服务端清值」两跳，
   * 固定等 3.2 秒只留了 200ms 余量——dev 环境 + 无头浏览器负载一高就偶发假红
   * （2026-10-26 实测：功能正常、定时器确实触发，只是脚本读早了）。
   */
  let cleared = false;
  let lastAnnounce = pushed.announce;
  for (let i = 0; i < 16; i += 1) {
    await sleep(500);
    const s = await readStatus();
    lastAnnounce = s.announce;
    if (!s.announce) {
      cleared = true;
      break;
    }
  }
  check('约 3s 后公告自动关闭', cleared, cleared ? '' : `8s 后仍有「${lastAnnounce}」`);

  // ---------------------------------------------------------------- ④ 状态带
  console.log('\n============ ④ 状态带压缩 ============');
  // 判据量的是**徽标那一行**的高度，不是整个容器的高度。
  // 容器里还可能多出两段条件文案（IDLE/FROZEN 时的「停在照片墙第 N 张」、轮询降级提示），
  // 它们是**有意**另起一行的信息，不该算进「四枚徽标是否压成了一行」。
  const band = await ev(`(() => {
    const b = document.querySelector('[data-testid="screen-status-band"]');
    if (!b) return { found: false };
    const chips = [...b.querySelectorAll('[data-status]')].map((c) => ({ name: c.dataset.status, txt: c.innerText.replace(/\\s+/g, ' ') }));
    const boxes = [...b.querySelectorAll('[data-status]')].map((c) => c.getBoundingClientRect());
    // 所有徽标都必须落在同一行：用它们的 top 去重来判，比容器高度准
    const rows = [...new Set(boxes.map((r) => Math.round(r.top)))].length;
    const chipH = boxes.length ? Math.round(Math.max(...boxes.map((r) => r.height))) : 0;
    const extras = [...b.children].filter((c) => !c.hasAttribute('data-status')).length;
    return {
      found: true,
      rows,
      chipH,
      extras,
      h: chipH,
      totalH: Math.round(b.getBoundingClientRect().height),
      chips: chips.map((c) => c.name + '=' + c.txt),
    };
  })()`);
  check('四枚徽标压在同一行', band.found && band.rows === 1, `${band.rows} 行`);
  check('状态带高度 ≤ 32px', band.found && band.h <= 32,
    `${band.h}px（容器总高 ${band.totalH}px，另有 ${band.extras} 段条件文案）`);
  check('四项信息都在', band.found && band.chips.length === 4, band.chips ? band.chips.join(' / ') : 'n/a');

  // ---------------------------------------------------------------- ⑤ 折叠开关位置
  console.log('\n============ ⑤ 折叠开关在侧栏顶部 ============');
  const navPos = await ev(`(() => {
    const t = document.querySelector('[data-testid="nav-collapse-toggle"]');
    const first = document.querySelector('[data-testid="admin-sidebar"] nav button');
    if (!t || !first) return { found: false };
    const tr = t.getBoundingClientRect(), fr = first.getBoundingClientRect();
    return { found: true, toggleTop: Math.round(tr.top), firstNavTop: Math.round(fr.top), size: Math.round(tr.width) + 'x' + Math.round(tr.height) };
  })()`);
  check('折叠开关在导航项上方', navPos.found && navPos.toggleTop < navPos.firstNavTop, `开关 top=${navPos.toggleTop} < 首个导航 top=${navPos.firstNavTop}`);
  console.log(`  开关尺寸：${navPos.size}`);

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
  process.exitCode = fail > 0 ? 1 : 0;
} catch (e) {
  console.error('脚本异常：', e);
  process.exitCode = 3;
} finally {
  killTree(edge.pid);
}
