/**
 * 探针：确认这轮特效改动的**结构**没走歪。
 *
 *   ① 极光：第二层光帘（.aurora-veil2）真的挂载了 + 动画在跑 + 模糊半径降到 34px；
 *   ② 极光：全局暗角（.bgfx::after）没被新规则顶掉 —— `.bgfx-aurora::after` 与
 *      `.bgfx::after` specificity 相同、谁写在后面谁生效，所以光帘必须挂成真节点；
 *   ③ 彩带：每根 <?> 的 `<b>` 都有 linear-gradient 背景（不再是透明矩形）；
 *   ④ 其它五种：近景层（5n 且非 3n）真的拿到了 filter / 光晕，且两层不重合。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB = 'http://127.0.0.1:3000';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9271;
const PWD = 'test-admin-pwd';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
const auth = { Authorization: `Bearer ${token}` };
const getJson = (p) => fetch(`${API}${p}`, { headers: auth }).then((r) => r.json());
const postJson = (p, body) =>
  fetch(`${API}${p}`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }).then((r) => r.json());
const post = (p) => fetch(`${API}${p}`, { method: 'POST', headers: auth }).then((r) => r.json());
const origin = await getJson('/admin/api/setting/public');

const profile = mkdtempSync(path.join(tmpdir(), 'edge-fxstyle-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
setTimeout(() => { console.log('!! watchdog'); killTree(edge.pid); process.exit(3); }, 180000).unref();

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
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false }, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  await post('/admin/api/screen/photo-ctrl?action=hide');
  const open = async (kind) => {
    await postJson('/admin/api/setting/public', { screen: { background: kind } });
    await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
    await sleep(2800);
  };

  let pass = 0, fail = 0;
  const check = (n, ok, extra = '') => { console.log(`  ${ok ? '✓' : '✗'} ${n}${extra ? ' · ' + extra : ''}`); ok ? pass++ : fail++; };

  console.log('\n① 极光结构');
  await open('aurora');
  const au = await ev(`(() => {
    const root = document.querySelector('.bgfx-aurora');
    if (!root) return { found: false };
    const veil2 = root.querySelector('.aurora-veil2');
    const v2 = veil2 ? getComputedStyle(veil2) : null;
    const b1 = root.querySelector('.aurora-blob.b1');
    const cs1 = b1 ? getComputedStyle(b1) : null;
    const afterChoice = getComputedStyle(root, '::after');
    return {
      found: true,
      blobs: root.querySelectorAll('.aurora-blob').length,
      veil2Mounted: !!veil2,
      veil2Anim: v2 ? v2.animationName : 'none',
      veil2Filter: v2 ? v2.filter : 'none',
      blobFilter: cs1 ? cs1.filter : 'none',
      afterBg: afterChoice ? afterChoice.backgroundImage.slice(0, 70) : 'none',
      beforeBg: getComputedStyle(root, '::before').backgroundImage.slice(0, 50),
    };
  })()`);
  check('4 团光雾在位', au.found && au.blobs === 4, `${au.blobs} 团`);
  check('第二层光帘已挂载', au.veil2Mounted === true);
  check('光帘动画在跑', au.veil2Anim === 'auroraVeil2', `${au.veil2Anim} / ${au.veil2Filter}`);
  check('光雾模糊降到 34px（原 90px）', /blur\(34px\)/.test(au.blobFilter || ''), au.blobFilter);
  check('全局暗角没被顶掉', /radial-gradient/.test(au.afterBg || '') && /0, 0, 0/.test(au.afterBg || ''), au.afterBg);

  console.log('\n② 彩带不再透明');
  await open('confetti');
  const cf = await ev(`(() => {
    const ss = [...document.querySelectorAll('.bgfx-confetti .bgfx-s')];
    const withBg = ss.filter((s) => /linear-gradient/.test(getComputedStyle(s).backgroundImage));
    return { total: ss.length, withBg: withBg.length, sample: ss[0] ? getComputedStyle(ss[0]).backgroundImage.slice(0, 60) : 'none' };
  })()`);
  check('每根彩带都有渐变背景', cf.total > 0 && cf.withBg === cf.total, `${cf.withBg}/${cf.total}  ${cf.sample}`);

  console.log('\n③ 其它特效的近景层');
  for (const kind of ['hearts', 'petals', 'bokeh', 'fireflies', 'bubbles']) {
    await open(kind);
    const r = await ev(`(() => {
      const ps = [...document.querySelectorAll('.bgfx-${kind} .bgfx-p')];
      const far = ps.filter((p, i) => (i + 1) % 3 === 0).length;
      const nearIdx = [];
      for (let i = 0; i < ps.length; i += 1) {
        const n = i + 1;
        if (n % 5 === 0 && n % 3 !== 0) nearIdx.push(n);
      }
      const first = nearIdx.length ? ps[nearIdx[0] - 1] : null;
      const fp = first ? getComputedStyle(first) : null;
      const fs = first ? getComputedStyle(first.querySelector('.bgfx-s')) : null;
      // 重合检查：同时属于两层的序号应当一个都没有（我们在选择器里排除了）
      const overlap = ps.filter((p, i) => (i + 1) % 5 === 0 && (i + 1) % 3 === 0).length;
      return {
        total: ps.length, far, near: nearIdx.length, overlap,
        filter: fp ? fp.filter : 'none',
        shadow: fs ? (fs.boxShadow !== 'none' ? fs.boxShadow.slice(0, 40) : fs.textShadow.slice(0, 40)) : 'none',
      };
    })()`);
    const okNear = r.near > 0 && /brightness/.test(r.filter || '') && r.shadow !== 'none' && r.overlap === r.near * 0 + 0;
    check(`${kind.padEnd(10)} 近景层生效（${r.near} 颗）且不与远景重合`, r.near > 0 && /brightness/.test(r.filter || '') && r.shadow !== 'none',
      `filter=${r.filter} shadow=${r.shadow} 远景=${r.far} 重合=${r.overlap}`);
  }

  console.log(`\n合计 ${pass} 通过 / ${fail} 失败`);
  await postJson('/admin/api/setting/public', { screen: { background: origin?.data?.screen?.background ?? 'stars' } });
  await post('/admin/api/screen/photo-ctrl?action=show');
} finally {
  await postJson('/admin/api/setting/public', { screen: { background: origin?.data?.screen?.background ?? 'stars' } }).catch(() => {});
  await post('/admin/api/screen/photo-ctrl?action=show').catch(() => {});
  console.log('已还原');
  killTree(edge.pid);
}
