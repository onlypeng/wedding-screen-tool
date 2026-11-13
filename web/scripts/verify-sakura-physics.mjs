/**
 * 樱花飘落**仿真**验收：证明它在「落」，不是「只左右晃」。
 *
 * 为什么不能用 DOM 断言：花瓣现在画在 canvas 里，页面上一根可查的节点都没有。
 * 所以组件在被注入 `window.__SAKURA_DEBUG__ = true` 时，会把前 6 片的逐帧轨迹
 * 记到 `window.__SAKURA_TRACE__`（见 SakuraBackground 的类注释），这里对它做统计。
 *
 * 五条判据（每条都对应一种「假通过」）：
 *   ① 竖向位移 / 横向位移 ≥ 2.5  —— 否则就是「左右晃」，这是用户原话指的那个问题；
 *   ② 竖向速度 P90/P10 ≥ 1.35   —— 否则是「匀速直线雨」（重力/托举/翻面都没生效）；
 *   ③ 有来回换向、也有几乎不换向的 —— 个体差异；全部同步换向说明还是共用一条曲线；
 *   ④ 翻面角持续变化             —— 否则是平贴着往下平移；
 *   ⑤ 各片平均速度有差异         —— 否则「齐步走」。
 *
 * 另外做两件事把「统计」锚回「画面」：
 *   · 定格后从 canvas 直接取像素，确认轨迹坐标处**真的有粉色被画出来**；
 *   · 把同一条度量函数喂给「匀速直线」的合成数据，确认它会判不合格（检测器自检）。
 *
 * 用法：node web/scripts/verify-sakura-physics.mjs [petals|sakuraLight]
 * 依赖：8899（后端）+ 3000（前端）+ Edge。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { decodePng, stats } from './_png.mjs';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9281;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const KIND = process.argv[2] || 'petals';
const OUT = path.resolve(process.cwd(), '..', '.workbuddy', 'shots', 'sakura');
/** 采样时长（秒）：够跨过 1~2 个托举周期，又不至于让花瓣大片重生污染统计 */
const SAMPLE_SECONDS = 7;
const VIEW = { width: 1600, height: 900 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`  ✓ ${name}${detail ? `（${detail}）` : ''}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${name}${detail ? `（${detail}）` : ''}`);
  }
}

/**
 * 轨迹度量。
 *
 * <p>★ 必须先剔除「重生/环绕」那一帧：花瓣落到底会瞬移到顶部，横穿边界会从另一侧回来，
 * 这两处位移是**场景重置**不是运动 —— 直接统计会得到 Δy 为负、Δx 上千的假数据
 * （第一版就是这样把一片正常的花瓣算成「横向跑了 1500px」）。
 */
export function measure(samples, view) {
  const arr = samples.slice().sort((a, b) => a.t - b.t);
  const jumpX = view.width * 0.4;
  const jumpY = view.height * 0.4;
  let dy = 0;
  let adx = 0;
  let turns = 0;
  let lastSign = 0;
  let segments = 1;
  const speeds = [];
  for (let i = 1; i < arr.length; i += 1) {
    const dt = arr[i].t - arr[i - 1].t;
    const sy = arr[i].y - arr[i - 1].y;
    const sx = arr[i].x - arr[i - 1].x;
    if (dt <= 0) continue;
    if (Math.abs(sx) > jumpX || Math.abs(sy) > jumpY) {
      segments += 1;
      lastSign = 0;
      continue;
    }
    dy += sy;
    adx += Math.abs(sx);
    speeds.push(sy / dt);
    const sign = Math.sign(sx);
    if (sign !== 0 && lastSign !== 0 && sign !== lastSign) turns += 1;
    if (sign !== 0) lastSign = sign;
  }
  const sorted = speeds.slice().sort((a, b) => a - b);
  const q = (t) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * t)))] || 0;
  const tumble = arr.map((s) => s.tumble);
  return {
    span: Math.round((arr[arr.length - 1].t - arr[0].t) * 10) / 10,
    dy: Math.round(dy),
    adx: Math.round(adx),
    ratio: adx < 1 ? Infinity : Math.abs(dy) / adx,
    median: Math.round(q(0.5)),
    p10: Math.round(q(0.1)),
    p90: Math.round(q(0.9)),
    speedRatio: q(0.1) > 0 ? q(0.9) / q(0.1) : Infinity,
    turns,
    segments,
    tumbleSpan: Math.round((Math.max(...tumble) - Math.min(...tumble)) * 10) / 10,
  };
}

/** 检测器自检用：合成一条「匀速直线的雨」——旧 CSS 实现就是这个形态 */
function syntheticStraight(count = 240) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const t = i * (1 / 60);
    out.push({ id: 0, t, x: 800 + 20 * t, y: 60 * t, tumble: 0, vy: 60 });
  }
  return out;
}

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) { console.log('SKIP 拿不到管理员 token'); process.exit(2); }
const auth = { Authorization: `Bearer ${token}` };
const postJson = (p, body) => fetch(`${API}${p}`, {
  method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}),
}).then((r) => r.json());
const post = (p) => fetch(`${API}${p}`, { method: 'POST', headers: auth }).then((r) => r.json());

const origin = await (await fetch(`${API}/admin/api/setting/public`, { headers: auth })).json();
const originScreen = origin?.data?.screen ?? {};

const profile = mkdtempSync(path.join(tmpdir(), 'edge-sakura-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
const watchdog = setTimeout(() => { console.log('!! watchdog'); killTree(edge.pid); process.exit(3); }, 240000);
watchdog.unref?.();

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page').webSocketDebuggerUrl;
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
  await send('Emulation.setDeviceMetricsOverride', {
    width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1, mobile: false,
  }, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  mkdirSync(OUT, { recursive: true });
  // 照片墙会盖住背景：先藏起来，量到的才是背景
  await post('/admin/api/screen/photo-ctrl?action=pause');
  await post('/admin/api/screen/photo-ctrl?action=hide');
  await postJson('/admin/api/setting/public', { screen: { background: KIND } });

  // 调试钩子必须赶在页面脚本之前装
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.__SAKURA_DEBUG__ = true; window.__SAKURA_TRACE__ = [];',
  }, sessionId);
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);

  console.log(`\n============ ① 装配（${KIND}）============`);
  let ready = null;
  for (let i = 0; i < 60; i += 1) {
    await sleep(500);
    ready = await ev(`(() => {
      const c = document.querySelector('.sakura-canvas');
      if (!c) return null;
      const root = document.querySelector('.bgfx[data-bg-kind]');
      return {
        kind: root ? root.dataset.bgKind : null,
        count: root ? Number(root.dataset.count) : 0,
        engine: c.dataset.engine || '',
        cw: c.clientWidth, ch: c.clientHeight, bw: c.width, bh: c.height,
      };
    })()`);
    if (ready && ready.kind === KIND) break;
  }
  check('大屏背景已切到目标样式', ready?.kind === KIND, JSON.stringify(ready));
  check('花瓣层是 canvas（不再是 CSS 粒子）', ready?.engine === 'sakura-physics', ready?.engine || '—');
  check('画布铺满视口', ready?.cw === VIEW.width && ready?.ch === VIEW.height, `${ready?.cw}×${ready?.ch}`);
  check('画布按设备像素比放大（不糊）', (ready?.bw ?? 0) >= VIEW.width, `bitmap ${ready?.bw}×${ready?.bh}`);
  check('粒子数量与配置一致', ready?.count >= 40, `data-count=${ready?.count}`);

  console.log('\n============ ② 逐帧轨迹（7 秒）============');
  await ev('window.__SAKURA_TRACE__ = []; 1');
  await sleep(SAMPLE_SECONDS * 1000);
  const trace = (await ev('window.__SAKURA_TRACE__')) || [];
  const info = await ev('window.__SAKURA_INFO__');
  check('采到逐帧轨迹', trace.length > 600, `${trace.length} 条 / ${info?.count ?? '?'} 片`);

  const byId = new Map();
  trace.forEach((s) => {
    if (!byId.has(s.id)) byId.set(s.id, []);
    byId.get(s.id).push(s);
  });
  const rows = [...byId.entries()]
    .map(([pid, arr]) => ({ pid, ...measure(arr, VIEW) }))
    .filter((r) => r.span >= SAMPLE_SECONDS * 0.8);

  console.log('片  时长   Δy      Δx    Δy/Δx  中位速度 P10  P90  起伏  换向  翻滚');
  rows.forEach((r) => {
    console.log(
      `#${r.pid}  ${String(r.span).padEnd(4)} ${String(r.dy).padStart(5)} ${String(r.adx).padStart(6)}` +
      ` ${(Number.isFinite(r.ratio) ? r.ratio.toFixed(2) : '∞').padStart(6)}` +
      ` ${String(r.median).padStart(7)} ${String(r.p10).padStart(4)} ${String(r.p90).padStart(4)}` +
      ` ${r.speedRatio.toFixed(2).padStart(5)} ${String(r.turns).padStart(4)} ${r.tumbleSpan.toFixed(1).padStart(5)}`,
    );
  });

  const okRatio = rows.filter((r) => r.ratio >= 2.5).length;
  check(
    '竖向为主：Δy/Δx ≥ 2.5（不是「只左右晃」）',
    okRatio >= Math.ceil(rows.length * 0.6),
    `${okRatio}/${rows.length} 片达标`,
  );
  /*
   * 用**中位数**判，别用「达标片数占比」。
   *
   * <p>bobAmp 是逐片随机的（0.2~0.95），振幅小的那几片速度本来就平稳 —— 占比式判据
   * 会因为「这次抽到几片小振幅」时红时绿（实测 petals 一次 6/6、sakuraLight 一次 1/6）。
   * 中位数对个别极端值不敏感，能稳定表达「多数花瓣的下落速度都在起伏」。
   */
  const sortedVar = rows.map((r) => r.speedRatio).sort((a, b) => a - b);
  const midVar = sortedVar[Math.floor(sortedVar.length / 2)] ?? 0;
  check(
    '下落速度有起伏（P90/P10 中位 ≥ 1.35，不是匀速直线）',
    rows.length >= 8 && midVar >= 1.35,
    `${rows.length} 片，中位 ${midVar.toFixed(2)}（区间 ${sortedVar[0]?.toFixed(2)}~${sortedVar[sortedVar.length - 1]?.toFixed(2)}）`,
  );
  const swingers = rows.filter((r) => r.turns >= 2).length;
  check(
    '横向有来回换向（≥2 次的占多数）',
    swingers >= Math.ceil(rows.length * 0.5),
    `${swingers}/${rows.length} 片`,
  );
  /*
   * 「个体差异」改用**参数分布**判，不用 6 片轨迹判。
   *
   * <p>轨迹里「有几片几乎不换向」取决于随机抽到哪 6 片 —— 阈值写死会时红时绿
   * （实测：同一份代码两次跑，一次 1/6、一次 0/6）。而 `flutterAmp` 是逐片确定的，
   * 全量 64 片的分布能稳定表达「既有几乎笔直落下的，也有大幅横摆的」。
   */
  const amps = Array.isArray(info?.amps) ? info.amps : [];
  check(
    '个体差异：既有几乎不横摆的（≈0），也有大幅横摆的（≥110）',
    amps.length >= 40 && Math.min(...amps) < 45 && Math.max(...amps) >= 110,
    `flutterAmp 区间 ${amps.length ? `${Math.min(...amps)}~${Math.max(...amps)}` : '—'}`,
  );
  const tumbling = rows.filter((r) => r.tumbleSpan >= 1.5).length;
  check(
    '下落过程中在翻面（翻滚角变化 ≥ 1.5rad）',
    tumbling === rows.length,
    `${tumbling}/${rows.length} 片`,
  );
  check('没有出现负位移（说明重生/环绕已被正确剔除）', rows.every((r) => r.dy > 0), rows.map((r) => r.dy).join(','));

  // 速度差异同样用全量分布判（6 片的极差随机性太大）
  const allSpeeds = (Array.isArray(info?.speeds) ? info.speeds : []).slice().sort((a, b) => a - b);
  const sMedian = allSpeeds[Math.floor(allSpeeds.length / 2)] || 0;
  const sSpread = sMedian > 0
    ? (allSpeeds[Math.floor(allSpeeds.length * 0.9)] - allSpeeds[Math.floor(allSpeeds.length * 0.1)]) / sMedian
    : 0;
  check(
    '各片速度互不相同（不是同一套曲线换时长）',
    allSpeeds.length >= 40 && sSpread >= 0.3,
    `P90-P10 / 中位 = ${sSpread.toFixed(2)}（${allSpeeds.length} 片）`,
  );

  console.log('\n============ ③ 检测器自检（反证：匀速直线必须被判不合格）============');
  const fake = measure(syntheticStraight(), VIEW);
  console.log(`  合成直线：Δy/Δx=${Number.isFinite(fake.ratio) ? fake.ratio.toFixed(2) : '∞'} 起伏=${fake.speedRatio.toFixed(2)} 换向=${fake.turns} 翻滚=${fake.tumbleSpan}`);
  check('匀速直线的「起伏」不达标（说明第 2 条不是空断言）', fake.speedRatio < 1.35, `P90/P10=${fake.speedRatio.toFixed(2)}`);
  check('匀速直线没有换向、没有翻滚', fake.turns === 0 && fake.tumbleSpan === 0, `换向=${fake.turns} 翻滚=${fake.tumbleSpan}`);

  console.log('\n============ ④ 画面锚定：轨迹坐标处确实画出了花瓣 ============');
  await ev('window.__SAKURA_FREEZE__ = true; 1');
  await sleep(200);
  const inside = rows
    .map((r) => byId.get(r.pid).slice(-1)[0])
    .filter((s) => s.x > 80 && s.x < VIEW.width - 80 && s.y > 70 && s.y < VIEW.height - 70);
  /*
   * 在几个候选里挑**像素最多的那一片**再断言。
   *
   * <p>只取第一片会假红：sakuraLight 的花瓣只有 8~14px，侧立时投影更窄，
   * 32×32 窗口里可能只有十来个像素（实测命中 10 ⇒ 误判成「没画出来」）。
   */
  const candidates = inside.slice(0, 6).map((q) => ({ x: Math.round(q.x), y: Math.round(q.y) }));
  const hits = candidates.length
    ? await ev(`(() => {
      const c = document.querySelector('.sakura-canvas');
      const g = c.getContext('2d');
      const dpr = c.width / c.clientWidth;
      return ${JSON.stringify(candidates)}.map((q) => {
        const d = g.getImageData((q.x - 22) * dpr, (q.y - 22) * dpr, Math.round(44 * dpr), Math.round(44 * dpr)).data;
        let hit = 0; let best = null;
        for (let i = 0; i < d.length; i += 4) {
          const [r, gg, b, a] = [d[i], d[i + 1], d[i + 2], d[i + 3]];
          if (a > 60 && r > 140 && r > gg) { hit += 1; if (!best || r > best[0]) best = [r, gg, b, a]; }
        }
        return { ...q, hit, best };
      });
    })()`)
    : [];
  const bestHit = (hits || []).reduce((m, h) => (h.hit > (m?.hit ?? -1) ? h : m), null);
  check(
    '候选花瓣位置处取到粉色像素（统计与画面同源）',
    (bestHit?.hit ?? 0) >= 20,
    bestHit ? `命中 ${bestHit.hit} 像素 @(${bestHit.x},${bestHit.y})，最亮 ${JSON.stringify(bestHit.best)}` : '没有落在画面内的样本',
  );

  if (bestHit) {
    const zoom = await send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: Math.max(0, bestHit.x - 70), y: Math.max(0, bestHit.y - 50), width: 140, height: 100, scale: 6 },
    }, sessionId);
    writeFileSync(path.join(OUT, `${KIND}-zoom.png`), Buffer.from(zoom.data, 'base64'));
  }

  const shot = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  writeFileSync(path.join(OUT, `${KIND}.png`), Buffer.from(shot.data, 'base64'));
  await ev('window.__SAKURA_FREEZE__ = false; 1');

  const png = decodePng(readFileSync(path.join(OUT, `${KIND}.png`)));
  const st = stats(png);
  // stats() 的百分比字段已经是「百分数」（已 ×100 并 toFixed），别再乘一遍
  console.log(`\n  画面统计：彩色像素 ${st.colorfulPct}% · 亮点 ${st.brightPct}% · 均值亮度 ${st.meanL}`);
  check('画面上有足够多的彩色像素（花瓣真的被画出来了）', Number(st.colorfulPct) > 2, `${st.colorfulPct}%`);

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
} finally {
  clearTimeout(watchdog);
  killTree(edge.pid);
  // 还原现场
  await postJson('/admin/api/setting/public', { screen: originScreen }).catch(() => {});
  await post('/admin/api/screen/photo-ctrl?action=show').catch(() => {});
  await post('/admin/api/screen/photo-ctrl?action=resume').catch(() => {});
  process.exitCode = fail > 0 ? 1 : 0;
}
