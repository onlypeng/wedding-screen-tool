/**
 * 验收：百叶窗切换（2026-11-07 重做后）。
 *
 * 旧实现的三个毛病（都在这里钉住）：
 *   ① `mask-size` 由 2% 长到 200% ⇒ 起点是 **50 条 9px 细纹**，与像素栅格打架像扫描线；
 *   ② mask-size 变化时相位锚在左上角 ⇒ 每条黑带的上边缘都在**往下滑**，50 条一起滑 = 乱；
 *   ③ 硬边 + 大位移 ⇒ 边缘锯齿/频闪。
 *
 * 新实现：条数固定 8（`--blinds-pitch: 12.5%`）、缝隙从中心对称收到 0、`--blinds-half`
 * 用 `@property` 注册成 `<percentage>` 才能被关键帧插值。
 *
 * 断言：
 *   B1 用的是 repeating-linear-gradient，周期 12.5%（= 8 条）
 *   B2 过渡中 `--blinds-half` 是**连续插值**（多个不同值），不是跳变
 *   B3 起点接近 6.25%（新图几乎全遮）、结束时为 0（完全显示）
 *   B4 全程 `mask-size: auto` —— 不再靠 mask-size 动画，所以没有任何横向位移
 *
 * 用法：node web/scripts/verify-blinds-transition.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import os from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9860);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass += 1; console.log(`  ✓ ${name}${detail ? `  （${detail}）` : ''}`); }
  else { fail += 1; console.log(`  ✗ ${name}${detail ? `  （${detail}）` : ''}`); }
}

const LAN_IP = (() => {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) if (item.family === 'IPv4' && !item.internal) return item.address;
  }
  return '127.0.0.1';
})();
const WEB = process.env.SCREEN_WEB || `http://${LAN_IP}:3000`;

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: 'test-admin-pwd' }),
})).json();
const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${login.data.token}` };
const saveCfg = (patch) => fetch(`${API}/admin/api/setting/public`, {
  method: 'POST', headers: auth, body: JSON.stringify({ screen: patch }),
});
const post = (p) => fetch(`${API}/admin/api/screen/${p}`, { method: 'POST', headers: auth });

const pubBefore = await (await fetch(`${API}/config/public`)).json();
const before = {
  effect: pubBefore?.data?.screen?.effect,
  transitionMs: pubBefore?.data?.screen?.transitionMs,
};
await saveCfg({ effect: 'blinds', transitionMs: 1200 });
await sleep(1200);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-blindsv-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
let wsUrl = null;
for (let i = 0; i < 80 && !wsUrl; i += 1) {
  try {
    const l = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    wsUrl = l.find((t) => t.type === 'page')?.webSocketDebuggerUrl ?? null;
  } catch { /* 等启动 */ }
  if (!wsUrl) await sleep(250);
}
const ws = new WebSocket(wsUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let seq = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  const q = pending.get(m.id);
  if (!q) return;
  pending.delete(m.id);
  m.error ? q.j(new Error(JSON.stringify(m.error))) : q.r(m.result);
};
const send = (method, params = {}) => new Promise((r, j) => {
  seq += 1;
  pending.set(seq, { r, j });
  ws.send(JSON.stringify({ id: seq, method, params }));
});
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) return { __err: r.exceptionDetails.text };
  return r.result?.value;
};

try {
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `${WEB}/screen` });
  await sleep(9000);
  await post('photo-ctrl?action=pause');
  await sleep(400);

  const waitIdle = async () => {
    for (let i = 0; i < 120; i += 1) {
      if (!(await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide.leaving'))`))) {
        await sleep(350);
        if (!(await ev(`Boolean(document.querySelector('.screen-carousel .carousel-slide.leaving'))`))) return true;
      }
      await sleep(100);
    }
    return false;
  };

  // 等照片解码：刚打开时可能只有前几张有 naturalWidth
  const READ_ASPECTS = `JSON.stringify(Array.from(document.querySelectorAll('.screen-carousel .carousel-slide'))
    .map(function (s, i) { var im = s.querySelector('.carousel-img');
      return { i: i, ar: im && im.naturalWidth ? im.naturalWidth / im.naturalHeight : 0 }; })
    .filter(function (x) { return x.ar > 0; }))`;
  let aspects = [];
  for (let i = 0; i < 30; i += 1) {
    const raw = await ev(READ_ASPECTS);
    try { aspects = JSON.parse(String(raw)); } catch { aspects = []; }
    if (Array.isArray(aspects) && aspects.length >= 2) break;
    await sleep(1000);
  }
  if (!Array.isArray(aspects) || aspects.length < 2) throw new Error('照片还没加载出来，无法挑片');
  const sorted = [...aspects].sort((a, b) => a.ar - b.ar);
  const narrow = sorted[0];
  const wide = sorted[sorted.length - 1];

  await post(`photo-jump?index=${narrow.i}`);
  await waitIdle();

  // 开拍：页面内逐帧记录（跨 CDP 采样会把 1.2s 的过渡拍成「首帧就过半」）
  await ev(`(() => {
    window.__b = [];
    const t0 = performance.now();
    const tick = () => {
      const el = document.querySelector('.screen-carousel .carousel-slide.active');
      if (el) {
        const cs = getComputedStyle(el);
        window.__b.push({
          t: Math.round(performance.now() - t0),
          // 只在「正在过渡」的帧里算：静止时动画已 fill 到终点（half=0），会把起点判错
          lv: Boolean(document.querySelector('.screen-carousel .carousel-slide.leaving')),
          half: cs.getPropertyValue('--blinds-half').trim(),
          size: cs.maskSize || cs.webkitMaskSize,
          img: String(cs.maskImage || cs.webkitMaskImage || ''),
        });
      }
      if (performance.now() - t0 < 2000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return true;
  })()`);
  await post(`photo-jump?index=${wide.i}`);
  await sleep(2200);

  const rec = await ev(`window.__b || []`);
  check('B0 采到百叶窗过渡的帧', Array.isArray(rec) && rec.length > 20,
    `${Array.isArray(rec) ? rec.length : 0} 帧`);

  if (Array.isArray(rec) && rec.length) {
    const mid = rec.filter((f) => f.lv && f.img.includes('repeating-linear-gradient'));
    check('B1 用的是 repeating-linear-gradient（不是旧版的 mask-size 缩放）',
      mid.length > 0, `过渡中 ${mid.length} 帧命中`);
    check('B1b 周期 12.5%（= 8 条百叶）',
      mid.length > 0 && mid[0].img.includes('12.5%'), String(mid[0]?.img).slice(0, 80));

    const halves = mid
      .map((f) => Number.parseFloat(f.half))
      .filter((n) => Number.isFinite(n));
    const uniq = new Set(halves.map((n) => n.toFixed(3)));
    check('B2 --blinds-half 是连续插值（>8 个不同值，不是跳变）', uniq.size > 8,
      `${uniq.size} 个不同值，首 ${halves[0]?.toFixed(2)}% → 末 ${halves[halves.length - 1]?.toFixed(2)}%`);
    check('B3 起点接近 6.25%（新图几乎全遮）',
      halves.length > 0 && halves[0] >= 5.5, `${halves[0]?.toFixed(2)}%`);
    check('B3b 结束时为 0%（完全显示）',
      halves.length > 0 && halves[halves.length - 1] <= 0.05, `${halves[halves.length - 1]?.toFixed(3)}%`);

    const sizes = new Set(mid.map((f) => f.size));
    check('B4 全程 mask-size: auto（不再靠 mask-size 动画 ⇒ 没有横向位移）',
      sizes.size === 1 && sizes.has('auto'), [...sizes].join('/'));
  }

  /* ============================================================
     旧图一侧：大图 → 小图（2026-11-08 用户「小图出现了，大图却一直没消失」）
     ------------------------------------------------------------
     卡片是内容尺寸的：新卡比旧卡小时，新图的 mask 扫不到新卡以外的区域，
     旧图若还用 `lvHold`（全程 opacity 1）就会在那里整块亮着，直到过渡结束才消失
     —— 实测 2500ms 的过渡里旧图 opacity 1.00 挺了 2011ms。
     现在旧图拿到的是**反相百叶**：两端透明、只剩每格中间一条，随 `--blinds-half`
     一起收窄到 0。下面四条钉住它。
     ============================================================ */
  await waitIdle();
  await ev(`(() => {
    window.__b2 = [];
    const t0 = performance.now();
    const tick = () => {
      const root = document.querySelector('.screen-carousel');
      const act = root && root.querySelector('.carousel-slide.active');
      const lv = root && root.querySelector('.carousel-slide.leaving');
      if (act && lv) {
        const cs = getComputedStyle(act);
        const ls = getComputedStyle(lv);
        window.__b2.push({
          t: Math.round(performance.now() - t0),
          actHalf: Number.parseFloat(cs.getPropertyValue('--blinds-half')),
          lvHalf: Number.parseFloat(ls.getPropertyValue('--blinds-half')),
          lvName: ls.animationName,
          lvMask: String(ls.maskImage || ls.webkitMaskImage || '').replace(/\\s+/g, ' '),
        });
      }
      if (performance.now() - t0 < 2200) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return true;
  })()`);
  // 此刻停在宽图（上一步刚跳过来）⇒ 再跳窄图就是「大 → 小」
  await post(`photo-jump?index=${narrow.i}`);
  await sleep(2400);
  const rec2 = await ev('window.__b2 || []');
  check('L0 采到「大图 → 小图」过渡的帧', Array.isArray(rec2) && rec2.length > 10,
    `${Array.isArray(rec2) ? rec2.length : 0} 帧`);

  if (Array.isArray(rec2) && rec2.length) {
    check('L1 旧图跑的是 lvBlinds（★ 不能复用 carBlinds：同名动画在同一节点上不重播，会停在末帧）',
      rec2.every((f) => f.lvName === 'lvBlinds'), rec2[0].lvName);

    const both = rec2.filter((f) => Number.isFinite(f.actHalf) && Number.isFinite(f.lvHalf));
    const same = both.filter((f) => Math.abs(f.actHalf - f.lvHalf) < 0.2);
    check('L2 新旧两侧的 --blinds-half 同帧同值（互补才严丝合缝）',
      both.length > 0 && same.length / both.length > 0.9,
      `${same.length}/${both.length} 帧；首帧 ${both[0]?.actHalf?.toFixed(2)}% / ${both[0]?.lvHalf?.toFixed(2)}%`);

    check('L3 旧图起始不是 0%（停在 0% 就是「不重播」，旧图第一帧就没了）',
      both.length > 0 && both[0].lvHalf >= 5.5, `${both[0]?.lvHalf?.toFixed(2)}%`);

    const maskOk = rec2.filter((f) => f.lvMask.includes('repeating-linear-gradient')
      && f.lvMask.includes('rgba(0, 0, 0, 0) 0px'));
    check('L4 旧图带的是反相百叶（0px 处透明，中段不透明）',
      maskOk.length === rec2.length, String(rec2[0].lvMask).slice(0, 90));
  }

  /* 另外三款擦除类的出场（静态检查）：它们同样不能用 lvHold，且必须带互补 mask。
     `verify-photo-switch-ghost` 只钉了「reveal 不参与收缩」，钉不到这里。 */
  const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8');
  for (const [fx, key] of [['reveal', '--reveal-x'], ['iris', '--iris-r'], ['curtain', '--curtain-x']]) {
    const block = css.match(new RegExp(`\\.carousel-slide\\.lv-${fx}\\s*\\{([\\s\\S]*?)\\n\\}`));
    const body = block?.[1] ?? '';
    check(`L5 ${fx} 的出场不再用 lvHold，且带互补 mask（${key}）`,
      Boolean(block) && !/animation:\s*lvHold/.test(body) && body.includes('mask-image')
        && body.includes(key),
      block ? body.replace(/\s+/g, ' ').slice(0, 70) : '规则缺失');
  }
} finally {
  await post('photo-ctrl?action=resume').catch(() => undefined);
  await saveCfg({
    effect: before.effect ?? 'random',
    transitionMs: before.transitionMs ?? 800,
  }).catch(() => undefined);
  ws.close();
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
}
process.exit(fail === 0 ? 0 : 1);
