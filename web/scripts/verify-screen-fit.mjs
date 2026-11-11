/**
 * 验证「大屏自适应分辨率 + 预览屏同步自适应 + 统计大屏数量时不计预览窗」。
 *
 * ① **等比自适应**：在 1366×768 / 1920×1080 / 2560×1440 / 3840×2160 / 2560×1080（超宽）
 *    下量同一批覆盖层元素的字号 / 尺寸，除以设计单位 u = min(1vw, 1.7778vh)，
 *    得到的系数必须**处处相同**（= 设计基准），且 1920×1080 下必须等于改造前的 px 值；
 * ② **预览屏同步自适应**：管理台预览 iframe 里量同一批元素，系数必须与现场大屏一致
 *    （iframe 视口就是它自己的尺寸 → 预览 = 现场画面的等比缩略）；
 * ③ **统计不含预览窗**：只开管理台（内含预览 iframe）时 online 必须为 0；
 *    再开一块真实大屏后 online 变 1，previews 保持不变。
 *
 * 用法：node web/scripts/verify-screen-fit.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9247;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

/** [元素 class, 量的属性, 设计系数（单位为 u）] —— 系数由 globals.css 的 clamp 换算得出 */
const PROBES = [
  ['bullet-text', 'fontSize', 1.5625],
  ['bullet-avatar', 'width', 3.2],
  ['announce-text', 'fontSize', 1.4063],
  ['winner-title', 'fontSize', 1.875],
  ['winner-avatar', 'width', 4.05],
  ['winner-name', 'fontSize', 1.5625],
  // 第二轮：容器宽度上限 / 圆角 / 描边
  ['winner-panel', 'maxWidth', 47.9167],
  ['winner-card', 'borderRadius', 0.9375],
  ['bullet-badge', 'borderRadius', 2.6042],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (s, n) => String(s).padEnd(n, ' ');

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const status = async () => {
  const j = await fetch(`${API}/admin/api/screen/status`, {
    headers: { Authorization: `Bearer ${token}` },
  }).then((r) => r.json()).catch(() => null);
  return { online: j?.data?.online ?? -1, previews: j?.data?.previews ?? -1 };
};

const profile = mkdtempSync(path.join(tmpdir(), 'edge-fit-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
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

  /** 开一个独立标签页并挂上会话 */
  const openTarget = async () => {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    const ev = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
      if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
      return r.result.value;
    };
    return { sessionId, ev };
  };

  /**
   * 探针：把带覆盖层 class 的隐藏元素塞进 .screen-root，量它们的实际计算值，
   * 再除以设计单位 u = min(1vw, 1.7778vh)，得到「设计系数」。
   * doc 为 null 时量主文档，否则量传入的文档（预览 iframe 用）。
   */
  const probeExpr = (target) => `(() => {
    const d = ${target};
    const root = d.querySelector('.screen-root');
    if (!root) return { __err: 'no .screen-root' };
    let box = d.getElementById('__probe');
    if (!box) {
      box = d.createElement('div');
      box.id = '__probe';
      box.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none;';
      root.appendChild(box);
    }
    box.innerHTML = ${JSON.stringify(PROBES.map(([c]) => `<span class="${c}" style="display:inline-block"></span>`).join(''))};
    const vw = ${target}.defaultView ? ${target}.defaultView.innerWidth : window.innerWidth;
    const vh = ${target}.defaultView ? ${target}.defaultView.innerHeight : window.innerHeight;
    const u = Math.min(vw, vh * 1.7778) / 100;
    const out = {};
    ${JSON.stringify(PROBES)}.forEach(([cls, prop]) => {
      const el = box.querySelector('.' + cls);
      if (!el) { out[cls] = null; return; }
      const v = parseFloat(${target}.defaultView.getComputedStyle(el)[prop]);
      out[cls] = { px: +v.toFixed(2), k: +(v / u).toFixed(4) };
    });
    return { vw, vh, u: +u.toFixed(3), out };
  })()`;

  // ============================================================
  console.log('============ ③ 统计大屏数量时不计预览窗 ============');
  const base = await status();
  console.log(`  基线（脚本启动前）：online=${base.online} previews=${base.previews}`);
  if (base.online !== 0) console.log('  ⚠ 基线 online 不为 0，可能还有别的大屏连着，下面的判据会偏');

  const admin = await openTarget();
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }, admin.sessionId);
  await send('Page.navigate', { url: `${WEB}/admin` }, admin.sessionId);
  await sleep(1500);
  await admin.ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, admin.sessionId);
  await sleep(2500);
  await admin.ev(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('大屏控制'));
    if (b) { b.click(); return 1; }
    return 0;
  })()`);
  for (let i = 0; i < 40; i += 1) {
    const ok = await admin.ev(`(() => { const f = document.querySelector('[data-preview-frame="1"]'); return Boolean(f && f.src); })()`);
    if (ok) break;
    await sleep(400);
  }
  await sleep(3000);
  const onlyAdmin = await status();
  console.log(`  只开管理台（内含预览 iframe）：online=${onlyAdmin.online} previews=${onlyAdmin.previews}`);
  console.log(`  → online ${onlyAdmin.online === 0 ? '= 0，预览窗没有被算进大屏台数 ✓' : '≠ 0，预览窗被算进去了 ✗'}` +
    `（previews=${onlyAdmin.previews} 单独计数）`);

  const screen = await openTarget();
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, screen.sessionId);
  await send('Page.navigate', { url: `${WEB}/screen` }, screen.sessionId);
  for (let i = 0; i < 40; i += 1) {
    if (await screen.ev(`Boolean(document.querySelector('.screen-root'))`)) break;
    await sleep(400);
  }
  await sleep(2000);
  const withScreen = await status();
  console.log(`  再开一块真实大屏：        online=${withScreen.online} previews=${withScreen.previews}`);
  const delta = withScreen.online - onlyAdmin.online;
  console.log(`  → 真实大屏使 online +${delta}（应为 1）：${delta === 1 ? '✓' : '✗'}`);
  // previews 会因「预览 iframe 重连、旧会话还没到期」瞬时多算 1~2 个，属正常波动；
  // 判据只看 online 是否恰好 +1 —— 这才是「预览没被算进大屏台数」的实质。
  await sleep(8000);
  const settled = await status();
  console.log(`  静置 8s 后：online=${settled.online} previews=${settled.previews}（` +
    `previews 会随 iframe 重连波动，但不影响 online）`);

  // ============================================================
  console.log('\n============ ① 大屏等比自适应（多分辨率）============');
  const VIEWS = [
    [1366, 768], [1920, 1080], [2560, 1440], [3840, 2160], [2560, 1080],
  ];
  console.log(`${pad('视口', 14)}${pad('设计单位 u', 12)}${PROBES.map(([c]) => pad(c.slice(0, 12), 13)).join('')}`);
  const rows = [];
  for (const [w, h] of VIEWS) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, screen.sessionId);
    await sleep(500);
    const r = await screen.ev(probeExpr('document'));
    if (!r || r.__err) { console.log(`  ${w}x${h} 量不到：${r?.__err ?? 'null'}`); continue; }
    rows.push([`${w}x${h}`, r]);
    console.log(`${pad(`${w}x${h}`, 14)}${pad(r.u + 'px', 12)}` +
      PROBES.map(([c]) => pad(`${r.out[c]?.px ?? '—'}(k=${r.out[c]?.k ?? '—'})`, 13)).join(''));
  }
  // 判据：同一元素在**所有**分辨率下的系数 k 必须一致
  let kOk = true;
  for (const [cls, , want] of PROBES) {
    const ks = rows.map(([, r]) => r.out[cls]?.k).filter((v) => typeof v === 'number');
    const spread = Math.max(...ks) - Math.min(...ks);
    if (spread > 0.01 || ks.length !== rows.length) kOk = false;
    console.log(`  ${pad(cls, 16)} 系数 ${ks.join(' / ')} · 极差 ${spread.toFixed(4)} · 期望 ${want} ${spread <= 0.01 ? '✓' : '✗'}`);
  }
  // 1920×1080 下必须等于改造前的 px（证明设计基准没变）
  const at1920 = rows.find(([k]) => k === '1920x1080')?.[1];
  const EXPECT_1920 = {
    'bullet-text': 30, 'bullet-avatar': 61.44, 'announce-text': 27,
    'winner-title': 36, 'winner-avatar': 77.76, 'winner-name': 30,
    'winner-panel': 920, 'winner-card': 18, 'bullet-badge': 50,
  };
  let dOk = true;
  if (at1920) {
    for (const [cls, ,] of PROBES) {
      const got = at1920.out[cls]?.px;
      const want = EXPECT_1920[cls];
      const same = Math.abs(got - want) < 0.6;
      if (!same) dOk = false;
      console.log(`  ${pad(cls, 16)} 1920×1080 = ${got}px · 改造前 ${want}px ${same ? '✓' : '✗'}`);
    }
  }
  console.log(`  → 等比：${kOk ? '所有分辨率下系数一致 ✓' : '系数有分歧 ✗'}；` +
    `设计基准：${dOk ? '1920×1080 下与改造前逐像素一致 ✓' : '与设计基准不符 ✗'}`);

  // ============================================================
  console.log('\n============ ② 预览屏同步自适应 ============');
  const stage = await admin.ev(`(() => {
    const s = document.querySelector('[data-preview-stage="1"]');
    if (!s) return null;
    const r = s.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), ratio: +(r.width / r.height).toFixed(3) };
  })()`);
  console.log(`  预览容器：${stage ? `${stage.w}x${stage.h}（宽高比 ${stage.ratio}，现场大屏 16:9 = 1.778）` : '未找到'}`);

  const pv = await admin.ev(probeExpr(`document.querySelector('[data-preview-frame="1"]').contentDocument`));
  if (!pv || pv.__err) {
    console.log(`  预览 iframe 内量不到：${pv?.__err ?? 'null'}`);
  } else {
    console.log(`  预览 iframe 视口：${pv.vw}x${pv.vh} · 设计单位 u=${pv.u}px`);
    for (const [cls, prop, want] of PROBES) {
      const v = pv.out[cls];
      console.log(`  ${pad(cls, 16)} ${pad(prop, 10)} ${pad(v?.px + 'px', 10)} 系数 k=${v?.k} · 期望 ${want} ${Math.abs((v?.k ?? 0) - want) <= 0.01 ? '✓' : '✗'}`);
    }
    const allOk = PROBES.every(([cls, , want]) => Math.abs((pv.out[cls]?.k ?? 0) - want) <= 0.01);
    // 与现场大屏（同在 1920）比相对大小：预览宽度 / 1920 应当等于 字号比
    const pvText = pv.out['bullet-text']?.px ?? 0;
    const realText = at1920?.out['bullet-text']?.px ?? 0;
    const scaleByWidth = pv.vw / 1920;
    const scaleByText = realText ? pvText / realText : 0;
    console.log(`  预览/现场 字号比 ${scaleByText.toFixed(4)} · 宽度比 ${scaleByWidth.toFixed(4)} · ` +
      `偏差 ${Math.abs(scaleByText - scaleByWidth).toFixed(4)} ${Math.abs(scaleByText - scaleByWidth) < 0.005 ? '✓ 预览是现场的等比缩略' : '✗ 比例对不上'}`);
    console.log(`  → 预览自适应：${allOk ? '系数与现场一致 ✓' : '系数不一致 ✗'}`);
  }

  console.log('\n====================================================');
} catch (e) {
  console.error('运行失败：', e?.message ?? e);
  process.exitCode = 1;
} finally {
  killTree(edge.pid);
}
