/**
 * 探针：弹幕开关「静默 → 开放」方向的界面同步。
 *
 * verify-screen-bullet ③ 报「点击后界面仍是已静默，但后端已经是 true」 ——
 * 这里每 250ms 采一次界面 / 后端 / 按钮禁用态，分清是「压根没发请求」、
 * 「发了但 UI 不更新」还是「UI 更新了又被 WS 推回旧值」。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB = 'http://127.0.0.1:3000';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9264;
const PWD = 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
const auth = { Authorization: `Bearer ${token}` };
const statusDto = async () => {
  const j = await fetch(`${API}/admin/api/screen/status`, { headers: auth }).then((r) => r.json()).catch(() => null);
  return j?.data ?? null;
};
const apiPost = (p) => fetch(`${API}${p}`, { method: 'POST', headers: auth }).then((r) => r.json());

const profile = mkdtempSync(path.join(tmpdir(), 'edge-bsync-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
setTimeout(() => { console.log('!! watchdog'); killTree(edge.pid); process.exit(3); }, 150000).unref();

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page').webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const send = (method, params = {}, sid) => new Promise((resolve, reject) => {
    const mid = ++id; pending.set(mid, { resolve, reject });
    const p = { id: mid, method, params }; if (sid) p.sessionId = sid; ws.send(JSON.stringify(p));
  });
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
  const waitFor = async (expr, timeout = 30000) => {
    const end = Date.now() + timeout;
    for (;;) { if (await ev(expr)) return true; if (Date.now() > end) return false; await sleep(400); }
  };

  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1500);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await waitFor(`!![...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制')`);
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '大屏控制'); if (b) b.click(); return 1; })()`);
  await waitFor(`!!document.querySelector('[data-testid="bullet-switch"]')`);
  console.log('控制台就绪');

  // 抓网络请求：确认到底有没有发 bullet-switch
  await send('Network.enable', {}, sessionId);
  const hits = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Network.requestWillBeSent' && /bullet/.test(m.params?.request?.url || '')) {
      hits.push(`${Date.now() % 100000} ${m.params.request.method} ${m.params.request.url}`);
    }
  });

  // 先统一到「开放」
  await apiPost('/admin/api/screen/bullet-switch?enabled=true');
  await sleep(800);
  await ev(`(() => { const b = document.querySelector('[data-testid="tools-refresh"]'); if (b) b.click(); return 1; })()`);
  await sleep(1200);

  const snap = async () => {
    const ui = await ev(`(() => {
      const sw = document.querySelector('[data-testid="bullet-switch"]');
      const txt = document.querySelector('[data-testid="bullet-state"]');
      const chip = document.querySelector('[data-status="bullet"]');
      return {
        ui: sw ? sw.getAttribute('aria-checked') : 'missing',
        disabled: sw ? sw.disabled : null,
        text: txt ? txt.textContent.trim() : 'missing',
        chip: chip ? chip.innerText.replace(/\\s+/g, ' ') : 'missing',
        dialog: !!document.querySelector('[role="dialog"]'),
      };
    })()`);
    const api = await statusDto();
    return { ui: ui.ui, disabled: ui.disabled, text: ui.text, chip: ui.chip, dialog: ui.dialog, api: api?.bulletEnabled };
  };

  console.log('\n--- 基线（应为 true/开放中）---');
  console.log(await snap());

  console.log('\n--- 点开关 → 静默（带确认）---');
  await ev(`(() => { document.querySelector('[data-testid="bullet-switch"]').click(); return 1; })()`);
  await sleep(600);
  console.log('  弹框出现后：', await snap());
  await ev(`(() => {
    const d = [...document.querySelectorAll('[role="dialog"]')].pop();
    const btn = d && [...d.querySelectorAll('button')].find((b) => b.textContent.includes('静默'));
    if (btn) btn.click();
    return 1;
  })()`);
  for (let i = 0; i < 6; i += 1) { await sleep(400); console.log(`  +${(i + 1) * 400}ms`, await snap()); }

  console.log('\n--- 点开关 → 开放（不该有确认框）---');
  hits.length = 0;
  const t0 = Date.now();
  await ev(`(() => { document.querySelector('[data-testid="bullet-switch"]').click(); return 1; })()`);
  for (let i = 0; i < 14; i += 1) {
    await sleep(400);
    console.log(`  +${Date.now() - t0}ms`, await snap());
  }
  console.log('\n本阶段抓到的 bullet 相关请求：');
  console.log(hits.length ? hits.join('\n') : '（一次都没有）');

  await apiPost('/admin/api/screen/bullet-switch?enabled=true');
} finally {
  await apiPost('/admin/api/screen/bullet-switch?enabled=true').catch(() => {});
  console.log('\n已还原为开放');
  killTree(edge.pid);
}
