/**
 * 邀请函页「公共设置」布局验收（需 8899 后端 + 3000 前端）。
 *
 * <p>目的：把**不属于任何模板**的全站配置（微信分享卡片、地图凭证）从编辑动线上挪走，
 * 收进页头的「公共设置」弹层。这里钉住四件事：
 *   ① 编辑区里**不再**出现分享卡片（弹层没打开时）；
 *   ② 页头有「公共设置」按钮，点开后弹层**铺满视口**（走 portal，不被祖先 transform 困住）；
 *   ③ 弹层里确实装着分享卡片 + 地图凭证；
 *   ④ 地图 tab 里**不再**有服务商 / AK 输入框，只留本场婚礼的地点；
 *   ⑤ 弹层里改的值走同一份草稿：页头出现「有未保存改动」，保存后重载仍在；
 *   ⑥ 跑完还原（不留脏数据）。
 *
 * 用法：node scripts/verify-invite-public-settings.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE =
  process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9288;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const WATCHDOG_MS = 300000;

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

const profile = mkdtempSync(path.join(tmpdir(), 'edge-pubset-'));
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
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);

  /** 进邀请函 Tab，等到页头「公共设置」按钮出现（页面加载完才有） */
  async function openInviteTab() {
    await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
    for (let i = 0; i < 60; i += 1) {
      const n = await ev(`document.querySelectorAll('aside button[data-tab]').length`);
      if (n > 0) break;
      await sleep(1000);
    }
    await ev(`(() => { const b = document.querySelector('aside button[data-tab="invite"]'); if (b) b.click(); return !!b; })()`);
    for (let i = 0; i < 60; i += 1) {
      const hasBtn = await ev(`!!document.querySelector('[data-testid="open-public-settings"]')`);
      if (hasBtn) return true;
      await sleep(800);
    }
    return false;
  }

  const hasShareCard = () =>
    ev(`!![...document.querySelectorAll('h3')].find(h => h.textContent.includes('微信分享卡片'))`);

  /** 直接问后端要 share.title —— 弹层关掉后 UI 上就没人可问了 */
  const readShareTitle = async () => {
    const r = await (await fetch(`${API}/config/public`)).json();
    return r?.data?.share?.title ?? null;
  };

  console.log('\n============ ① 编辑区里不再有分享卡片 ============');
  const ready = await openInviteTab();
  check('邀请函页已加载（页头有「公共设置」按钮）', ready);
  check('弹层未打开时，页面上看不到「微信分享卡片」', (await hasShareCard()) === false);
  const providerInEditor = await ev(`!!document.querySelector('[data-testid="map-provider"]')`);
  check('编辑区里没有地图服务商输入框', providerInEditor === false);

  console.log('\n============ ② 点开公共设置弹层 ============');
  await ev(`document.querySelector('[data-testid="open-public-settings"]').click()`);
  let opened = false;
  for (let i = 0; i < 30; i += 1) {
    opened = await ev(`!!document.querySelector('[data-testid="public-settings-dialog"]')`);
    if (opened) break;
    await sleep(500);
  }
  check('弹层已打开', opened);

  // portal 到 body：遮罩应贴边铺满视口（宽度允许差一根滚动条）
  const box = await ev(`(() => {
    const d = document.querySelector('[data-testid="public-settings-dialog"]');
    if (!d) return null;
    const o = d.parentElement.getBoundingClientRect();
    return { x: Math.round(o.left), y: Math.round(o.top), w: Math.round(o.width),
             h: Math.round(o.height), vw: window.innerWidth, vh: window.innerHeight,
             parent: d.parentElement.parentElement.tagName };
  })()`);
  check(
    '弹层贴边铺满视口（portal 到 body，未被 transform 困住）',
    !!box && box.x <= 1 && box.y <= 1 && box.w >= box.vw - 24 && box.h >= box.vh - 1,
    box ? `${box.w}×${box.h}@(${box.x},${box.y}) / 视口 ${box.vw}×${box.vh} · 父节点 ${box.parent}` : 'null',
  );

  console.log('\n============ ③ 弹层里装着两样公共配置 ============');
  check('弹层里有「微信分享卡片」', (await hasShareCard()) === true);
  const hasCred = await ev(`!!document.querySelector('[data-testid="map-credentials-card"]')`);
  check('弹层里有「地图凭证」', hasCred);
  const hasKey = await ev(`!!document.querySelector('[data-testid="map-key"]')`);
  check('弹层里有 AK / Key 输入框', hasKey);

  console.log('\n============ ④ 地图 tab 只剩本场婚礼的地点 ============');
  await ev(`document.querySelector('[data-testid="public-settings-close"]').click()`);
  await sleep(400);
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '地图'); if (b) b.click(); return !!b; })()`);
  await sleep(800);
  const movedHint = await ev(`!!document.querySelector('[data-testid="map-credentials-moved"]')`);
  check('地图 tab 有「已移到公共设置」的说明', movedHint);
  const stillHasKey = await ev(`!!document.querySelector('[data-testid="map-key"]')`);
  check('地图 tab 里不再有 AK 输入框', stillHasKey === false);
  const hasPlaceName = await ev(
    `!![...document.querySelectorAll('label')].find(l => l.textContent.includes('地点名称'))`,
  );
  check('地图 tab 仍保留「地点名称」等本场婚礼信息', hasPlaceName);

  console.log('\n============ ⑤ 弹层里改的值走同一份草稿 ============');
  await openInviteTab();
  await ev(`document.querySelector('[data-testid="open-public-settings"]').click()`);
  for (let i = 0; i < 30; i += 1) {
    if (await ev(`!!document.querySelector('[data-testid="public-settings-dialog"]')`)) break;
    await sleep(500);
  }
  const readTitle = () =>
    ev(`(() => {
      const h = [...document.querySelectorAll('h3')].find(x => x.textContent.includes('微信分享卡片'));
      const card = h ? h.closest('section') : null;
      return card ? card.querySelector('input').value : null;
    })()`);
  const original = await readTitle();
  check('读到当前分享标题', !!original, `"${original}"`);
  if (!original) throw new Error('读不到原标题，中止（避免写空值）');

  const stamp = `公共设置-${Date.now()}`;
  await ev(`(() => {
    const h = [...document.querySelectorAll('h3')].find(x => x.textContent.includes('微信分享卡片'));
    const input = h.closest('section').querySelector('input');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(stamp)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return input.value;
  })()`);
  await sleep(500);
  const dirty = await ev(
    `!![...document.querySelectorAll('span')].find(s => s.textContent.includes('有未保存改动'))`,
  );
  check('弹层里的改动被页面识别为未保存', dirty);

  await ev(`document.querySelector('[data-testid="public-settings-save"]').click()`);
  await sleep(3000);
  /*
    「保存并关闭」会顺手关掉弹层，卡片随即从 DOM 里消失 —— 再读 UI 只会拿到 null。
    这里直接问后端：既不受弹层开关影响，也顺带证明了「真的存进去了」，
    而不只是输入框里看起来对。
  */
  const afterSave = await readShareTitle();
  check('保存后后端已生效', afterSave === stamp, `"${afterSave}"`);

  console.log('\n============ ⑥ 还原 ============');
  await ev(`(() => {
    const b = document.querySelector('[data-testid="open-public-settings"]'); if (b) b.click(); return !!b;
  })()`);
  for (let i = 0; i < 30; i += 1) {
    if (await ev(`!!document.querySelector('[data-testid="public-settings-dialog"]')`)) break;
    await sleep(500);
  }
  await ev(`(() => {
    const h = [...document.querySelectorAll('h3')].find(x => x.textContent.includes('微信分享卡片'));
    const input = h.closest('section').querySelector('input');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(original)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return input.value;
  })()`);
  await sleep(400);
  await ev(`document.querySelector('[data-testid="public-settings-save"]').click()`);
  await sleep(3000);
  const restored = await readShareTitle();
  check('已还原为原值', restored === original, `"${restored}"`);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  ws.close();
} catch (e) {
  console.log('\n✗ 异常：', e?.message || e);
  fail += 1;
} finally {
  killTree(edge.pid);
  setTimeout(() => process.exit(fail === 0 ? 0 : 1), 300);
}
