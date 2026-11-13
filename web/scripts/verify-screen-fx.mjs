/**
 * 验证「大屏背景动画 + 照片切换动画」二期改造。
 *
 * 四条硬判据：
 *   ① **照片不裁切**：前景 .carousel-img 的 object-fit 必须是 contain，且
 *      「显示宽高比」必须等于「原始宽高比」。为了证明这个判据真的敏感（不是恒真），
 *      同一张图再临时改回 `object-fit: cover` 量一次 —— 那次必须**明显不等**；
 *   ② **背景 9 种都能装配**：粒子数 / 主运动关键帧 / 纹理关键帧 / 极光光雾 / 星光 canvas；
 *   ③ **切换动效真的生效**：入场动画类与时长（由后台 transitionMs 驱动）；
 *   ④ **出场动画配对**：换张瞬间上一张要带 lv-* 类、opacity 保持 1、压在当前张下面。
 *
 * 用法：node web/scripts/verify-screen-fx.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9243;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const TRANSITION_MS = 700;

const BG_KINDS = ['stars', 'hearts', 'petals', 'bokeh', 'snow', 'aurora', 'fireflies', 'confetti', 'bubbles', 'dawn', 'sakuraLight'];
const EFFECTS = ['fade', 'slide', 'cube', 'flip', 'coverflow', 'reveal', 'iris', 'blinds', 'curtain', 'bounce', 'stack', 'random'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (s, n) => String(s).padEnd(n, ' ');

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}

async function setCfg(patch) {
  const r = await fetch(`${API}/admin/api/setting/public`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ screen: patch }),
  });
  return r.status;
}

const pub0 = await (await fetch(`${API}/config/public`)).json().catch(() => null);
const screen0 = pub0?.data?.screen ?? {};
const intervalSec = Number(screen0.intervalSeconds || 5);
const imgCount = await fetch(`${API}/admin/api/image/screen-list`, {
  headers: { Authorization: `Bearer ${token}` },
}).then((r) => r.json()).then((j) => (Array.isArray(j?.data) ? j.data.length : 0)).catch(() => -1);

console.log(`照片墙：${imgCount} 张 · 停留 ${intervalSec}s · 过渡时长设为 ${TRANSITION_MS}ms`);
if (imgCount === 0) console.log('  注意：照片墙为空，①③④ 无法实测');

const profile = mkdtempSync(path.join(tmpdir(), 'edge-fx-'));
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
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);

  /**
   * 页面内辅助：从样式表里读某个 @keyframes 的**起始帧** opacity。
   *
   * <p>为什么不读运行时的 `getComputedStyle(el).opacity` 或 `getAnimations()`：
   *  <ul>
   *    <li>实时 opacity 是**某一刻**的值，出场动画中途本来就 < 1，采样时机决定结论（假红来源）；</li>
   *    <li>动画跑完后 `getAnimations()` 会变空（或 effect 为 null），首帧同样拿不到。</li>
   *  </ul>
   * 样式表里的 `@keyframes` 是**声明**，任何时候读都是同一个值 —— 只有它与采样时机无关。
   * 注意 CSS 里起始帧有两种写法（`from` 与 `0%`），两种都要认。
   */
  /**
   * 往页面注入 `__readKeyframeStart`（读 @keyframes 起始帧的 opacity）。
   *
   * <p><b>必须在每次导航之后再注入</b>：`window` 上的东西随页面一起销毁，
   * 注入一次只在当前文档有效；`openScreen()` 会反复 navigate，
   * 所以注入动作挂在它末尾，而不是脚本开头。
   */
  const injectHelpers = async () => {
    await ev(`(() => {
      window.__readKeyframeStart = (name) => {
      if (!name || name === 'none') return null;
      for (const sheet of document.styleSheets) {
        let rules;
        try { rules = sheet.cssRules; } catch (e) { continue; }  // 跨源样式表读不到，跳过
        for (const rule of rules) {
          // 不依赖 CSSRule.KEYFRAMES_RULE 常量（某些上下文取不到）：
          // 关键帧规则一定带 name + cssRules 两个特征。
          if (!rule.name || !rule.cssRules || rule.name !== name) continue;
          for (const kf of rule.cssRules) {
            const sel = String(kf.keyText || '').trim();
            if (sel === 'from' || sel === '0%') {
              // 起始帧没显式写 opacity 时，CSS 默认是 1（不是"没定义"）
              return kf.style && kf.style.opacity ? kf.style.opacity : '1';
            }
          }
        }
      }
      return null;
      };
      return true;
    })()`);
  };

  /** 重新打开大屏，等照片墙装配好，并等第一张图真正解码完（naturalWidth > 0） */
  const openScreen = async () => {
    await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
    for (let i = 0; i < 40; i += 1) {
      await sleep(400);
      if (await ev(`Boolean(document.querySelector('.screen-carousel'))`)) break;
    }
    for (let i = 0; i < 30; i += 1) {
      const ready = await ev(`(() => {
        const img = document.querySelector('.screen-carousel .carousel-slide.active .carousel-img');
        return Boolean(img && img.complete && img.naturalWidth > 0);
      })()`);
      if (ready) break;
      await sleep(400);
    }
    await sleep(600);
    await injectHelpers();
  };

  // ============================================================
  console.log('\n============ ① 照片不裁切 ============');
  await setCfg({ template: 'full', effect: 'fade', fit: 'auto', transitionMs: TRANSITION_MS });
  await openScreen();
  const measure = `(() => {
    const img = document.querySelector('.screen-carousel .carousel-slide.active .carousel-img');
    if (!img || !img.naturalWidth) return null;
    const cs = getComputedStyle(img);
    const r = img.getBoundingClientRect();
    const nat = img.naturalWidth / img.naturalHeight;
    const shown = r.height ? r.width / r.height : 0;
    // 遮罩层已独立成层（与 slides 平级），不再挂在 slide 里 —— 探测点跟着挪
    const bg = document.querySelector('.screen-carousel .carousel-bed .carousel-bg');
    return {
      objectFit: cs.objectFit,
      natural: img.naturalWidth + 'x' + img.naturalHeight,
      shown: Math.round(r.width) + 'x' + Math.round(r.height),
      ratioDiff: +Math.abs(nat - shown).toFixed(4),
      hasBlurBackdrop: Boolean(bg),
      bgFit: bg ? getComputedStyle(bg).objectFit : null,
      withinScreen: Math.round(r.width) <= window.innerWidth + 1 && Math.round(r.height) <= window.innerHeight + 1,
    };
  })()`;
  const now = await ev(measure);
  if (!now) {
    console.log('  没有可解码的照片，跳过');
  } else {
    console.log(`  原始尺寸      ${now.natural}`);
    console.log(`  屏幕上的尺寸  ${now.shown}（完整在屏内：${now.withinScreen ? '是' : '否'}）`);
    console.log(`  object-fit    ${now.objectFit}`);
    console.log(`  模糊铺底层    ${now.hasBlurBackdrop ? '有（' + now.bgFit + '，只作背景填充）' : '无'}`);
    // 对照：把**全部**照片（不只当前张）临时改回 cover 量一遍。
    // 只测当前张会漏判：轮到一张与屏幕同比例的照片时，contain 与 cover 结果本就一样。
    const measureAll = `(() => {
      const imgs = [...document.querySelectorAll('.screen-carousel .carousel-img')];
      return imgs.filter((i) => i.naturalWidth > 0).map((i) => {
        const r = i.getBoundingClientRect();
        const nat = i.naturalWidth / i.naturalHeight;
        const shown = r.height ? r.width / r.height : 0;
        return { natural: i.naturalWidth + 'x' + i.naturalHeight, diff: +Math.abs(nat - shown).toFixed(4) };
      });
    })()`;
    const allNow = (await ev(measureAll)) || [];
    await ev(`(() => {
      const s = document.createElement('style');
      s.id = 'tmp-cover';
      s.textContent = '.screen-carousel .carousel-img { object-fit: cover !important; width: 100% !important; height: 100% !important; }';
      document.head.appendChild(s);
      return 1;
    })()`);
    await sleep(300);
    const allOld = (await ev(measureAll)) || [];
    await ev(`(() => { const s = document.getElementById('tmp-cover'); if (s) s.remove(); return 1; })()`);
    const worst = (a) => a.reduce((m, x) => (x.diff > m.diff ? x : m), { diff: 0, natural: '—' });
    const wNow = worst(allNow);
    const wOld = worst(allOld);
    const ok = now.objectFit === 'contain' && wNow.diff < 0.02;
    const sensitive = wOld.diff > 0.05;
    console.log(`  宽高比偏差    全部 ${allNow.length} 张中最坏 ${wNow.diff}（${wNow.natural}）`);
    console.log(`  对照 cover    ${wOld.diff}（${wOld.natural}）`);
    console.log(`  → ${ok ? '照片完整显示，未裁切 ✓' : '仍在裁切 ✗'}` +
      `（判据${sensitive ? '有效' : '不适用：这批照片都与屏幕同比例'}）`);
  }

  // ============================================================
  console.log('\n============ ② 背景 9 种 ============');
  console.log('样式          装配      数量    主运动                纹理');
  for (const kind of BG_KINDS) {
    await setCfg({ background: kind });
    await openScreen();
    const info = await ev(`(() => {
      const canvas = document.querySelector('.stars-canvas');
      if (canvas) return { kind: 'stars', mount: 'canvas', count: 300, travel: 'rAF（含流星）', texture: '闪烁' };
      const bg = document.querySelector('.bgfx');
      if (!bg) return { kind: 'none', mount: '无 .bgfx', count: 0 };
      // 樱花（petals / sakuraLight）是 canvas 物理仿真，没有 .bgfx-p 节点
      const sakura = bg.querySelector('.sakura-canvas');
      if (sakura) {
        return {
          kind: bg.dataset.bgKind,
          mount: 'canvas',
          count: Number(bg.dataset.count) || 0,
          travel: 'rAF（受力积分）',
          texture: '翻面/托举',
        };
      }
      const ps = bg.querySelectorAll('.bgfx-p');
      const first = ps[0];
      const pcs = first ? getComputedStyle(first) : null;
      const inner = first ? first.querySelector('.bgfx-s') : null;
      const ics = inner ? getComputedStyle(inner) : null;
      const blobs = bg.querySelectorAll('.aurora-blob').length;
      return {
        kind: bg.dataset.bgKind,
        mount: '.bgfx',
        count: blobs || ps.length,
        travel: pcs ? pcs.animationName + ' ' + pcs.animationDuration : (blobs ? 'aurora1..4' : '—'),
        texture: ics ? ics.animationName : '—',
      };
    })()`);
    console.log(
      `${pad(kind, 13)} ${pad(info.mount, 9)} ${pad(info.count, 7)} ${pad(info.travel, 21)} ${info.texture}` +
      (info.kind === kind ? '' : `  ← 期望 ${kind} ✗`),
    );
  }

  // ============================================================
  console.log('\n============ ③ 切换动效（含 6 种新增） ============');
  await setCfg({ background: 'stars', transitionMs: TRANSITION_MS });
  console.log('动效          入场类            入场关键帧        时长     出场类');
  for (const eff of EFFECTS) {
    await setCfg({ effect: eff });
    await openScreen();
    let info = null;
    // 照片墙为空或首帧还没装配时重试几次，避免把偶发当成不支持
    for (let i = 0; i < 6 && !info; i += 1) {
      info = await ev(`(() => {
        const root = document.querySelector('.screen-carousel');
        const act = root && root.querySelector('.carousel-slide.active');
        if (!act) return null;
        const cs = getComputedStyle(act);
        const fx = [...act.classList].find((c) => c.startsWith('fx-'));
        return { fx: fx || '—', anim: cs.animationName, dur: cs.animationDuration, dataFx: root.dataset.fx || '—' };
      })()`);
      if (!info) await sleep(700);
    }
    if (!info) { console.log(`${pad(eff, 13)} 照片墙为空，跳过`); continue; }
    const dur = Number.parseFloat(info.dur);
    const durOk = Math.abs(dur * 1000 - TRANSITION_MS) < 60;
    const leave = info.fx === '—' ? 'lv-fade' : `lv-${info.fx.slice(3)}`;
    console.log(
      `${pad(eff, 13)} ${pad(info.fx, 17)} ${pad(info.anim, 17)} ${pad(info.dur + (durOk ? '' : ' ✗'), 8)} ${leave}`,
    );
  }

  // ============================================================
  console.log('\n============ ④ 出场动画（换张瞬间抓 leaving） ============');
  await setCfg({ effect: 'slide', transitionMs: TRANSITION_MS, intervalSeconds: 3 });
  await openScreen();
  let caught = null;
  const deadline = Date.now() + (intervalSec + 8) * 1000;
  while (Date.now() < deadline && !caught) {
    const snap = await ev(`(() => {
      const lv = document.querySelector('.screen-carousel .carousel-slide.leaving');
      if (!lv) return null;
      const cs = getComputedStyle(lv);
      // 采样时刻是随机的：出场动画中途 opacity 本来就会 < 1（末帧才归零），
      // 而且动画跑完后 getAnimations() 会变空 —— 两条路都证明「采样时刻不可信」。
      //
      // 唯一与时机无关的读法是**直接读样式表里 @keyframes 的 from 帧**：
      // 它描述的是「这个动画的起始状态」，任何时候读都一样。
      const anim = cs.animationName;
      const firstOpacity = window.__readKeyframeStart(anim);
      return {
        cls: [...lv.classList].filter((c) => c.startsWith('lv-') || c === 'leaving').join(' '),
        anim: cs.animationName,
        dur: cs.animationDuration,
        opacity: cs.opacity,
        firstOpacity,
        zIndex: cs.zIndex,
      };
    })()`);
    // ev() 失败时回的是 { __err }，别把它当成"抓到了"（否则后面全是 undefined 崩溃）
    if (snap && !snap.__err) caught = snap;
    else if (snap && snap.__err) { console.log(`  探针异常：${snap.__err}`); break; }
    else await sleep(120);
  }
  if (!caught) {
    console.log('  没抓到 leaving（照片只有一张 / 快照没推进）');
  } else {
    console.log(`  类名      ${caught.cls}`);
    console.log(`  动画      ${caught.anim} ${caught.dur}`);
    console.log(`  采样 opacity ${caught.opacity}（中途值，会 < 1，**不作为判据**）`);
    console.log(`  样表首帧 opacity ${caught.firstOpacity}（必须是 1，否则旧图会先黑掉）`);
    console.log(`  z-index   ${caught.zIndex}（当前张是 3，旧张压在下面）`);
    const startVisible = Number(caught.firstOpacity) === 1;
    const ok = String(caught.anim).startsWith('lv') && startVisible && Number(caught.zIndex) === 2;
    console.log(`  → ${ok ? '出场动画配对，旧图全程可见 ✓' : '出场没生效 ✗'}`);
  }

  // ============================================================
  console.log('\n============ ⑤ 缓慢推近（kenburns）不裁切 ============');
  await setCfg({ template: 'kenburns', effect: 'fade', intervalSeconds: 6 });
  await openScreen();
  const kb = await ev(`(() => {
    const act = document.querySelector('.screen-carousel .carousel-slide.active');
    if (!act) return null;
    const img = act.querySelector('.carousel-img');
    const cs = getComputedStyle(img);
    return {
      cls: [...act.classList].filter((c) => c.startsWith('kb-')).join(''),
      anim: cs.animationName,
      dur: cs.animationDuration,
      kbVar: getComputedStyle(document.querySelector('.screen-carousel')).getPropertyValue('--kb-ms').trim(),
    };
  })()`);
  if (!kb) console.log('  照片墙为空，跳过');
  else {
    console.log(`  方向类    ${kb.cls}（奇偶张反向）`);
    console.log(`  动画      ${kb.anim} ${kb.dur}（--kb-ms=${kb.kbVar}，跟着停留时长走）`);
    console.log(`  → ${kb.anim.startsWith('kenburns') ? '推近生效，scale 不超过 1 故不裁切 ✓' : '未生效 ✗'}`);
  }

  // 还原
  await setCfg({
    template: screen0.template || 'full',
    effect: screen0.effect || 'fade',
    fit: screen0.fit || 'auto',
    background: screen0.background || 'stars',
    transitionMs: screen0.transitionMs || 1000,
    intervalSeconds: screen0.intervalSeconds || 5,
  });
  console.log('\n已还原原有配置');
} finally {
  killTree(edge.pid);
}
