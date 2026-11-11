/**
 * 大屏控制 · 「互动控制台」卡的 UI 冒烟（需 8899 后端 + 3000 前端）。
 *
 * 接口层验收（`verify-games.mjs`）盖不到「卡到底渲染出来没有、按钮点了有没有反应」——
 * 这脚本补这半边：
 *   ① 「大屏控制」里出现「互动控制台」卡，四行玩法（摇一摇 / 问答 / 接福气 / 投票）
 *      每行都有操作按钮与一枚 ⚙ 设置；
 *   ② ⚙ 里改「作答时长」→ 点「开始」时这个时长真的发出去了（设置不是摆设）；
 *   ③ 点「开始」→ 后端真的开了一轮（不是只有本地动画）；
 *   ④ 点「公布」→ 答案下标从 -1 变成真值（答案不外泄那条链走通）；
 *   ⑤ 点「结束」→ 后端 running=false；另两款的开停也在各自行里。
 *
 * <p><b>它刻意按 {@code data-card="interact"} 找按钮，不按页面标题找</b>：
 * 2026-10-10 起这三款玩法从独立的「互动游戏」Tab 收进大屏控制的一张卡里。
 * 若哪天有人把它们挪回现场快捷区或又单开一页，这里要能红。
 *
 * 用法：node web/scripts/verify-games-console-ui.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9263;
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
const admin = async (p, body) => fetch(`${API}${p}`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(body ?? {}),
}).then((r) => r.json()).catch(() => null);
const gstate = async (kind) => fetch(`${API}/${kind}/state`).then((r) => r.json()).catch(() => null);

// 起始态：三款都开放且已收摊（脚本可复跑）
for (const k of ['quiz', 'catch', 'vote']) {
  await admin(`/admin/api/games/${k}/switch?on=true`);
  await admin(`/admin/api/games/${k}/clear`);
}
await sleep(600);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-games-'));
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
  await sleep(3000);
  await ev(`(() => { const b = document.querySelector('aside button[data-tab="screen"]'); if (b) b.click(); return 1; })()`);
  await sleep(4000);

  // ---------------------------------------------------------------- ① 卡与四行
  console.log('\n============ ① 大屏控制里有「互动控制台」卡 ============');
  const card = await ev(`(() => {
    const c = document.querySelector('[data-card="interact"]');
    if (!c) return null;
    const rows = [...c.querySelectorAll('[data-game]')].map(r => ({
      game: r.dataset.game,
      acts: [...r.querySelectorAll('[data-act]')].length,
      settings: !!r.querySelector('[data-settings]'),
    }));
    return { title: c.querySelector('h3')?.textContent?.trim(), rows };
  })()`);
  check('互动控制台卡渲染出来了', !!card, card ? `标题「${card.title}」` : '未找到');
  check('卡上有四行玩法', card?.rows?.length === 4, (card?.rows || []).map((r) => r.game).join('/'));
  check('每行都有操作按钮', (card?.rows || []).every((r) => r.acts >= 2),
    (card?.rows || []).map((r) => `${r.game}:${r.acts}`).join(' '));
  check('每行都有 ⚙ 设置入口', (card?.rows || []).every((r) => r.settings),
    (card?.rows || []).map((r) => `${r.game}:${r.settings}`).join(' '));

  /** 某一行当前存在哪些动作按钮（用于确认「开始/结束互斥」） */
  const actsOf = (game) => ev(`(() => [...document.querySelectorAll('[data-card="interact"] [data-game="${game}"] [data-act]')].map((b) => b.dataset.act))()`);

  /** 点某一行的某个动作按钮 */
  const clickAct = (game, act) => ev(`(() => {
    const b = document.querySelector('[data-card="interact"] [data-game="${game}"] [data-act="${act}"]');
    if (!b) return 'no-btn';
    b.click();
    return 'ok';
  })()`);

  // ---------------------------------------------------------------- ② 设置里的时长真的发出去
  console.log('\n============ ② ⚙ 设置里改的时长，开局时真的带上了 ============');
  await ev(`(() => { const b = document.querySelector('[data-card="interact"] [data-game="quiz"] [data-settings="quiz"]'); if (b) b.click(); return 1; })()`);
  await sleep(1400);
  const setDur = await ev(`(() => {
    const el = document.querySelector('[role="dialog"] input[type="number"]');
    if (!el) return 'no-input';
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, '20');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()`);
  check('设置弹窗里有可填写的时长输入', setDur === 'ok', String(setDur));
  await sleep(600);
  await ev(`(() => { const b = document.querySelector('[role="dialog"] button[aria-label="关闭"]'); if (b) b.click(); return 1; })()`);
  await sleep(900);

  // ---------------------------------------------------------------- ③ 开始
  console.log('\n============ ③ 点「开始」真的开了一轮 ============');
  check('问答行有开始按钮', (await clickAct('quiz', 'quiz-start')) === 'ok');
  await sleep(2200);
  let q = (await gstate('quiz')).data;
  check('后端 roundId>0 且 running=true', q?.roundId > 0 && q?.running === true,
    `roundId=${q?.roundId} running=${q?.running}`);
  check('设置里填的 20 秒真的生效', q?.durationSec === 20, `durationSec=${q?.durationSec}`);
  check('未公布前 answerIndex=-1', q?.answerIndex === -1, `answerIndex=${q?.answerIndex}`);
  // 开/停合并后：跑起来那一刻，行里的「开始」必须变成「结束」，且两者不同时存在
  const runningActs = await actsOf('quiz');
  check('进行中：那枚按钮切换成「结束」（开始已消失）',
    runningActs.includes('quiz-stop') && !runningActs.includes('quiz-start'),
    runningActs.join(','));

  // ---------------------------------------------------------------- ④ 公布
  console.log('\n============ ④ 点「公布」答案才外泄 ============');
  check('问答行有公布按钮', (await clickAct('quiz', 'quiz-reveal')) === 'ok');
  await sleep(1800);
  q = (await gstate('quiz')).data;
  check('公布后 answerIndex 不再是 -1', q?.answerIndex !== -1, `answerIndex=${q?.answerIndex}`);

  // ---------------------------------------------------------------- ⑤ 结束
  console.log('\n============ ⑤ 点「结束」立刻结算 ============');
  check('问答行有结束按钮', (await clickAct('quiz', 'quiz-stop')) === 'ok');
  await sleep(1800);
  q = (await gstate('quiz')).data;
  check('后端 running=false', q?.running === false, `running=${q?.running}`);
  // 结算之后必须切回「开始」，否则下一轮就没入口了（合并按钮最容易漏的那一半）
  let settledActs = [];
  for (let i = 0; i < 12; i += 1) {
    await sleep(400);
    settledActs = await actsOf('quiz');
    if (settledActs.includes('quiz-start')) break;
  }
  check('已结束：按钮切回「开始」（结束已消失）',
    settledActs.includes('quiz-start') && !settledActs.includes('quiz-stop'),
    settledActs.join(','));
  await clickAct('quiz', 'quiz-clear');
  await sleep(1200);

  // ---------------------------------------------------------------- ⑥ 另两款
  console.log('\n============ ⑥ 另两款的开停也在各自行里 ============');
  check('接福气行有开始按钮', (await clickAct('catch', 'catch-start')) === 'ok');
  await sleep(2200);
  const c = (await gstate('catch')).data;
  check('接福气真的开了轮', c?.roundId > 0 && c?.running === true, `roundId=${c?.roundId}`);
  // 按钮在忙碌期间是 disabled 的（防连点）：JS 的 btn.click() 不穿透 disabled，
  // 所以两次操作之间必须留出请求往返时间，否则第二次点击压根不会发请求。
  await clickAct('catch', 'catch-clear');
  await sleep(1500);

  check('投票行有发起按钮', (await clickAct('vote', 'vote-start')) === 'ok');
  await sleep(2200);
  const v = (await gstate('vote')).data;
  check('投票真的开了轮', v?.roundId > 0 && v?.running === true, `roundId=${v?.roundId}`);
  await clickAct('vote', 'vote-clear');
  await sleep(1200);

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
