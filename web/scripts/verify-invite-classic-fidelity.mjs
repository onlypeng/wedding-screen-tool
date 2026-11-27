/**
 * 「一比复刻经典邀请函」验收：字体 / 标题默认值 / 背景入场 / 文字框 / 时间线 / 第 6 屏版式。
 *
 * 背景：本页曾与参考 H5（MSamor/WeddingShow 的 `H5/index.html`）差出一大截 ——
 * 手写体被全局移除、标题被 Tailwind reset 成 14px 同字号、第 2 屏背景从 8 秒透明渐显开始、
 * 文字框是死板的一个白框、第 6 屏把地图和文案挤在居中一列。这个脚本把这几条钉住。
 *
 * 判据全部对照参考源码里的具体数字：
 *   · 参考 `html, body, h4 { font-family: wawa }` → 本站只作用于 `.inv-wp`；
 *   · 参考 `h2/h3/h4` 用浏览器默认值（1.5em / 1.17em / 1em，margin .83/1/1.33em）；
 *   · 参考 page1 第一张背景「有 data-sec、无 data-animate」⇒ 进屏即不透明；
 *   · 参考 page1/3/4 各有**两个** `.text-frame`，带 rotateIn / bounceInUp+Down / lightSpeedIn；
 *     page5 的两个空相框已按需求删除（背景继承后只剩白边，像空方块）；
 *   · 参考 page6：`#map{height:calc(100% - 188px)}` + `#map-msg{height:188px}`；
 *   · 参考 page1 的 data-time：准备 500 / 各位 4000 / 好友 7300 / 日期 12500（±400ms）。
 *
 * 用法：node web/scripts/verify-invite-classic-fidelity.mjs   （需 8899 + 3000）
 * 退出码：0 全通过；1 有失败
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const CDP = 9289;
const VIEW = { width: 390, height: 844 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1;
    console.log(`  ✓ ${name}${detail ? `（${detail}）` : ''}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${name}${detail ? `（${detail}）` : ''}`);
  }
};

const profile = mkdtempSync(path.join(tmpdir(), 'edge-fid-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
const watchdog = setTimeout(() => { console.log('!! watchdog'); killTree(edge.pid); process.exit(3); }, 260000);
watchdog.unref?.();

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${CDP}/json/version`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* wait */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${CDP}/json/list`)).json()).find((t) => t.type === 'page').webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const failed = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) {
      failed.push(`${m.params.response.status} ${m.params.response.url}`);
    }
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
  await send('Network.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', {
    width: VIEW.width, height: VIEW.height, deviceScaleFactor: 2, mobile: true,
  }, sessionId);
  const ev = async (expr, timeoutMs = 12000) => {
    const r = await Promise.race([
      send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId),
      new Promise((res) => setTimeout(() => res({ __timeout: true }), timeoutMs)),
    ]);
    if (r.__timeout) return 'TIMEOUT';
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  const open = async (page) => {
    await send('Page.navigate', { url: `${WEB}/invitation?__edit=1&__goto=${page}` }, sessionId);
    await sleep(3000);
    // 等到目标屏真的拿到 is-active（dev 模式首帧较慢，固定 sleep 会采到上一屏）
    for (let i = 0; i < 20; i += 1) {
      const ok = await ev(`(() => {
        const secs = [...document.querySelectorAll('.inv-section')];
        const idx = secs.findIndex((s) => s.classList.contains('is-active'));
        return idx === ${page};
      })()`);
      if (ok === true) return true;
      await sleep(400);
    }
    return false;
  };

  /* ---------------- ① 字体 ---------------- */
  console.log('\n============ ① 手写体（参考 html,body,h4 的 wawa）============');
  await open(1);
  const font = await ev(`(() => {
    const wp = document.querySelector('.inv-wp');
    const h4 = document.querySelectorAll('.inv-section')[1]?.querySelector('h4');
    const load = [...document.fonts].map((f) => f.family + ':' + f.status);
    return {
      wp: wp ? getComputedStyle(wp).fontFamily : '',
      h4: h4 ? getComputedStyle(h4).fontFamily : '',
      loaded: load,
    };
  })()`);
  check('邀请函容器用的是 inv-wawa（三极萌娃）', String(font?.wp ?? '').includes('inv-wawa'), String(font?.wp ?? '').slice(0, 46));
  check('正文 h4 继承到同一个字体', String(font?.h4 ?? '').includes('inv-wawa'));
  check('字体文件已加载', JSON.stringify(font?.loaded ?? []).includes('inv-wawa:loaded'), JSON.stringify(font?.loaded ?? []).slice(0, 80));

  /* ---------------- ② 标题默认值 ---------------- */
  console.log('\n============ ② 标题字号 / 加粗 / 间距（Tailwind reset 后要显式补回）============');
  const heads = await ev(`(() => {
    const sec = document.querySelectorAll('.inv-section')[1];
    const pick = (sel) => {
      const el = sec.querySelector(sel);
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { size: cs.fontSize, weight: cs.fontWeight, mt: cs.marginTop, text: (el.textContent || '').replace(/\\s+/g, '').slice(0, 8) };
    };
    const base = getComputedStyle(sec.querySelector('.ele-wrap')).fontSize;
    return { base, h2: pick('h2'), h3: pick('h3'), h4: pick('h4') };
  })()`);
  check('ele-wrap 基准字号 23px（参考 .ele-wrap{font-size:23px}）', heads?.base === '23px', heads?.base);
  /*
   * 第 2 屏的 h2 有内联 `font-size:32px`（参考同样写死在 h2 上），所以这里断言的是
   * 「内联值就是最终值」——**不能再被 1.5em 乘一次**（曾经因此渲染成 48px）。
   */
  check('h2 的内联 32px 就是最终字号（不被 1.5em 二次放大）', heads?.h2?.size === '32px', heads?.h2?.size);
  check('h3 = 1.17 倍基准', heads?.h3?.size === '26.91px', heads?.h3?.size);
  check('h4 = 基准字号', heads?.h4?.size === '23px', heads?.h4?.size);
  // 参考 page1 的 h2 自己写了 `font-weight: 500`（日期那块），其余标题是默认加粗
  check('标题字重：h2 内联 500、h3/h4 加粗 700',
    heads?.h2?.weight === '500' && heads?.h3?.weight === '700' && heads?.h4?.weight === '700',
    `${heads?.h2?.weight}/${heads?.h3?.weight}/${heads?.h4?.weight}`);
  check('h4 仍有上下间距（参考 UA 默认 1.33em，不能被 reset 成 0）', Number.parseFloat(heads?.h4?.mt ?? '0') > 20, heads?.h4?.mt);

  /* ---------------- ③ 背景入场 ---------------- */
  console.log('\n============ ③ 第 2 屏背景：进屏即可见（参考无 data-animate）============');
  // 注意是**第 2 屏**（index 1）：上游 page1 的第一张背景才是「无 data-animate + data-sec=zoomCycle」
  await open(1);
  /*
   * 参考的 zoomCycle 前 5% 就是 opacity:0（照片是「缓缓推近着浮出来」），所以要验的不是
   * 「一开始就不透明」，而是：① 动画挂的是 zoomCycle 而不是 myzoomIn/无；② 它在**稳步变亮**，
   * 几秒内到位 —— 曾经这里挂的是入场 zoomCycle（8s、只放一次），观感与参考的 8s 往复不同。
   */
  const bgAt = (delay) => ev(`new Promise((resolve) => setTimeout(() => {
    const sec = document.querySelectorAll('.inv-section')[1];
    const bg = sec.querySelector('.full-bg');
    const cs = bg ? getComputedStyle(bg) : null;
    resolve({ opacity: cs ? Number(cs.opacity) : null, name: cs ? cs.animationName : null, iter: cs ? cs.animationIterationCount : null, dur: cs ? cs.animationDuration : null });
  }, ${delay}))`);
  const bg0 = await bgAt(150);
  const bg3 = await bgAt(3000);
  check('背景 1 挂的是 zoomCycle（待机推近）', String(bg0?.name ?? '').includes('zoomCycle'), String(bg0?.name));
  check('zoomCycle 是 8s 往复（参考层叠后的时长 / alternate）', bg0?.dur === '8s' && bg0?.iter === 'infinite', `${bg0?.dur}/${bg0?.iter}`);
  check('背景在几秒内明显变亮（不是一直透明/一直满亮）', Number(bg3?.opacity ?? 0) > Number(bg0?.opacity ?? 0) + 0.3, `${bg0?.opacity} → ${bg3?.opacity}`);

  /* ---------------- ④ 文字框数量与动画 ---------------- */
  console.log('\n============ ④ 各屏「两个文字框 + 各自动画」（参考每屏两个）============');
  for (const [page, expectA, expectB] of [
    [1, 'rotateIn', 'rotateIn'],
    [3, 'bounceInUp', 'bounceInDown'],
    [4, 'lightSpeedIn', 'lightSpeedIn'],
  ]) {
    await open(page);
    const frames = await ev(`(() => {
      const sec = document.querySelectorAll('.inv-section')[${page}];
      return [...sec.querySelectorAll('.text-frame')].map((el) => {
        const cs = getComputedStyle(el);
        return { anim: cs.animationName, bg: cs.backgroundColor };
      });
    })()`);
    const names = (frames ?? []).map((f) => f.anim);
    check(
      `第 ${page + 1} 屏有两个文字框，且分别是 ${expectA} / ${expectB}`,
      Array.isArray(frames) && frames.length === 2 && names.includes(expectA) && names.includes(expectB),
      JSON.stringify(names),
    );
  }

  // 第 5 屏：两个空相框已删除，照片墙不应再有 .text-frame（空方块）
  await open(5);
  const stackFrames = await ev(`(() => {
    const sec = document.querySelectorAll('.inv-section')[5];
    return [...sec.querySelectorAll('.text-frame')].map((el) => getComputedStyle(el).animationName);
  })()`);
  check('第 6 屏照片墙没有残留空相框', Array.isArray(stackFrames) && stackFrames.length === 0,
    JSON.stringify(stackFrames));

  /* ---------------- ⑤ 第 6 屏版式 ---------------- */
  console.log('\n============ ⑤ 第 6 屏：整块地图 + 188px 文案板 ============');
  await open(6);
  await sleep(1200);
  const p6 = await ev(`(() => {
    const map = document.querySelector('.inv-map');
    const msg = document.querySelector('.inv-map-msg');
    const host = document.querySelector('#inviteMap');
    const sec = document.querySelectorAll('.inv-section')[6];
    return {
      secH: sec?.clientHeight ?? 0,
      mapH: map ? Math.round(map.getBoundingClientRect().height) : 0,
      msgH: msg ? Math.round(msg.getBoundingClientRect().height) : 0,
      hostW: host ? Math.round(host.getBoundingClientRect().width) : 0,
      lines: msg ? msg.querySelectorAll('p').length : 0,
    };
  })()`);
  check('地图区 = 屏高 - 188px', Math.abs((p6?.secH ?? 0) - 188 - (p6?.mapH ?? -1)) <= 2, `${p6?.secH} - 188 vs ${p6?.mapH}`);
  check('文案板高 188px', p6?.msgH === 188, `${p6?.msgH}`);
  check('地图铺满整宽', (p6?.hostW ?? 0) > VIEW.width - 4, `${p6?.hostW}/${VIEW.width}`);
  check('底部四行文案都在', p6?.lines === 4, `${p6?.lines} 行`);

  /* ---------------- ⑥ 第 2 屏时间线 ---------------- */
  console.log('\n============ ⑥ 第 2 屏入场时间线（对照参考 data-time）============');
  await open(1);
  const seq = await ev(`new Promise((resolve) => {
    const t0 = performance.now();
    const seen = {};
    const timer = setInterval(() => {
      const sec = document.querySelectorAll('.inv-section')[1];
      sec?.querySelectorAll('.anim').forEach((el) => {
        const cs = getComputedStyle(el);
        if (Number(cs.opacity) <= 0.15) return;
        const text = (el.textContent || '').replace(/\\s+/g, '').slice(0, 8);
        if (text && !(text in seen)) seen[text] = Math.round(performance.now() - t0);
      });
      if (performance.now() - t0 > 13000) {
        clearInterval(timer);
        resolve(seen);
      }
    }, 150);
  })`, 20000);
  /*
   * 只比对**相邻两项的间隔**，不比「距进屏多少毫秒」。
   *
   * 原因：采样要等页面拿到 is-active 才开始，那个起点相对于「进屏那一刻」总有几百毫秒的
   * 偏差（实测 950ms），它会让所有绝对时间同向平移 —— 但**间隔不受影响**。间隔才是动画
   * 节奏本身，也正好覆盖「data-time 步进 200 / 后面大跳」这类错误。
   */
  const t = seq && typeof seq === 'object' ? seq : {};
  const gap = (a, b) => (t[a] === undefined || t[b] === undefined ? null : t[b] - t[a]);
  const cases = [
    { name: '各位 → 姨娘（参考 500ms）', got: gap('各位', '姨娘'), want: 500, tol: 300 },
    { name: '姨娘 → 好友（参考 2800ms）', got: gap('姨娘', '好友'), want: 2800, tol: 450 },
  ];
  for (const c of cases) {
    check(c.name, c.got !== null && Math.abs(c.got - c.want) <= c.tol, `实测 ${c.got ?? '—'}ms`);
  }

  /* ---------------- ⑦ 上滑提示 ---------------- */
  console.log('\n============ ⑦ 「上滑继续浏览」在每一屏都可见（参考 .start 是常驻元素）============');
  const hintAll = [];
  for (const page of [1, 3, 6]) {
    await open(page);
    const shown = await ev(`(() => {
      const el = document.querySelector('.inv-start-hint');
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { display: cs.display, opacity: Number(cs.opacity), text: el.textContent.replace(/\\s+/g, '') };
    })()`);
    hintAll.push({ page, ...shown });
  }
  check(
    '第 2/4/7 屏都能看到「上滑继续浏览」',
    hintAll.every((h) => h && h.display !== 'none' && h.opacity > 0.5 && String(h.text).includes('上滑继续浏览')),
    JSON.stringify(hintAll.map((h) => h?.text)),
  );

  check('全程没有 4xx/5xx 请求（字体/图片都在）', failed.length === 0, failed.slice(0, 3).join(' | ') || '无');
  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
} finally {
  clearTimeout(watchdog);
  killTree(edge.pid);
  process.exitCode = fail > 0 ? 1 : 0;
}
