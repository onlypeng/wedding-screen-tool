/**
 * 本轮三处改动的聚焦验收（需 8899 后端 + 3000 前端）：
 *   ① 邀请函设置页有「复制邀请函地址」按钮，点击写入剪贴板 `${origin}/invitation`；
 *   ②「保存」与「刷新预览」是两个按钮：刷新预览紧挨模板选择器、保存只在页头；
 *   ③ 经典模板第 5 屏（照片墙）不再有空的 .text-frame。
 *
 * 用法：node scripts/verify-invite-actions-and-p5.mjs
 * 退出码：0 全通过；1 有失败；2 环境未就绪
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WEB_ROOT = path.resolve(import.meta.dirname, '..');

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const CDP = 9293;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};
const watchdog = setTimeout(() => {
  console.log('\n✗ 看门狗超时');
  spawnSync('taskkill', ['/pid', String(process.pid), '/T', '/F'], { stdio: 'ignore' });
  process.exit(3);
}, 200000);
watchdog.unref?.();

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-invact-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${CDP}/json/version`)).ok) break; } catch { /* wait */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json())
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
  const send = (method, params = {}, sid) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    const p = { id: mid, method, params };
    if (sid) p.sessionId = sid;
    ws.send(JSON.stringify(p));
  });
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  await send('Emulation.setDeviceMetricsOverride',
    { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false }, sessionId);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1000);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  for (let i = 0; i < 60; i += 1) {
    if ((await ev(`document.querySelectorAll('aside button[data-tab]').length`)) > 0) break;
    await sleep(800);
  }
  await ev(`(() => { const b = document.querySelector('aside button[data-tab="invite"]'); if (b) b.click(); return !!b; })()`);
  for (let i = 0; i < 60; i += 1) {
    if (await ev(`!!document.querySelector('button[data-testid="copy-invite-url"]')`)) break;
    await sleep(600);
  }

  console.log('\n============ ① 复制邀请函地址按钮 ============');
  check('页头存在「复制邀请函地址」按钮',
    await ev(`(() => {
      const b = document.querySelector('button[data-testid="copy-invite-url"]');
      return !!b && b.textContent.replace(/\\s+/g,'') === '复制邀请函地址';
    })()`));
  // 拦截 clipboard，验证写入的地址
  await ev(`(() => {
    window.__copied = null;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } },
    });
    return 1;
  })()`);
  await ev(`(() => { document.querySelector('button[data-testid="copy-invite-url"]').click(); return 1; })()`);
  await sleep(300);
  const copied = await ev(`window.__copied`);
  check('点击后写入的是邀请函首页地址（无 ?to=）',
    typeof copied === 'string' && copied.endsWith('/invitation') && !copied.includes('?to='),
    String(copied));

  console.log('\n============ ② 保存 / 刷新预览拆分 ============');
  const layout = await ev(`(() => {
    const save = document.querySelector('button[data-testid="save-invite"]');
    const refresh = document.querySelector('button[data-testid="refresh-preview"]');
    const head = document.querySelector('[data-testid="invite-page-head"]');
    const picker = document.querySelector('[data-testid="tpl-select"]');
    const oldSave = [...document.querySelectorAll('button')].find(b => b.textContent.includes('保存并刷新预览'));
    return {
      save: !!save && save.textContent.replace(/\\s+/g,'') === '保存',
      refresh: !!refresh && refresh.textContent.replace(/\\s+/g,'') === '应用至预览',
      oldSave: !!oldSave,
      saveInHead: !!save && !!head && head.contains(save),
      refreshInHead: !!refresh && !!head && head.contains(refresh),
      nearPicker: !!refresh && !!picker && refresh.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_PRECEDING,
    };
  })()`);
  check('页头有独立的「保存」按钮', layout.save && layout.saveInHead, JSON.stringify(layout));
  check('「应用至预览」按钮文案已生效', layout.refresh, JSON.stringify(layout));
  // ★ 保存按钮不得因「无改动」而灰掉：此前 disabled={saving || !dirty}，
  //   用户打开页面直接点会以为按钮坏了。现在任何时候都可点（保存中除外）。
  const saveEnabled = await ev(`(() => {
    const b = document.querySelector('button[data-testid="save-invite"]');
    return { disabled: b?.disabled ?? null, dirty: document.body.innerText.includes('有未保存改动') };
  })()`);
  check('无改动时保存按钮仍可点击（不再被 !dirty 禁用）',
    saveEnabled?.disabled === false && saveEnabled?.dirty === false, JSON.stringify(saveEnabled));
  await ev(`(() => { document.querySelector('button[data-testid="save-invite"]').click(); return 1; })()`);
  await sleep(400);
  const saveFeedback = await ev(`document.body.innerText.includes('没有改动需要保存')`);
  check('无改动点保存给出明确反馈（不是静默无响应）', saveFeedback === true, String(saveFeedback));
  check('旧的「保存并刷新预览」按钮已不存在', !layout.oldSave);
  check('「应用至预览」按钮存在且不在页头', layout.refresh && !layout.refreshInHead);
  check('「应用至预览」紧跟在模板选择器后面', !!layout.nearPicker);

  // 点刷新预览：iframe src 应带新 v 参数，且不写库（dirty 不清）
  const before = await ev(`document.querySelector('[data-testid="invite-preview-frame"] iframe')?.getAttribute('src') || ''`);
  await ev(`(() => { document.querySelector('button[data-testid="refresh-preview"]').click(); return 1; })()`);
  await sleep(1200);
  const after = await ev(`document.querySelector('[data-testid="invite-preview-frame"] iframe')?.getAttribute('src') || ''`);
  check('点「应用至预览」后 iframe 重载（src 变化）', !!before && before !== after, `${before} → ${after}`);

  console.log('\n============ ③ 经典模板第 5 屏无空白框 ============');
  // 源码级检查（运行时断言已由 verify-invite-classic-fidelity 覆盖）
  const section5 = readFileSync(
    path.join(WEB_ROOT, 'src', 'components', 'invitation', 'sections', 'Section5.tsx'), 'utf8');
  check('Section5 源码无 text-frame 空框', !/className="text-frame"/.test(section5));
  check('Section5 仍保留照片墙与日期/地点', /photo-wrap/.test(section5) && /dateShort/.test(section5));

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
} finally {
  clearTimeout(watchdog);
  killTree(edge.pid);
  process.exitCode = fail > 0 ? 1 : 0;
}
