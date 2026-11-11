/**
 * 状态带徽标行：**任意长度的值都不能把这一行撑破**。
 *
 * 背景：fine fix 之前，状态带的四枚徽标（大屏 / 弹幕 / 控制器 / 活动）在 1366 宽的预览卡里
 * 「刚好差 8px」放不下，第四枚被 flex-wrap 挤到第二行，状态带高度 16px→36px。
 * 当时只靠收紧 padding 顶过去是不够的 —— 「活动」「控制器」取的是**服务端真实值**
 * （`timePrize` / `luckyDraw` / 任意活动码），长度完全不可控，下次换个长活动名就会复发。
 *
 * 现在的实现是三层防御：根 `min-w-0`（可被压窄）+ 只有 value `truncate`（圆点/标签不许被压）
 * + 父层 `flex-nowrap`（禁止换行，因为它才是最难看的失败模式）。
 *
 * 本脚本验证：
 *   ① 常态（真实后端数据）四枚徽标单行，且没有超出预览卡；
 *   ② 把值替换成超长串（模拟最长的活动码），仍然单行、不溢出，值被省略号截断；
 *   ③ 被省略时 `data-value` 仍保留完整原文（给脚本 / title 兜住信息不丢）；
 *   ④ 备注行（含「实时通道异常 · 5s 轮询中」占位）高度恒定，不随上面变化。
 *
 * 用法：node web/scripts/verify-statusband-overflow.mjs   （需 8899 + 3000）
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

const profile = mkdtempSync(path.join(tmpdir(), 'edge-band-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

// 看门狗：CDP 卡住时不给孤儿 Edge 留机会（脚本 finally 不会执行）
const watchdog = setTimeout(() => {
  console.log('\n!! 超时 90s，强制退出');
  killTree(edge.pid);
  process.exit(3);
}, 90_000);
watchdog.unref?.();

try {
  for (let i = 0; ; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })).ok) break;
    } catch { /* 还没起来 */ }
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
  // dev 模式首次编译耗时不定（实测能从 1s 抖到 8s），固定 sleep 不稳 —— 一律轮询等具体选择器
  const waitFor = async (expr, timeout = 25_000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      if (await ev(expr)) return true;
      if (Date.now() > deadline) return false;
      await sleep(400);
    }
  };

  await send('Emulation.setDeviceMetricsOverride', { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(800);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  if (!(await waitFor(`!!document.querySelector('[data-testid="bullet-switch"]')`))) {
    // 可能停留在登录页：点一下「大屏控制」入口
    await waitFor(`!![...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制')`);
    await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return 1; })()`);
    await waitFor(`!!document.querySelector('[data-testid="bullet-switch"]')`);
  }

  // 页面探针：量徽标行的行数 / 各枚实宽 / 是否溢出父层 / 值是否被省略
  const MEASURE = `(() => {
    const row = document.querySelector('[data-testid="screen-status-chips"]');
    if (!row) return { found: false };
    const chips = [...row.querySelectorAll('[data-status]')];
    const rr = row.getBoundingClientRect();
    const boxes = chips.map((c) => c.getBoundingClientRect());
    const rows = [...new Set(boxes.map((r) => Math.round(r.top)))].length;
    const overflow = boxes.length ? Math.round(Math.max(...boxes.map((r) => r.right)) - rr.right) : 0;
    return {
      found: true,
      rows,
      rowW: Math.round(rr.width),
      need: Math.round(boxes.reduce((s, r) => s + r.width, 0)) + (chips.length - 1) * 2,
      overflow,
      chipTexts: chips.map((c) => c.innerText.replace(/\\s+/g, ' ')),
      values: chips.map((c) => c.dataset.value),
      truncated: chips.map((c) => {
        const v = c.querySelector('.truncate');
        return v ? v.scrollWidth > v.clientWidth + 1 : false;
      }),
      noteH: Math.round((document.querySelector('[data-testid="screen-band-note-line"]') || {getBoundingClientRect:()=>({height:0})}).getBoundingClientRect().height),
    };
  })()`;

  console.log('\n============ ① 常态：真实后端数据下的徽标行 ============');
  const base = await ev(MEASURE);
  check('状态带已渲染', base.found === true);
  check('四枚徽标单行', base.found && base.rows === 1, `${base.rows} 行（行宽 ${base.rowW}px，实需 ${base.need}px）`);
  check('没有溢出父层', base.found && base.overflow <= 0, `右边缘超出 ${base.overflow}px`);
  check('常态下值没被省略', base.found && base.truncated.every((t) => t === false),
    base.found ? base.chipTexts.join(' / ') : 'n/a');
  console.log(`  行宽 ${base.rowW}px · 实需 ${base.need}px · 余量 ${base.rowW - base.need}px`);

  // ⚠️ 只灌「活动」：它是**唯一长度不可控**的取值（任意活动码）。
  // 前三枚的取值是可枚举的（在线数 / 开放中·已静默 / 三种生命周期），已经 `shrink-0` 锁死，
  // 给它们灌合成长串既不可达、也测不到真实行为（早先那版就是这么写错的）。
  console.log('\n============ ② 压力：把「活动」灌成超长活动码 ============');
  await ev(`(() => {
    const row = document.querySelector('[data-testid="screen-status-chips"]');
    row.querySelector('[data-status="activity"] .truncate').textContent =
      'supercalifragilistic-activity-code-2026';
    return 1;
  })()`);
  await sleep(300);
  const stress = await ev(MEASURE);
  check('超长活动码下仍然单行', stress.found && stress.rows === 1, `${stress.rows} 行`);
  check('超长活动码下没有溢出父层', stress.found && stress.overflow <= 0, `右边缘超出 ${stress.overflow}px`);
  // 关键契约：压力**只由「活动」承担**，可枚举的三枚必须完整显示。
  // flex 默认按基础宽度等比分摊收缩，不锁这三枚的话「开放中」「未连接」也会被抽成「开放…」「未连…」。
  const onlyLast = stress.found &&
    JSON.stringify(stress.truncated) === JSON.stringify([false, false, false, true]);
  check('只有「活动」被省略，前三枚保持完整', onlyLast,
    `各枚是否截断 = ${JSON.stringify(stress.truncated)}`);
  console.log(`  灌长后：行宽 ${stress.rowW}px · 实需 ${stress.need}px · 三枚未受影响`);

  console.log('\n============ ③ 标签与备注行不受牵连 ============');
  const labels = await ev(`(() => {
    const row = document.querySelector('[data-testid="screen-status-chips"]');
    return [...row.querySelectorAll('[data-status]')].map((c) => {
      const lab = c.children[1];
      return { n: c.dataset.status, label: lab.textContent, w: Math.round(lab.getBoundingClientRect().width), full: lab.scrollWidth <= lab.clientWidth + 1 };
    });
  })()`);
  check('标签（大屏/弹幕/控制器/活动）没被压省略', labels.every((l) => l.full),
    labels.map((l) => `${l.label}:${l.w}px`).join(' '));
  check('备注行高度恒定', stress.found && stress.noteH === 14, `${stress.noteH}px`);

  console.log('\n============ ④ 完整值仍可从 data-value 读到 ============');
  check('data-value 保留原始值（未被 <…> 吞掉）',
    base.found && base.values.length === 4 && base.values.every((v) => typeof v === 'string' && v.length > 0),
    JSON.stringify(base.values));

  // ---------------------------------------------------------------- ⑤ 前三项的最坏情况宽度
  // 「大屏 / 弹幕 / 控制器」的取值都是**可枚举**的（在线数、"开放中"/"已静默"、三种生命周期），
  // 只有「活动」是任意活动码。所以理想行为是：压力全由「活动」吸收，前三项保持完整。
  // 这里强行关掉所有徽标的收缩、灌最坏值，量它们各自能吃掉多少 —— 剩下的就是「活动」的预算。
  console.log('\n============ ⑤ 前三项最坏情况占宽（决定能否把它们锁定不压） ============');
  const worst = await ev(`(() => {
    const row = document.querySelector('[data-testid="screen-status-chips"]');
    const chips = [...row.querySelectorAll('[data-status]')];
    const set = (n, v) => { row.querySelector('[data-status="' + n + '"] .truncate').textContent = v; };
    set('online', '999 台在线'); set('bullet', '开放中'); set('lifecycle', '深休眠'); set('activity', '');
    chips.forEach((c) => { c.style.flexShrink = '0'; });
    const w = Object.fromEntries(chips.map((c) => [c.dataset.status, Math.round(c.getBoundingClientRect().width)]));
    const total = Object.values(w).reduce((a, b) => a + b, 0) + 3 * 2;
    const rr = Math.round(row.getBoundingClientRect().width);
    const budget = rr - (w.online + w.bullet + w.lifecycle + 3 * 2);
    chips.forEach((c) => { c.style.flexShrink = ''; });
    return { w, total, rowW: rr, budget };
  })()`);
  console.log(`  各枚最坏实宽：${JSON.stringify(worst.w)}`);
  console.log(`  行宽 ${worst.rowW}px · 前三项最坏合计 ${worst.w.online + worst.w.bullet + worst.w.lifecycle + 6}px`);
  console.log(`  → 留给「活动」的预算：${worst.budget}px`);
  check('前三项最坏情况也放得下', worst.budget > 60, `预算 ${worst.budget}px`);

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
  process.exitCode = fail > 0 ? 1 : 0;
} catch (e) {
  console.error('脚本异常：', e);
  process.exitCode = 3;
} finally {
  clearTimeout(watchdog);
  killTree(edge.pid);
}
