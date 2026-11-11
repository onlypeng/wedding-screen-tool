/**
 * 摇一摇「手动开轮」控制台 UI 冒烟（需 8899 后端 + 3000 前端）。
 *
 * 单测与接口验收盖不到「按钮到底渲染出来没有、点了有没有反应」这半边 ——
 * 这脚本就补这半边：
 *   ① 摇一摇的三枚控制按钮收在新的「互动控制台」卡里（已经不在现场快捷卡里了），
 *      旁边还有一枚进入设置的 ⚙；
 *   ② ⚙ → 点「手动开轮」→ 后端 status.shakeManual 跟着变，卡上的状态徽标也跟着说人话；
 *   ③ 手动模式下放开开关不会自动开局；点「开始新一轮」才真的开一轮；
 *   ④ 「结束本轮」立刻结算且停住（等 8 秒也不会自动接下一轮）；
 *   ⑤ 玩法暂停时「开始 / 结束」禁用。
 *
 * <p><b>选择器为什么用 {@code data-card} / {@code data-game} / {@code data-act}</b>：
 * 2026-10-10 起摇一摇从「现场快捷」搬到「互动控制台」卡，旧的 {@code data-testid}
 * 随之退役。这三个属性是给端到端脚本留的稳定落点 —— 比按钮文案可靠
 * （文案会随切换状态改写，例如「▶ 开放 ⇄ ⏸ 暂停」）。
 *
 * 用法：node web/scripts/verify-shake-console-ui.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9259;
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
const admin = async (p) => fetch(`${API}${p}`, {
  method: 'POST', headers: { Authorization: `Bearer ${token}` },
}).then((r) => r.json()).catch(() => null);
const status = async () => fetch(`${API}/admin/api/screen/status`, {
  headers: { Authorization: `Bearer ${token}` },
}).then((r) => r.json()).catch(() => null);
const shake = async () => fetch(`${API}/shake/state`).then((r) => r.json()).catch(() => null);

// 起始态：自动 + 开放（避免上一轮脚本留下的状态污染判据）
await admin('/admin/api/screen/shake-manual?manual=false');
await admin('/admin/api/screen/shake-switch?enabled=true');
await sleep(800);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-shake-'));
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
  await sleep(2500);
  await ev(`(() => { const b = document.querySelector('aside button[data-tab="screen"]'); if (b) b.click(); return 1; })()`);
  await sleep(4000);

  /** 互动控制台卡里「摇一摇」那一行的某个按钮 */
  const act = (name) => `[data-card="interact"] [data-game="shake"] [data-act="${name}"]`;

  // ---------------------------------------------------------------- ① 控件在位
  console.log('\n============ ① 摇一摇控制项落在「互动控制台」卡 ============');
  const where = await ev(`(() => {
    const row = document.querySelector('[data-card="interact"] [data-game="shake"]');
    const has = (a) => Boolean(row && row.querySelector('[data-act="' + a + '"]'));
    const out = {
      // 开轮 / 结算已合并成一枚按状态切换的按钮（2026-11-07）：
      // 任何一个时刻只该存在其中一枚，「两枚都在」就是合并没做干净
      toggle: [has('shake-start'), has('shake-stop')],
    };
    out.__switch = has('shake-switch') ? 'interact' : 'missing';
    out.__settings = row && row.querySelector('[data-settings="shake"]') ? 'interact' : 'missing';
    // 已经不在现场快捷卡里：那条老入口必须真的消失，否则现场会有两个地方能暂停
    out.__notInQuick = !document.querySelector('[data-card="quick"] [data-act^="shake-"]');
    return out;
  })()`);
  check('shake-switch 在互动控制台卡内', where.__switch === 'interact', where.__switch);
  check('开轮/结算只有一枚按钮（互斥渲染）',
    Array.isArray(where.toggle) && (where.toggle[0] !== where.toggle[1]),
    `start=${where.toggle?.[0]} stop=${where.toggle?.[1]}`);
  check('摇一摇行有 ⚙ 设置入口', where.__settings === 'interact', where.__settings);
  check('现场快捷卡里已无摇一摇入口', where.__notInQuick === true);

  // ---------------------------------------------------------------- ② 设置里切手动开轮
  console.log('\n============ ② ⚙ 设置 → 切到「手动开轮」 ============');
  await ev(`(() => { const b = document.querySelector('[data-card="interact"] [data-game="shake"] [data-settings="shake"]'); if (b) b.click(); return 1; })()`);
  await sleep(1200);
  const modalOpen = await ev(`(() => Boolean(document.querySelector('[role="dialog"] [data-shake-mode="manual"]')))()`);
  check('设置弹窗打开了（含开轮方式两枚按钮）', modalOpen === true);
  await ev(`(() => { const b = document.querySelector('[data-shake-mode="manual"]'); if (b) b.click(); return 1; })()`);
  await sleep(2500);
  check('后端 status.shakeManual=true', (await status())?.data?.shakeManual === true);
  await ev(`(() => { const b = document.querySelector('[role="dialog"] button[aria-label="关闭"]'); if (b) b.click(); return 1; })()`);
  await sleep(1200);
  const badge = await ev(`(() => { const e = document.querySelector('[data-game-state="shake"]'); return e ? e.textContent.trim() : null; })()`);
  check('卡上的状态徽标写明「手动开轮」', /手动开轮/.test(badge || ''), String(badge));

  // ---------------------------------------------------------------- ③ 开始新一轮
  console.log('\n============ ③ 点「开始新一轮」真的开了一轮 ============');
  // 先收摊，才看得出「手动模式下不会自动开局」
  await admin('/admin/api/screen/shake-switch?enabled=false');
  await sleep(1200);
  await admin('/admin/api/screen/shake-switch?enabled=true');
  await sleep(2500);
  let st = await shake();
  check('手动模式：放开后仍没开局（roundId=0）', st?.data?.roundId === 0, `roundId=${st?.data?.roundId}`);

  await ev(`(() => { const b = document.querySelector('${act('shake-start')}'); if (b) b.click(); return 1; })()`);
  await sleep(2000);
  st = await shake();
  check('点击后后端真的开了轮且 running=true',
    st?.data?.roundId > 0 && st?.data?.running === true,
    `roundId=${st?.data?.roundId} running=${st?.data?.running}`);

  // ---------------------------------------------------------------- ④ 结束本轮
  console.log('\n============ ④ 点「结束」立刻结算且停住 ============');
  await ev(`(() => { const b = document.querySelector('${act('shake-stop')}'); if (b) b.click(); return 1; })()`);
  await sleep(1500);
  st = await shake();
  const settledRound = st?.data?.roundId;
  check('running=false（已结算）', st?.data?.running === false);
  await sleep(8000);
  st = await shake();
  check('等 8 秒也没有自动接下一轮', st?.data?.roundId === settledRound,
    `${settledRound} → ${st?.data?.roundId}`);

  // ---------------------------------------------------------------- ⑤ 暂停后按钮禁用
  console.log('\n============ ⑤ 玩法暂停时「开始 / 结束」应禁用（点了也是白点） ============');
  await ev(`(() => { const b = document.querySelector('${act('shake-switch')}'); if (b) b.click(); return 1; })()`);
  await sleep(2500);
  const disabled = await ev(`(() => {
    const row = document.querySelector('[data-card="interact"] [data-game="shake"]');
    const round = row && row.querySelector('[data-act^="shake-s"]:not([data-act="shake-switch"])');
    return {
      act: round ? round.getAttribute('data-act') : null,
      disabled: round ? round.disabled : null,
      settings: (row && row.querySelector('[data-settings="shake"]') || {}).disabled,
    };
  })()`);
  // 暂停时轮次一定不在跑 ⇒ 那一枚应该是「▶ 新一轮」且禁用
  check('暂停后 那枚轮次按钮显示「开始」且禁用',
    disabled.act === 'shake-start' && disabled.disabled === true, JSON.stringify(disabled));
  check('⚙ 设置不受影响（「谁开局」与「能不能摇」不是一件事）', disabled.settings === false);

  // ---------------------------------------------------------------- 收尾
  await admin('/admin/api/screen/shake-manual?manual=false');
  await admin('/admin/api/screen/shake-switch?enabled=true');

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
  process.exitCode = fail === 0 ? 0 : 1;
} catch (e) {
  console.error('脚本异常：', e?.message || e);
  process.exitCode = 3;
} finally {
  killTree(edge.pid);
}
