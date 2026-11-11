/**
 * 概览页验收（需 8899 + 3000）。
 *
 * 2026-11-11：概览指标扩充（回执 / 出席人数 / 照片墙上墙 / 音乐 / 视频 / 奖品）
 * 且去掉「数据备份」卡。本脚本把两头都钉住：
 *   ① 后端 `/admin/api/overview` 真的带回 6 个新字段（不是前端编的 0）；
 *   ② 页面渲染 14 张卡、数值与接口一致；
 *   ③ 「数据备份」卡与备份接口引用都已清除；
 *   ④ 1366 宽下不横向滚。
 *
 * 用法：node web/scripts/verify-overview.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9275;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}

/* ---------------- ① 接口契约 ---------------- */
console.log('\n===== ① 后端：新增的 6 个概览字段 =====');
const overview = await (await fetch(`${API}/admin/api/overview`, {
  headers: { Authorization: `Bearer ${token}` },
})).json();
const dto = overview?.data ?? {};
const NEW_KEYS = ['rsvpTotal', 'rsvpPeople', 'screenImageCount', 'musicCount', 'videoCount', 'prizeCount'];
check('返回 6 个新字段且都是有限数字',
  NEW_KEYS.every((k) => typeof dto[k] === 'number' && Number.isFinite(dto[k])),
  NEW_KEYS.map((k) => `${k}=${dto[k]}`).join(' '));
check('照片墙上墙数 ≤ 图片总数（口径自洽）',
  dto.screenImageCount <= dto.imageCount, `${dto.screenImageCount} / ${dto.imageCount}`);
check('出席人数 ≥ 回执条数的一半场景（people 与 total 都是非负）',
  dto.rsvpTotal >= 0 && dto.rsvpPeople >= 0, `${dto.rsvpTotal} / ${dto.rsvpPeople}`);

/* ---------------- ② 静态：备份引用清干净 ---------------- */
console.log('\n===== ② 源码：数据备份已移除 =====');
const src = readFileSync(path.resolve('src/components/admin/OverviewTab.tsx'), 'utf8');
check('OverviewTab 不再 import 备份接口',
  !/backupDatabase|listDbBackups|DbBackupVo/.test(src));
check('OverviewTab 不再渲染 db-backup-card',
  !/db-backup-card/.test(src));

/* ---------------- ③ 页面 ---------------- */
console.log('\n===== ③ 真实页面 =====');
const profile = mkdtempSync(path.join(tmpdir(), 'edge-ov-'));
const edge = spawn(EDGE, [
  '--headless=new', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const watchdog = setTimeout(() => { spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' }); process.exit(3); }, 180_000);
watchdog.unref?.();

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* 等待 */ }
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
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  await send('Emulation.setDeviceMetricsOverride',
    { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1500);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);

  for (let i = 0; i < 60; i += 1) {
    if ((await ev(`document.querySelectorAll('[data-overview-card]').length`)) >= 14) break;
    await sleep(500);
  }

  const dom = await ev(`(() => {
    const cards = [...document.querySelectorAll('[data-overview-card]')].map((c) => ({
      k: c.getAttribute('data-overview-card'),
      v: Number((c.querySelector('.text-2xl') || {}).textContent || 'NaN'),
    }));
    return {
      cards,
      hasBackup: !!document.querySelector('[data-testid="db-backup-card"]'),
      text: (document.querySelector('section') || {}).innerText || '',
      overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  })()`);

  const keys = (dom?.cards || []).map((c) => c.k);
  const EXPECT = [
    'rsvpTotal', 'rsvpPeople', 'screenImageCount', 'imageCount', 'musicCount', 'videoCount',
    'activityCount', 'joinCount', 'winCount', 'gotCount', 'prizeCount', 'bulletCount',
    'userCount', 'bannedUserCount',
  ];
  check('页面渲染 14 张指标卡（6 现场 + 8 互动）', keys.length === 14, `${keys.length} 张`);
  check('卡片 key 与设计一致（无多余/缺失）',
    EXPECT.every((k) => keys.includes(k)) && keys.length === new Set(keys).size, keys.join(','));
  check('卡片数值与接口一致（抽查上墙张数 / 用户数 / 奖品数）',
    (dom?.cards || []).find((c) => c.k === 'screenImageCount')?.v === dto.screenImageCount &&
      (dom?.cards || []).find((c) => c.k === 'userCount')?.v === dto.userCount &&
      (dom?.cards || []).find((c) => c.k === 'prizeCount')?.v === dto.prizeCount,
    `${dto.screenImageCount}/${dto.userCount}/${dto.prizeCount}`);
  check('「数据备份」卡已消失', dom?.hasBackup === false && !String(dom?.text).includes('数据备份'));
  check('1366 宽下不横向溢出', dom?.overflowX === 0, `overflowX=${dom?.overflowX}`);
} finally {
  clearTimeout(watchdog);
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}

console.log(`\n结果：${pass} 过 / ${fail} 败`);
process.exit(fail === 0 ? 0 : 1);
