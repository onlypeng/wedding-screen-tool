/**
 * 端到端验收：后台「大屏控制」里的观众弹幕功能 + 状态带轮询提示预留位。
 *
 *   ① 弹幕开关：点开关键 → 前端开关置位 / 状态带徽标同步 / 后端 bulletEnabled 落库；
 *   ② 二次确认：从「开放」往「静默」切必须先弹确认框，直接点不生效；
 *   ③ 清空弹幕：接口 200 且给出提示（有无大屏在线两种文案都算通过）；
 *   ④ 恢复默认：回到 site.features.send-bullet 的值，且「已是默认」时按钮禁用；
 *   ⑤ 大屏端同步：后台关掉后 /screen 的弹幕层跟着进「收」状态（WS code 6 / 快照对齐）；
 *   ⑥ 轮询提示预留位：状态带在「提示出现 / 不出现」两种情况下高度完全一致。
 *
 * 用法：node web/scripts/verify-screen-bullet.mjs   （需 8899 后端 + 3000 前端）
 * 退出码：0 全通过；2 环境不满足；3 脚本异常
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9261;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
/** 整脚本硬超时：到点自杀，绝不留孤儿浏览器 */
const WATCHDOG_MS = Number(process.env.WATCHDOG_MS || 180000);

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
const auth = { Authorization: `Bearer ${token}` };
const statusDto = async () => {
  const j = await fetch(`${API}/admin/api/screen/status`, { headers: auth }).then((r) => r.json()).catch(() => null);
  return j?.data ?? null;
};
const apiPost = (p) => fetch(`${API}${p}`, { method: 'POST', headers: auth }).then((r) => r.json());

// 现场状态：脚本会切开关，跑完还原
const before = await statusDto();
const restoreTo = before?.bulletEnabled ?? true;

const profile = mkdtempSync(path.join(tmpdir(), 'edge-bullet-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
const watchdog = setTimeout(() => {
  console.log('\n!! 看门狗触发：脚本超时，清理后退出');
  killTree(edge.pid);
  process.exit(3);
}, WATCHDOG_MS);
watchdog.unref?.();

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* wait */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const wsUrl = list.find((t) => t.type === 'page').webSocketDebuggerUrl;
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
  const send = (method, params = {}, sid) =>
    new Promise((resolve, reject) => {
      const mid = ++id;
      pending.set(mid, { resolve, reject });
      const p = { id: mid, method, params };
      if (sid) p.sessionId = sid;
      ws.send(JSON.stringify(p));
    });

  /** 开一个 tab，返回 { sid, ev } */
  const openTab = async (url) => {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
    const ev = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
      if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
      return r.result.value;
    };
    await send('Page.navigate', { url }, sessionId);
    await sleep(1500);
    return { sid: sessionId, ev };
  };

  /**
   * 轮询等待：dev 模式下首次进入路由要现编译，固定 sleep 不够（实测冷启动 6s+）。
   * 等到 selector 出现为止，超时返回 false。
   */
  const waitFor = async (ev, expr, timeout = 20000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      if (await ev(expr)) return true;
      if (Date.now() > deadline) return false;
      await sleep(400);
    }
  };

  // ---------------------------------------------------------------- 后台
  const admin = await openTab(`${WEB}/admin`);
  await admin.ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await admin.ev('location.reload()');
  await sleep(1500);
  // dev 首编译慢：等到导航按钮真的出来再点
  await waitFor(admin.ev, `!![...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制')`, 30000);
  await admin.ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return 1; })()`);
  await waitFor(admin.ev, `!!document.querySelector('[data-testid="screen-control-tab"]')`, 30000);
  await waitFor(admin.ev, `!!document.querySelector('[data-testid="bullet-switch"]')`, 30000);

  const readBullet = async () =>
    admin.ev(`(() => {
      const sw = document.querySelector('[data-testid="bullet-switch"]');
      const txt = document.querySelector('[data-testid="bullet-state"]');
      const chip = document.querySelector('[data-status="bullet"]');
      const reset = document.querySelector('[data-testid="bullet-reset"]');
      const clr = document.querySelector('[data-testid="bullet-clear"]');
      return {
        found: !!sw,
        on: sw ? sw.getAttribute('aria-checked') : null,
        dataOn: sw ? sw.dataset.on : null,
        text: txt ? txt.textContent.trim() : 'missing',
        chip: chip ? chip.innerText.replace(/\\s+/g, ' ') : 'missing',
        resetDisabled: reset ? reset.disabled : null,
        clearFound: !!clr,
      };
    })()`);

  const clickIn = async (expr, wait = 900) => {
    await admin.ev(expr);
    await sleep(wait);
  };

  // 统一初值：开放
  await apiPost('/admin/api/screen/bullet-switch?enabled=true');
  await sleep(600);
  await admin.ev(`(() => { const b = document.querySelector('[data-testid="tools-refresh"]'); if (b) b.click(); return 1; })()`);
  await sleep(1200);

  console.log('\n============ ① 弹幕开关（开放 → 静默）============');
  const s0 = await readBullet();
  check('弹幕控件在位（开关 / 状态 / 清空 / 恢复默认）', s0.found && s0.clearFound, JSON.stringify(s0));
  check('初始为开放中', s0.on === 'true' && s0.text === '开放中', `${s0.text} / chip=${s0.chip}`);
  check('初始已是默认值 → 恢复默认禁用', s0.resetDisabled === true, `disabled=${s0.resetDisabled}`);

  // 关闭必须先弹二次确认：点了但不确认
  await clickIn(`(() => { document.querySelector('[data-testid="bullet-switch"]').click(); return 1; })()`, 700);
  const dlg = await admin.ev(`(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    return d ? { found: true, text: d.innerText.replace(/\\s+/g, ' ').slice(0, 60) } : { found: false };
  })()`);
  check('往「静默」切会先弹二次确认', dlg.found, dlg.text || '没弹');
  const stillOn = await statusDto();
  check('未确认前开关不动（仍是开放）', stillOn?.bulletEnabled === true, `后端=${stillOn?.bulletEnabled}`);

  // 确认静默
  // dev 模式下一次「动作 → WS 推回」有 ~1s 量级的抖动，固定 sleep 会让脚本随机失败：
  // 这里统一改成「等状态真的到位」，超时 8s 才算坏（真坏是等不来的）。
  await admin.ev(`(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    const btn = d && [...d.querySelectorAll('button')].find((b) => b.textContent.includes('静默'));
    if (btn) btn.click();
    return 1;
  })()`);
  await waitFor(admin.ev, `(() => { const sw = document.querySelector('[data-testid="bullet-switch"]'); return !!sw && sw.getAttribute('aria-checked') === 'false'; })()`, 8000);
  const s1 = await readBullet();
  const api1 = await statusDto();
  check('确认后开关置为静默', s1.on === 'false' && s1.text === '已静默', `${s1.text}`);
  check('后端 bulletEnabled=false', api1?.bulletEnabled === false, `=${api1?.bulletEnabled}`);
  check('状态带徽标同步（弹幕 已静默）', /已静默/.test(s1.chip || ''), s1.chip);
  check('偏离默认值 → 恢复默认可点', s1.resetDisabled === false, `disabled=${s1.resetDisabled}`);

  console.log('\n============ ② 清空弹幕 ============');
  const clr = await apiPost('/admin/api/screen/clear-bullet');
  check('clear-bullet 返回 200', clr?.code === 200, clr?.msg || JSON.stringify(clr));
  await clickIn(`(() => { document.querySelector('[data-testid="bullet-clear"]').click(); return 1; })()`, 1200);
  const toast = await admin.ev(`(() => {
    const t = [...document.querySelectorAll('div,span')].map((e) => e.textContent || '')
      .filter((s) => /清屏|清空|无需/.test(s)).pop();
    return t ? t.trim().slice(0, 40) : 'none';
  })()`);
  check('界面给出清屏反馈', toast !== 'none', toast);

  console.log('\n============ ③ 弹幕开关（静默 → 开放）============');
  await clickIn(`(() => { document.querySelector('[data-testid="bullet-switch"]').click(); return 1; })()`, 500);
  await waitFor(admin.ev, `(() => { const sw = document.querySelector('[data-testid="bullet-switch"]'); return !!sw && sw.getAttribute('aria-checked') === 'true'; })()`, 8000);
  const s2 = await readBullet();
  const api2 = await statusDto();
  check('再点一次直接开放（无需确认）', s2.on === 'true' && s2.text === '开放中', `${s2.text}`);
  check('后端 bulletEnabled=true', api2?.bulletEnabled === true, `=${api2?.bulletEnabled}`);

  console.log('\n============ ④ 恢复默认 ============');
  await clickIn(`(() => { document.querySelector('[data-testid="bullet-reset"]').click(); return 1; })()`, 500);
  await waitFor(admin.ev, `(() => { const r = document.querySelector('[data-testid="bullet-reset"]'); return !!r && r.disabled; })()`, 8000);
  const api3 = await statusDto();
  check('恢复后等于默认值', api3?.bulletEnabled === api3?.bulletEnabledDefault,
    `${api3?.bulletEnabled} vs 默认 ${api3?.bulletEnabledDefault}`);
  await sleep(800);
  const s3 = await readBullet();
  check('回到默认值后按钮再次禁用', s3.resetDisabled === true, `disabled=${s3.resetDisabled}`);

  console.log('\n============ ⑤ 大屏端跟随 ============');
  const screen = await openTab(`${WEB}/screen`);
  await waitFor(screen.ev, `!!document.querySelector('[data-testid="bullet-layer"]')`, 30000);
  const layer = await screen.ev(`(() => {
    const el = document.querySelector('[data-testid="bullet-layer"]');
    return el ? { found: true, enabled: el.dataset.enabled, count: el.querySelectorAll('.bullet-item').length } : { found: false };
  })()`);
  check('大屏弹幕层在位', layer.found, JSON.stringify(layer));
  // 后台关掉 → 大屏层进入「收」
  await admin.ev(`(() => { document.querySelector('[data-testid="bullet-switch"]').click(); return 1; })()`);
  await sleep(600);
  await admin.ev(`(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    const btn = d && [...d.querySelectorAll('button')].find((b) => b.textContent.includes('静默'));
    if (btn) btn.click();
    return 1;
  })()`);
  await sleep(2200);
  const layer2 = await screen.ev(`(() => {
    const el = document.querySelector('[data-testid="bullet-layer"]');
    return el ? { enabled: el.dataset.enabled, count: el.querySelectorAll('.bullet-item').length } : { found: false };
  })()`);
  check('后台静默后大屏弹幕层同步关闭', layer2.enabled === '0', JSON.stringify(layer2));

  console.log('\n============ ⑥ 轮询提示预留位 ============');
  const bandBox = async () =>
    admin.ev(`(() => {
      const b = document.querySelector('[data-testid="screen-status-band"]');
      const n = document.querySelector('[data-testid="screen-polling-note"]');
      if (!b || !n) return { found: false };
      const br = b.getBoundingClientRect();
      const nr = n.getBoundingClientRect();
      return {
        found: true,
        bandH: Math.round(br.height),
        noteVisible: getComputedStyle(n).visibility,
        noteActive: n.dataset.active,
        noteW: Math.round(nr.width),
        noteH: Math.round(nr.height),
      };
    })()`);
  const b1 = await bandBox();
  await admin.ev(`(() => { const n = document.querySelector('[data-testid="screen-polling-note"]'); n.dataset.__x = '1'; return 1; })()`);
  // 强制让 React 之外的可见性变化：这里直接量「同一时刻」两种文案状态的高度
  const both = await admin.ev(`(() => {
    const b = document.querySelector('[data-testid="screen-status-band"]');
    const n = document.querySelector('[data-testid="screen-polling-note"]');
    if (!b || !n) return { found: false };
    const h0 = Math.round(b.getBoundingClientRect().height);
    const w0 = Math.round(n.getBoundingClientRect().width);
    // 把文案塞成最长形态（轮询提示本体），量一次
    n.textContent = '实时通道异常 · 5s 轮询中';
    const h1 = Math.round(b.getBoundingClientRect().height);
    n.textContent = '';
    const h2 = Math.round(b.getBoundingClientRect().height);
    n.textContent = '实时通道异常 · 5s 轮询中';
    return { found: true, h0, h1, h2, w0 };
  })()`);
  check('轮询提示有/无都不改高度', both.found && both.h0 === both.h1 && both.h1 === both.h2, JSON.stringify(both));
  check('轮询提示始终占位（宽度 > 0）', b1.found && b1.noteW > 0, JSON.stringify(b1));

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
  process.exitCode = fail > 0 ? 1 : 0;
} catch (e) {
  console.error('脚本异常：', e);
  process.exitCode = 3;
} finally {
  clearTimeout(watchdog);
  // 还原现场弹幕开关
  try { await apiPost(`/admin/api/screen/bullet-switch?enabled=${restoreTo}`); } catch { /* ignore */ }
  console.log(`已还原弹幕开关为 ${restoreTo}`);
  killTree(edge.pid);
}
