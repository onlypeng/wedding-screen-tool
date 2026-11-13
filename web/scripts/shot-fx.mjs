/**
 * 背景特效「像素体检」：逐个样式截图 + 统计，回答「这个特效到底看不看得见」。
 *
 * 判据（都比actor DOM 断言更贴现场）：
 *   - brightPct   明显亮于底色的像素占比 —— 太低 = 粒子压根没画出来或被压成一团黑；
 *   - colorfulPct 有色偏的像素占比 —— 太低 = 颜色被抹平（或整块只是深色渐变）；
 *   - tileMeanSpread / tileMaxSpread  画面 16 分区的平均亮度差 / 最亮值差 ——
 *     太接近 0 = 「死平的一块深色」，成熟做法一定有明暗层次。
 *
 * 拍摄时先隐藏 / 暂停照片墙：照片会盖住背景，否则量的是照片不是特效。
 *
 * 用法：node web/scripts/shot-fx.mjs [before|after]   （需 8899 + 3000）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { decodePng, stats } from './_png.mjs';

const tag = process.argv[2] || 'before';
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9270;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const OUT = path.resolve(process.cwd(), 'shots', 'fx', tag);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 本次要体检的样式（星星 / 飘雪不在「优化」范围内，只留作对照也一并量） */
const KINDS = ['confetti', 'aurora', 'hearts', 'petals', 'bokeh', 'fireflies', 'bubbles', 'dawn', 'sakuraLight'];

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) { console.log('SKIP  拿不到管理员 token'); process.exit(2); }
const auth = { Authorization: `Bearer ${token}` };
const getJson = (p) => fetch(`${API}${p}`, { headers: auth }).then((r) => r.json());
const postJson = (p, body) =>
  fetch(`${API}${p}`, {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  }).then((r) => r.json());
const post = (p) => fetch(`${API}${p}`, { method: 'POST', headers: auth }).then((r) => r.json());

// 存档：脚本会改背景与照片墙显示，跑完还原
const origin = await getJson('/admin/api/setting/public');

const profile = mkdtempSync(path.join(tmpdir(), 'edge-fx-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
const watchdog = setTimeout(() => { console.log('\n!! watchdog'); killTree(edge.pid); process.exit(3); }, 240000);
watchdog.unref?.();

const rows = [];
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

  mkdirSync(OUT, { recursive: true });

  // 先把照片墙藏起来：背景特效藏不起来，量出来全是照片
  await post('/admin/api/screen/photo-ctrl?action=pause');
  await post('/admin/api/screen/photo-ctrl?action=hide');

  for (const kind of KINDS) {
    await postJson('/admin/api/setting/public', { screen: { background: kind } });
    await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);

    /**
     * 等**背景真的装配成目标样式**，不能固定 sleep。
     *
     * 曾经固定 `sleep(3200)`：SSR 首帧渲的是 `stars` 兜底（`StarBackground` 只有
     * `<canvas class="stars-canvas">`，**没有 `.bgfx` 包装**），client 配置落地前
     * `.bgfx[data-bg-kind]` 根本不存在 —— 于是 aurora 那栏量到的是**兜底画面**，
     * 报出「均值亮度 0.5 / kind=none」这种看起来像「特效没渲染」的假结论。
     * dev 模式首次编译慢，固定等待必然踩。
     *
     * `stars` 目标不存在 `[data-bg-kind]`，退化为等 canvas 出现。
     */
    const want = kind === 'stars' ? null : kind;
    const ready = await (async () => {
      for (let i = 0; i < 60; i += 1) {
        await sleep(500);
        const got = await ev(`(() => {
          if (!${JSON.stringify(want)}) {
            return document.querySelector('.stars-canvas') ? 'stars' : null;
          }
          const r = document.querySelector('[data-bg-kind]');
          return r ? r.dataset.bgKind : null;
        })()`);
        if (got === (want ?? 'stars')) return got;
      }
      return null;
    })();
    if (!ready) console.log(`${kind.padEnd(10)} ⚠ 等背景装配超时（量到的可能不是目标样式）`);
    // 再等粒子把动画铺开（延迟最长的粒子也在屏内了），避免量到「刚起播的空场」
    await sleep(1200);
    const info = await ev(`(() => {
      const root = document.querySelector('.bgfx[data-bg-kind]');
      if (!root) return { kind: 'none' };
      const ps = [...root.querySelectorAll('.bgfx-p')];
      const s0 = ps[0] ? ps[0].querySelector('.bgfx-s') : null;
      const cs = s0 ? getComputedStyle(s0) : null;
      return {
        kind: root.dataset.bgKind,
        count: root.dataset.count || String(ps.length),
        domCount: ps.length,
        bgImage: cs ? cs.backgroundImage.slice(0, 60) : 'no-node',
        bgColor: cs ? cs.backgroundColor : 'no-node',
        w: s0 ? Math.round(s0.getBoundingClientRect().width) : 0,
        h: s0 ? Math.round(s0.getBoundingClientRect().height) : 0,
      };
    })()`);
    const shot = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
    const buf = Buffer.from(shot.data, 'base64');
    writeFileSync(path.join(OUT, `${kind}.png`), buf);
    let st = null;
    try { st = stats(decodePng(buf), 3); } catch (e) { st = { err: String(e) }; }
    rows.push({ kind, info, st });
    console.log(
      `${kind.padEnd(10)} 均值亮度 ${String(st.meanL).padStart(5)}  亮像素 ${String(st.brightPct).padStart(5)}%  ` +
      `彩色 ${String(st.colorfulPct).padStart(5)}%  分区均值差 ${String(st.tileMeanSpread).padStart(5)}  ` +
      `峰值差 ${String(st.tileMaxSpread).padStart(5)}`,
    );
    console.log(`           DOM：${JSON.stringify(info)}`);
  }

  console.log('\n截图已写入：' + OUT);
} catch (e) {
  console.error('脚本异常：', e);
  process.exitCode = 3;
} finally {
  clearTimeout(watchdog);
  try {
    await postJson('/admin/api/setting/public', { screen: { background: origin?.data?.screen?.background ?? 'stars' } });
    await post('/admin/api/screen/photo-ctrl?action=show');
    await post('/admin/api/screen/photo-ctrl?action=resume');
    console.log('已还原背景与照片墙');
  } catch { /* ignore */ }
  killTree(edge.pid);
}
