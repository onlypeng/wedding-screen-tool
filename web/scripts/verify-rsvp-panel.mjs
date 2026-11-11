/**
 * 管理台「出席回执」面板验收（需 8899 后端 + 3000 前端）。
 *
 * <p>覆盖 RSVP 全链路（docs/05 N6 本轮补全）里 UI 那半边 + 一条端到端不变量：
 *   ① 「回执」Tab 可开，面板渲染（汇总四卡 + 表格）；
 *   ② 宾客端提交（X-Guest-Key 匿名头）→ 管理台列表/汇总卡随之变化 ——
 *      **UI 显示的数字必须与接口 stat 逐字一致**（两块各读各的就会漂移）；
 *   ③ 「no → yes」翻转的汇总增量是确定值（confirmed+1 / absent-1 / people+3）——
 *      这条同时钉住「一人一条覆盖」：写成追加的话 confirmed 会 +2；
 *   ④ 意向筛选：如约出席含该宾客、遗憾错过不含；
 *   ⑤ mine 回显（同一个人重复提交是覆盖，不是两行）；
 *   ⑥ 坏 guest key 被服务端拒（缺头/格式错都不落库）；
 *   ⑦ 管理端分页 attend 过滤；
 *   ⑧ 导出按钮可点（不验证下载文件本体，headless 下载目录不可控）。
 *
 * <p>测试宾客用<b>固定 guest key</b>（重复跑只覆盖、不堆积脏数据），
 * 名字带「验收回执」标记，正式婚礼前可在数据库里按 name like 清掉。
 *
 * 用法：node scripts/verify-rsvp-panel.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE =
  process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9278;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const WATCHDOG_MS = 300000;

/** 固定测试宾客（合法 guest key：8~64 位 [A-Za-z0-9_-]） */
const GUEST_KEY = 'verify-rsvp-e2e';
const GUEST_NAME = '验收回执·甲';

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
const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
const api = async (url, init) => (await (await fetch(url, init)).json());

const profile = mkdtempSync(path.join(tmpdir(), 'edge-rsvp-'));
const edge = spawn(
  EDGE,
  [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
  ],
  { stdio: 'ignore' },
);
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
  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', rej);
  });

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
    const r = await send(
      'Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true },
      sessionId,
    );
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  await send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );

  console.log('\n============ ① 打开「回执」Tab ============');
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  for (let i = 0; i < 60; i += 1) {
    const n = await ev(`document.querySelectorAll('aside button[data-tab]').length`);
    if (n > 0) break;
    await sleep(1000);
  }
  // 2026-11-08：回执已并入「邀请函」页（左导航不再有 rsvp 入口）⇒ 先开邀请函，再点页内页签
  await ev(`(() => { const b = document.querySelector('aside button[data-tab="invite"]'); if (b) b.click(); return !!b; })()`);
  await sleep(1200);
  const rsvpTabClicked = await ev(`(() => { const b = document.querySelector('[data-invite-page="rsvp"]'); if (b) b.click(); return !!b; })()`);
  if (!rsvpTabClicked) throw new Error('邀请函页里没有「出席回执」页签（[data-invite-page="rsvp"]）');
  let panelReady = false;
  for (let i = 0; i < 40; i += 1) {
    panelReady = await ev(`!!document.querySelector('[data-testid="rsvp-panel"]')`);
    if (panelReady) break;
    await sleep(500);
  }
  check('「出席回执」面板已渲染', panelReady);

  /** 读汇总卡数字（卡内带「组/人」单位，只取数字） */
  const cardNum = async (tid) => {
    const t = await ev(
      `(() => { const el = document.querySelector('[data-testid="${tid}"]'); return el ? el.textContent.replace(/[^0-9]/g, '') : null; })()`,
    );
    return t === null || t === '' ? null : Number(t);
  };

  const readCards = async () => ({
    confirmed: await cardNum('rsvp-stat-confirmed'),
    people: await cardNum('rsvp-stat-people'),
    unsure: await cardNum('rsvp-stat-unsure'),
    absent: await cardNum('rsvp-stat-absent'),
  });

  const refreshPanel = async () => {
    await ev(`(() => { const b = document.querySelector('[data-testid="rsvp-refresh"]'); if (b) b.click(); return !!b; })()`);
    await sleep(1500);
  };

  const tableHas = (name) =>
    ev(`(() => { const t = document.querySelector('[data-testid="rsvp-table"]'); return t ? t.textContent.includes(${JSON.stringify(name)}) : false; })()`);

  const clickFilter = async (key) => {
    await ev(
      `(() => { const b = document.querySelector('[data-testid="rsvp-filter-${key}"]'); if (b) b.click(); return !!b; })()`,
    );
    await sleep(1500);
  };

  const summaryApi = async () =>
    (await api(`${API}/invite/rsvp/summary`)).data;

  console.log('\n============ ② 宾客提交 → 汇总增量（no → yes 翻转） ============');
  const submitRsvp = (attend, count) =>
    api(`${API}/invite/rsvp`, {
      method: 'POST',
      headers: { ...H, 'X-Guest-Key': GUEST_KEY },
      body: JSON.stringify({ name: GUEST_NAME, attend, count, note: '验收脚本提交' }),
    });

  // 先翻到 no：无论上次遗留状态是什么，s1 都是「甲 = no」之后的确定性快照
  const r1 = await submitRsvp('no', 1);
  check('提交回执（no）成功', r1.code === 200, r1.msg);
  await refreshPanel();
  const s1 = await summaryApi();
  const ui1 = await readCards();

  // 再翻到 yes 3 人：确定性增量 confirmed+1 / absent-1 / people+3
  const r2 = await submitRsvp('yes', 3);
  check('修改回执（yes, 3 人）成功', r2.code === 200, r2.msg);
  await refreshPanel();
  const s2 = await summaryApi();
  const ui2 = await readCards();

  check('汇总增量：确认 +1', s2.confirmed === s1.confirmed + 1, `${s1.confirmed} → ${s2.confirmed}`);
  check('汇总增量：错过 -1', s2.absent === s1.absent - 1, `${s1.absent} → ${s2.absent}`);
  check('汇总增量：人数 +3', s2.people === s1.people + 3, `${s1.people} → ${s2.people}`);
  check(
    'UI 汇总卡与接口逐字一致',
    ui2.confirmed === s2.confirmed && ui2.people === s2.people
      && ui2.unsure === s2.unsure && ui2.absent === s2.absent,
    `UI=${JSON.stringify(ui2)} API=${JSON.stringify(s2)}`,
  );

  console.log('\n============ ③ 列表与筛选 ============');
  const inTable = await tableHas(GUEST_NAME);
  check('列表含测试宾客行', inTable);
  await clickFilter('yes');
  check('筛「如约出席」仍含该宾客', await tableHas(GUEST_NAME));
  await clickFilter('no');
  check('筛「遗憾错过」不含该宾客', !(await tableHas(GUEST_NAME)));
  await clickFilter('all');
  check('回到「全部」又含该宾客', await tableHas(GUEST_NAME));

  console.log('\n============ ④ mine 回显（一人一条，覆盖而非追加） ============');
  const mine = await api(`${API}/invite/rsvp/mine`, { headers: { ...H, 'X-Guest-Key': GUEST_KEY } });
  check(
    'mine 回显最新一次提交',
    mine.code === 200 && mine.data && mine.data.name === GUEST_NAME
      && mine.data.attend === 'yes' && mine.data.count === 3,
    JSON.stringify(mine.data ?? null),
  );

  console.log('\n============ ⑤ 坏 guest key 被拒 ============');
  const bad = await api(`${API}/invite/rsvp`, {
    method: 'POST',
    headers: { ...H, 'X-Guest-Key': 'short' },
    body: JSON.stringify({ name: '坏人', attend: 'yes', count: 1 }),
  });
  check('格式非法的 key 被拒（code -1）', bad.code === -1, bad.msg);
  const noKey = await api(`${API}/invite/rsvp`, {
    method: 'POST',
    headers: H,
    body: JSON.stringify({ name: '无钥匙', attend: 'yes', count: 1 }),
  });
  check('缺 key 被拒（code -1）', noKey.code === -1, noKey.msg);

  console.log('\n============ ⑥ 管理端分页与过滤 ============');
  const pageYes = await api(`${API}/admin/api/invite/rsvp/page?page=1&size=200&attend=yes`, { headers: H });
  const allYes = pageYes.code === 200 && (pageYes.data?.records ?? []).every((r) => r.attend === 'yes');
  check('attend=yes 过滤干净', allYes, `total=${pageYes.data?.total}`);
  const hasOurs = (pageYes.data?.records ?? []).some((r) => r.name === GUEST_NAME);
  check('管理端列表含测试宾客', hasOurs);
  const pageAll = await api(`${API}/admin/api/invite/rsvp/page?page=1&size=200`, { headers: H });
  check(
    '分页形状（records/total/pages）',
    pageAll.code === 200 && Array.isArray(pageAll.data?.records)
      && typeof pageAll.data?.total === 'number' && typeof pageAll.data?.pages === 'number',
  );
  const summaryAdmin = await api(`${API}/admin/api/invite/rsvp/summary`, { headers: H });
  check(
    '管理端汇总与 C 端一致',
    summaryAdmin.code === 200 && summaryAdmin.data.confirmed === s2.confirmed
      && summaryAdmin.data.people === s2.people,
    `admin=${JSON.stringify(summaryAdmin.data)}`,
  );

  console.log('\n============ ⑦ 导出按钮 ============');
  const exportClicked = await ev(
    `(() => { const b = document.querySelector('[data-testid="rsvp-export"]'); if (b) { b.click(); return true; } return false; })()`,
  );
  await sleep(1200);
  check('导出按钮在且可点', exportClicked);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  ws.close();
} finally {
  killTree(edge.pid);
  process.exit(fail > 0 ? 1 : 0);
}
