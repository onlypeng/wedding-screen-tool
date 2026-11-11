/**
 * 私密锁（邀请函访问口令）端到端验收（需 8899 后端 + 3000 前端 + headless Edge）。
 *
 * 用法：node web/scripts/verify-invite-lock.mjs
 *
 * 功能：管理台给邀请函设一道访问口令，未解锁的访客看到口令屏而不是请柬；
 * 口令以哈希落库（明文永不进库、不进公开配置），校验走服务端 POST /invite/unlock
 * （同一 IP 60 秒最多 6 次，防 4 位口令被暴力试出）。
 *
 * 这里钉的事：
 *   ① 公开配置里只有哈希、没有明文（配置接口谁都能看，不能漏钥匙）；
 *   ② 服务端比较：错口令 -2 / 对口令 true / 空口令 -1 / 超限 -3；
 *   ③ 页面门：静态模板（film）与 classic 都弹门，输对才进；
 *   ④ 管理台：能看「有没有锁」、能设、能清；
 *   ⑤ **跑完必须还原**：口令清掉，回到「无锁」原状（共享配置，别留给下一轮）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..');
const ROOT = path.resolve(WEB, '..');
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB_BASE = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const PORT = 9396;
const WATCHDOG_MS = 300_000;
const CODE = '5201314';

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '\u2713' : '\u2717'} ${name}${extra ? ' \u00b7 ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ================================================================ ① 静态
console.log('\n============ ① 静态：代码/白名单/代理/管理台入口齐全 ============');
const ctrl = readFileSync(path.join(ROOT,
  'server/weddingServer/src/main/java/vip/maosi/weddingServer/controller/InviteGuestController.java'), 'utf8');
check('InviteGuestController 有 /invite/unlock（服务端比较）',
  /@PostMapping\("\/unlock"\)/.test(ctrl));
check('口令哈希工具存在（pepper + 常量时间比较）',
  /class AccessCodeCrypto/.test(readFileSync(path.join(ROOT,
    'server/weddingServer/src/main/java/vip/maosi/weddingServer/util/AccessCodeCrypto.java'), 'utf8')));

const svc = readFileSync(path.join(ROOT,
  'server/weddingServer/src/main/java/vip/maosi/weddingServer/service/SiteSettingService.java'), 'utf8');
check('保存链路：明文只在请求里，落库前换哈希',
  /transformAccessCode\(patchNode, storedNode\)/.test(svc)
  && /put\("accessCodeHash", AccessCodeCrypto\.hash\(code\)\)/.test(svc));

const yamls = ['application.yaml', 'application-dev.yaml', 'application-prod.yaml']
  .map((f) => [f, readFileSync(path.join(ROOT, 'server/weddingServer/src/main/resources', f), 'utf8')])
  .concat([['application-test.yaml', readFileSync(path.join(ROOT,
    'server/weddingServer/src/test/resources/application-test.yaml'), 'utf8')]]);
check('白名单 4 份 yaml 都登记了 /invite/unlock',
  yamls.every(([, src]) => src.includes('- /invite/unlock')),
  yamls.filter(([, src]) => !src.includes('- /invite/unlock')).map(([f]) => f).join(',') || '4/4');

const nextCfg = readFileSync(path.join(WEB, 'next.config.mjs'), 'utf8');
check('next rewrites 登记 /invite/unlock（宾客页同源调用）',
  /source:\s*'\/invite\/unlock'/.test(nextCfg));
const checklist = readFileSync(path.join(WEB, 'deploy-checklist.md'), 'utf8');
check('deploy-checklist Nginx 段登记 /invite/unlock',
  /location = \/invite\/unlock/.test(checklist));

const common = readFileSync(path.join(WEB, 'public/invite/public/js/invite-common.js'), 'utf8');
check('静态页门：installAccessGate + /invite/unlock 调用',
  /function installAccessGate/.test(common) && /'\/invite\/unlock'/.test(common));
check('静态页门：解锁记忆按哈希做 key（换口令自动失效）',
  /wedding:invite-unlock:' \+ hash/.test(common));
check('静态页门：编辑预览不锁（__edit=1）',
  /qs\('__edit'\) === '1'\) return/.test(common));

const gate = readFileSync(path.join(WEB, 'src/components/invitation/AccessGate.tsx'), 'utf8');
check('classic 门：AccessGate 组件 + 同一套哈希 key',
  /wedding:invite-unlock:' \+ hash/.test(gate) && /'\/invite\/unlock'/.test(gate));
const client = readFileSync(path.join(WEB, 'src/components/invitation/InvitationClient.tsx'), 'utf8');
check('classic 门：挂进客户端树', /<AccessGate>/.test(client));

const css = readFileSync(path.join(WEB, 'src/app/globals.css'), 'utf8');
check('门的样式两处一致（globals.css 有 .inv-gate）', /\.inv-gate\s*\{/.test(css));

const cardSrc = readFileSync(path.join(WEB, 'src/components/admin/AccessCodeCard.tsx'), 'utf8');
check('管理台：AccessCodeCard（只看有没有锁、能设能清）',
  /access-code-card/.test(cardSrc) && /saveSiteSetting/.test(cardSrc));

// ================================================================ ② 端到端
console.log('\n============ ② 端到端：设口令 → 弹门 → 校验 → 解锁 → 还原 ============');
const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
const setCode = async (code) => {
  const r = await fetch(`${API}/admin/api/setting/public`, {
    method: 'POST', headers: auth, body: JSON.stringify({ invite: { accessCode: code } }),
  });
  return (await r.json())?.code === 200;
};
const publicCfg = async () =>
  (await (await fetch(`${API}/config/public`, { cache: 'no-store' })).json())?.data ?? {};

check('设置口令成功', await setCode(CODE));

// ---- ②a 公开配置：只有哈希，没有明文
const cfg = await publicCfg();
const hash = cfg?.invite?.accessCodeHash ?? '';
check('②a：公开配置出现 accessCodeHash（门的存在依据）', hash.length === 64, `len=${hash.length}`);
check('②a：公开配置里没有明文口令（配置接口谁都能看）',
  !JSON.stringify(cfg).includes(CODE), '明文不应出现在配置响应里');

// ---- ②b 服务端校验
const unlock = async (code, ip) =>
  (await (await fetch(`${API}/invite/unlock`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
    body: JSON.stringify({ code }),
  })).json());
const wrong = await unlock('000000', '10.2.0.1');
check('②b：错口令 → code -2', wrong?.code === -2, `msg=${wrong?.msg}`);
const right = await unlock(` ${CODE} `, '10.2.0.2');   // 首尾空格不算错
check('②b：对口令（含首尾空格）→ data true', right?.code === 200 && right?.data === true);
const empty = await unlock('', '10.2.0.3');
check('②b：空口令 → code -1', empty?.code === -1);
// 限流：同 IP 第 7 次必 -3（前 6 次错口令）
for (let i = 0; i < 6; i++) await unlock('nope', '10.2.0.4');
const limited = await unlock(CODE, '10.2.0.4');
check('②b：同 IP 60 秒第 7 次 → code -3（暴力防护）', limited?.code === -3, `msg=${limited?.msg}`);

// ---- ②c 页面门（CDP）
const profile = mkdtempSync(path.join(tmpdir(), 'edge-lock-'));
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

/**
 * 门探针：门在不在、错误文案。
 *
 * <p>★ 门不在时必须返回 null（falsy）：waitFor 的判据是「真值即就绪」，
 *   返回一个 {gate:false} 的对象会让它第一轮就「成功」返回 —— 页面还在
 * 加载，门根本没出现，断言却拿着假结果去判（本脚本第一版就栽在这）。
 */
const GATE_PROBE = `(() => {
  const gate = document.querySelector('[data-testid="invite-access-gate"]');
  if (!gate) return null;
  return {
    gate: true,
    err: (document.querySelector('[data-testid="invite-gate-err"]') || {}).textContent || '',
  };
})()`;

/** 起一个 CDP 会话，返回 {send, ev, kill} */
async function openSession(port) {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${port}/json/version`)).ok) break; } catch { /* wait */ }
    if (i > 60) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json())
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
    { width: 430, height: 900, deviceScaleFactor: 2, mobile: true }, sid);
  // send 绑死本会话的 sessionId：页面级命令（Page.navigate 等）漏了 sid
  // 会打到浏览器级 target 上，表现为「导航静默无效、探针全假红」
  const bound = (method, params = {}) => send(method, params, sid);
  return { send: bound, ev };
}

/** 轮询等表达式为真 */
async function waitFor(ev, expr, label, timeoutMs = 40_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await ev(expr);
    if (v && !v.__err) return v;
    await sleep(400);
  }
  console.log(`  \u26a0 等待超时（${label}）`);
  return null;
}

/** 在门的输入框里打字并提交（原生 setter + input 事件，React 受控才认） */
async function typeAndSubmit(ev, code) {
  await ev(`(() => {
    const input = document.querySelector('[data-testid="invite-gate-input"]');
    if (!input) return 'no-input';
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(code)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return 'typed';
  })()`);
  await sleep(200);
  await ev(`document.querySelector('[data-testid="invite-gate-submit"]').click()`);
}

try {
  // ---- ②c 静态模板页：门出现、错口令拦、对口令进
  const c = await openSession(PORT);
  await c.send('Page.navigate', { url: `${WEB_BASE}/invite/film/?__noframe=1` });
  const g1 = await waitFor(c.ev, GATE_PROBE, '②c: 静态页门');
  check('②c：静态模板页弹出口令屏', !!g1 && g1.gate === true);

  await typeAndSubmit(c.ev, '000000');
  await sleep(1200);
  const g2 = await c.ev(GATE_PROBE);
  check('②c：错口令被拦（门还在 + 错误文案）',
    !!g2 && g2.gate === true && g2.err.length > 0, `err=${JSON.stringify(g2?.err)}`);

  await typeAndSubmit(c.ev, CODE);
  const g3 = await waitFor(c.ev,
    `(() => { const g = document.querySelector('[data-testid="invite-access-gate"]');
       return g ? null : (document.querySelector('.tpl-cover') ? 'in' : null); })()`, '②c: 解锁进站');
  check('②c：对口令 → 门消失、封面可见', g3 === 'in');

  // ---- ②d classic 页：新会话（localStorage 隔离）同样弹门
  // 注意：/invitation 只在「布局=classic」时才渲染 React 页，否则 307 跳去静态
  // 模板（那正是 ②c 测的）—— 所以这里临时把布局切成 classic，测完还原。
  const cfgLayout = (await publicCfg())?.invite?.layout || 'film';
  let layoutSwitched = false;
  if (cfgLayout !== 'classic') {
    const r = await fetch(`${API}/admin/api/setting/public`, {
      method: 'POST', headers: auth, body: JSON.stringify({ invite: { layout: 'classic' } }),
    });
    layoutSwitched = (await r.json())?.code === 200;
  }
  try {
    const d = await openSession(PORT);
    // 同一浏览器 profile 的 target 之间共享 localStorage：②c 在第一个 target 里
    // 解锁过（写下了哈希 key 的标记），第二个 target 会继承它 ⇒ 门直接不渲染。
    // 导航前把解锁标记清掉，才能验到「未解锁访客看到门」这条。
    await d.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `try { Object.keys(localStorage)
        .filter((k) => k.indexOf('wedding:invite-unlock:') === 0)
        .forEach((k) => localStorage.removeItem(k)); } catch (e) {}`,
    });
    await d.send('Page.navigate', { url: `${WEB_BASE}/invitation?__noframe=1` });
    const g4 = await waitFor(d.ev,
      `!!document.querySelector('[data-testid="invite-access-gate"]')`, '②d: classic 门', 60_000);
    check('②d：classic 页同样弹门', g4 === true);
  } finally {
    if (layoutSwitched) {
      await fetch(`${API}/admin/api/setting/public`, {
        method: 'POST', headers: auth, body: JSON.stringify({ invite: { layout: cfgLayout } }),
      });
    }
  }

  // ---- ②e 换口令即失效：改个口令，旧解锁记忆不该放行
  await setCode('999888');
  await c.send('Page.navigate', { url: `${WEB_BASE}/invite/film/?__noframe=1` });
  const g5 = await waitFor(c.ev, GATE_PROBE, '②e: 换口令后重新上锁');
  check('②e：口令一换，旧解锁记忆失效（重新弹门）', !!g5 && g5.gate === true);
} finally {
  killTree(edge.pid);
}

// ---- ②f 管理台 UI：能看到「有没有锁」并能清除
const adminOk = await (async () => {
  const p2 = mkdtempSync(path.join(tmpdir(), 'edge-lock-admin-'));
  const port2 = PORT + 1;
  const e2 = spawn(EDGE, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${port2}`, `--user-data-dir=${p2}`, 'about:blank',
  ], { stdio: 'ignore' });
  try {
    const a = await openSession(port2);
    // 预置 admin token（wedding_admin_token 是本项目既有约定）
    await a.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `try { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); } catch (e) {}`,
    });
    await a.send('Page.navigate', { url: `${WEB_BASE}/admin` });
    const shell = await waitFor(a.ev, `!!document.querySelector('[data-tab="invite"]')`, '②f: 管理台骨架', 60_000);
    if (!shell) return 'no-shell';
    await a.ev(`document.querySelector('[data-tab="invite"]').click()`);
    const dialogBtn = await waitFor(a.ev,
      `!!document.querySelector('[data-testid="open-public-settings"]')`, '②f: 邀请函页', 60_000);
    if (!dialogBtn) return 'no-invite-tab';
    await a.ev(`document.querySelector('[data-testid="open-public-settings"]').click()`);
    const card = await waitFor(a.ev,
      `!!document.querySelector('[data-testid="access-code-card"]')`, '②f: 口令卡', 20_000);
    if (!card) return 'no-card';
    const status1 = await a.ev(
      `document.querySelector('[data-testid="access-code-status"]').textContent`);
    // 点「清除口令」（当前是 999888 设着的状态）
    await a.ev(`document.querySelector('[data-testid="access-code-clear"]').click()`);
    await sleep(2500);
    const status2 = await a.ev(
      `document.querySelector('[data-testid="access-code-status"]').textContent`);
    return { status1, status2 };
  } finally {
    killTree(e2.pid);
  }
})();

if (typeof adminOk === 'string') {
  check('②f：管理台口令卡可操作', false, adminOk);
} else if (adminOk) {
  check('②f：管理台显示「已设置」，清除后变「未设置」',
    adminOk.status1 === '已设置' && adminOk.status2 === '未设置',
    `${adminOk.status1} → ${adminOk.status2}`);
}

// ---- 还原：确保回到「无锁」原状
check('还原：口令已清除（回到无锁原状）', await setCode(''));
const cfgAfter = await publicCfg();
check('还原：公开配置的 accessCodeHash 为空',
  (cfgAfter?.invite?.accessCodeHash ?? '') === '');

console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
process.exitCode = fail === 0 ? 0 : 1;
