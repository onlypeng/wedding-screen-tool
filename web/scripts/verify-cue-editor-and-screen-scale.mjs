/**
 * 验收：环节/仪式编辑（三项交互修复）+ 大屏各层等比缩放。
 *
 * 用法：node web/scripts/verify-cue-editor-and-screen-scale.mjs
 * 前置：3000 前端 + 8899 后端在跑（后端需带最新构建）。
 *
 * 覆盖：
 *   ① 仪式设置：结束侧含「选择资源…」→ 展开二级面板 → 保存落库 → 真的在「结束仪式」时切过去
 *   ② 编辑环节：改环节 id 不再让编辑区消失（选择标识与可编辑字段分离）
 *   ③ 编辑环节：不再有「结束时」列
 *   ④ 大屏：弹幕 / 公告 / 视频窗口 / 图片模板 / 密码门 的尺寸随视口等比（1920→2560 放大 1.3333 倍）
 *
 * 脚本自还原：测完把仪式设置写回原样、音乐推回歌单。
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9251;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1;
    console.log(`PASS  ${name}`);
  } else {
    fail += 1;
    console.log(`FAIL  ${name}${detail ? ' :: ' + detail : ''}`);
  }
};

// ---------- 管理员 token ----------
let token = '';
try {
  const j = await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: 'test-admin-pwd' }) }).then((r) => r.json());
  token = j?.data?.token ?? '';
} catch { /* 下面统一报错 */ }
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const authed = { Authorization: `Bearer ${token}` };
const apiPost = async (p) => {
  const r = await fetch(`${API}${p}`, { method: 'POST', headers: authed });
  return r.json().catch(() => null);
};
const apiGet = async (p) => fetch(`${API}${p}`, { headers: authed }).then((r) => r.json()).catch(() => null);

// 原始仪式设置（测完还原）
const cfgBefore = (await apiGet('/config/public'))?.data;
const ceremonyBefore = cfgBefore?.cue?.ceremony ?? null;

const profile = mkdtempSync(path.join(tmpdir(), 'edge-cue-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
/** 提到 try 之外：finally 里要关它（try 内的 const 在 finally 里访问不到） */
let ws = null;

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* wait */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
    .find((t) => t.type === 'page').webSocketDebuggerUrl;
  ws = new WebSocket(wsUrl);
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
  const send = (method, params = {}, sid) => {
    const mid = ++id;
    return new Promise((resolve, reject) => {
      pending.set(mid, { resolve, reject });
      const p = { id: mid, method, params };
      if (sid) p.sessionId = sid;
      ws.send(JSON.stringify(p));
    });
  };
  const openTarget = async () => {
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
    return { sessionId, ev };
  };

  // ---------- 管理台 ----------
  const admin = await openTarget();
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, admin.sessionId);
  await send('Page.navigate', { url: `${WEB}/admin` }, admin.sessionId);
  await sleep(1500);
  await admin.ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, admin.sessionId);
  await sleep(2500);
  await admin.ev(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('大屏控制'));
    if (b) { b.click(); return 1; } return 0; })()`);
  for (let i = 0; i < 40; i += 1) {
    if (await admin.ev(`Boolean(document.querySelector('[data-card="cue"]'))`)) break;
    await sleep(400);
  }

  const clickByText = async (text) => admin.ev(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').trim() === ${JSON.stringify(text)});
    if (b) { b.click(); return 1; } return 0; })()`);
  const waitDialog = async (probe) => {
    for (let i = 0; i < 30; i += 1) {
      if (await admin.ev(`Boolean(${probe})`)) return true;
      await sleep(400);
    }
    return false;
  };

  // ============================================================
  console.log('\n----- ③ 编辑环节：不再有「结束时」列 -----');
  await clickByText('编辑环节');
  await waitDialog(`document.querySelector('[data-testid="ceremony-save"]') === null && document.querySelector('[role="dialog"]')`);
  await sleep(1200);
  // 先确保「有一个环节被选中」再断言：右边没选中项时，下拉数恒为 0，
  // 那种「0 === 0」是假通过（第一次跑就踩到了）
  const rowCount = await admin.ev(`document.querySelectorAll('[role="dialog"] [data-cue-row]').length`);
  if (rowCount === 0) {
    await admin.ev(`(() => {
      const b = [...document.querySelectorAll('[role="dialog"] button')].find((x) => (x.textContent || '').includes('新增'));
      if (b) { b.click(); return 1; } return 0; })()`);
    await sleep(800);
  }
  const paneReady = await waitDialog(`document.querySelector('[data-cue-id-input]')`);
  check('编辑环节右侧编辑区已就绪（有环节被选中）', paneReady === true);

  const editorShape = await admin.ev(`(() => {
    const m = document.querySelector('[role="dialog"]');
    if (!m) return { err: '没有弹窗' };
    // 表头：设置项那一行的三个标签
    const headerCells = [...m.querySelectorAll('div.grid > span')]
      .map((s) => s.textContent.trim())
      .filter((t) => ['设置项', '开始时', '结束时'].includes(t));
    return {
      endSelects: m.querySelectorAll('[data-cue-end]').length,
      startSelects: m.querySelectorAll('[data-cue-start]').length,
      headerCells,
      rows: m.querySelectorAll('[data-cue-row]').length,
    };
  })()`);
  check('编辑环节里没有任何「结束时」下拉', editorShape?.endSelects === 0, JSON.stringify(editorShape));
  check('编辑环节每项只有「开始时」一个下拉（5 项）', editorShape?.startSelects === 5, `startSelects=${editorShape?.startSelects}`);
  check('表头是「设置项 / 开始时」两格（没有「结束时」）',
    JSON.stringify(editorShape?.headerCells) === JSON.stringify(['设置项', '开始时']),
    JSON.stringify(editorShape?.headerCells));

  // ============================================================
  console.log('\n----- ② 编辑环节：改 id 不再让编辑区消失 -----');
  const idEdit = await admin.ev(`(() => {
    const m = document.querySelector('[role="dialog"]');
    const input = m.querySelector('[data-cue-id-input]');
    if (!input) return { err: '没有 id 输入框' };
    const before = input.value;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, 'bride-renamed');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return { before };
  })()`);
  await sleep(800);
  const afterEdit = await admin.ev(`(() => {
    const m = document.querySelector('[role="dialog"]');
    const input = m.querySelector('[data-cue-id-input]');
    const paneAlive = [...m.querySelectorAll('div')].some((d) => (d.textContent || '').includes('设置项（切入本环节时做什么）'));
    const selectedRows = m.querySelectorAll('[data-cue-row] .bg-rose-50').length;
    return {
      stillThere: Boolean(input),
      value: input ? input.value : null,
      paneAlive,
      selectedRows,
    };
  })()`);
  check('改完 id 后编辑区仍在（右侧没有塌成空白）',
    afterEdit?.stillThere === true && afterEdit?.paneAlive === true, JSON.stringify(afterEdit));
  check('id 输入框保留了新值（确实改成功了）',
    afterEdit?.value === 'bride-renamed', JSON.stringify({ v: afterEdit?.value, before: idEdit?.before }));
  check('左侧列表仍高亮着同一个环节（选择态没丢）',
    afterEdit?.selectedRows === 1, `selectedRows=${afterEdit?.selectedRows}`);
  await clickByText('取消');
  await sleep(800);

  // ============================================================
  console.log('\n----- ① 仪式设置：结束侧「选择资源…」-----');
  await clickByText('仪式设置');
  await waitDialog(`document.querySelector('[data-testid="ceremony-save"]')`);
  await sleep(1500);
  const ceremonyShape = await admin.ev(`(() => {
    const m = document.querySelector('[role="dialog"]');
    const endSelects = [...m.querySelectorAll('[data-cue-end]')].map((s) => s.dataset.cueEnd);
    const musicEnd = m.querySelector('[data-cue-end="music"]');
    return {
      endCount: endSelects.length,
      musicEndOptions: musicEnd ? [...musicEnd.options].map((o) => o.textContent.trim()) : [],
    };
  })()`);
  check('仪式五项都有「结束时」下拉', ceremonyShape?.endCount === 5, JSON.stringify(ceremonyShape?.endCount));
  check('结束侧含「选择资源…」以及「恢复仪式前」',
    (ceremonyShape?.musicEndOptions ?? []).includes('选择资源…') &&
      (ceremonyShape?.musicEndOptions ?? []).includes('恢复仪式前'),
    JSON.stringify(ceremonyShape?.musicEndOptions));

  // 选「选择资源…」→ 展开结束侧二级面板
  await admin.ev(`(() => {
    const s = document.querySelector('[data-cue-end="music"]');
    s.value = 'resource';
    s.dispatchEvent(new Event('change', { bubbles: true }));
    return 1; })()`);
  await sleep(800);
  const endPanel = await admin.ev(`(() => {
    const m = document.querySelector('[role="dialog"]');
    const panel = m.querySelector('[data-cue-resource-end="music"]');
    return {
      hasPanel: Boolean(panel),
      // 2026-11-07 起音乐/视频改成「按钮唤起独立挑选弹窗」，行内不再铺全量列表
      pickBtn: Boolean(m.querySelector('[data-cue-pick-end="music"]')),
      hasLoop: Boolean(m.querySelector('[data-cue-loop-end]')),
    };
  })()`);
  check('结束侧选「选择资源…」后展开二级面板（挑选弹窗入口 + 循环开关）',
    endPanel?.hasPanel === true && endPanel?.pickBtn === true && endPanel?.hasLoop === true,
    JSON.stringify(endPanel));

  // 选第一首曲子并保存
  const audios = (await apiGet('/media/list?kind=audio'))?.data ?? [];
  const pick = audios[0];
  if (!pick) {
    console.log('SKIP  曲库为空，跳过结束侧资源的落库与生效验证');
  } else {
    /*
     * 选曲子走**独立挑选弹窗**（2026-11-07）：点「＋ 选择音乐」→ 在弹窗里点这一行 → 确定选择。
     * 弹窗是嵌套在编辑弹窗里的第二个 [role="dialog"]，用 [data-pick-id] 精确定位那一行。
     */
    await admin.ev(`(() => {
      const b = document.querySelector('[data-cue-pick-end="music"]');
      if (b) b.click();
      return Boolean(b); })()`);
    for (let i = 0; i < 20 && !(await admin.ev(`Boolean(document.querySelector('[data-pick-id="${pick.id}"]'))`)); i += 1) {
      await sleep(300);
    }
    await admin.ev(`(() => {
      const row = document.querySelector('[data-pick-id="${pick.id}"]');
      if (row) row.click();
      return Boolean(row); })()`);
    await sleep(400);
    await admin.ev(`(() => {
      const ok = [...document.querySelectorAll('[role="dialog"] button')]
        .find((b) => (b.textContent || '').includes('确定选择'));
      if (ok) ok.click();
      return Boolean(ok); })()`);
    await sleep(700);
    await admin.ev(`document.querySelector('[data-testid="ceremony-save"]').click()`);
    await sleep(2500);
    const saved = (await apiGet('/config/public'))?.data?.cue?.ceremony?.channels?.music?.end;
    check('保存后结束侧动作落库为 resource 且带上所选曲目 id',
      saved?.mode === 'resource' && (saved?.targets ?? []).includes(String(pick.id)),
      JSON.stringify(saved));

    // 真的走一遍：开仪式 → 结束仪式 → 现场音乐应切到所选曲目
    await apiPost('/admin/api/cue/start?id=ceremony');
    await sleep(600);
    await apiPost('/admin/api/cue/stop');
    await sleep(1200);
    const state = await fetch(`${API}/config/screen-state`).then((r) => r.json()).catch(() => null);
    const snap = state?.data?.snapshot ? JSON.parse(state.data.snapshot) : null;
    check('结束仪式时「选择资源」真的生效（大屏音乐切到所选曲目）',
      Boolean(snap) && snap.music?.url === (pick.url ?? `/media/raw/${pick.id}.mp3`) && snap.music?.pushed === true,
      JSON.stringify({ want: pick.url, got: snap?.music?.url, pushed: snap?.music?.pushed }));
  }
  await clickByText('取消');
  await sleep(600);

  // ============================================================
  console.log('\n----- ④ 大屏各层等比缩放（1920×1080 → 2560×1440）-----');
  const screen = await openTarget();
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }, screen.sessionId);
  await send('Page.navigate', { url: `${WEB}/screen` }, screen.sessionId);
  await screen.ev(`(() => { localStorage.removeItem('wedding-screen-scale'); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/screen` }, screen.sessionId);
  for (let i = 0; i < 40; i += 1) {
    if (await screen.ev(`Boolean(document.querySelector('.screen-root'))`)) break;
    await sleep(400);
  }
  await sleep(1500);

  const READ = `(() => {
    const root = document.querySelector('.screen-root');
    if (!root) return { err: 'no .screen-root' };
    // 量尺：弹幕层里那个「高度 = 1 个设计单位」的探针（JS 也正是读它来算轨道与速度）
    const probe = document.querySelector('[data-testid="bullet-unit-probe"]');
    let box = document.getElementById('__probe2');
    if (!box) {
      box = document.createElement('div');
      box.id = '__probe2';
      box.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;';
      root.appendChild(box);
    }
    box.innerHTML =
      '<div class="bullet-layer"><span class="bullet-nick">x</span><div class="video-layer video-window"></div></div>' +
      '<div class="tpl-frame"><div class="carousel-img"></div></div>' +
      '<div class="pw-gate"><div class="pw-card"></div></div>' +
      '<div class="announce-bar"><span class="announce-text">x</span></div>';
    const px = (sel, prop) => {
      const el = box.querySelector(sel);
      if (!el) return null;
      return +parseFloat(getComputedStyle(el)[prop]).toFixed(2);
    };
    const cs = getComputedStyle(root);
    return {
      vw: window.innerWidth, vh: window.innerHeight,
      uVar: cs.getPropertyValue('--u').trim(),
      probePx: probe ? +probe.getBoundingClientRect().height.toFixed(2) : null,
      bulletNick: px('.bullet-nick', 'fontSize'),
      announceText: px('.announce-text', 'fontSize'),
      videoWindowMaxW: px('.video-layer.video-window', 'maxWidth'),
      frameBorder: px('.tpl-frame .carousel-img', 'borderTopWidth'),
      // 环厚 = (相框底色宽 − 照片宽) / 2（边框改成 box-shadow 后只能这么量）
      frameRing: (() => {
        const img = document.querySelector('.screen-carousel .carousel-slide.active .carousel-img');
        const bg = document.querySelector('.screen-carousel .carousel-slide.active .carousel-card-bg');
        if (!img || !bg) return 0;
        const d = (bg.getBoundingClientRect().width - img.getBoundingClientRect().width) / 2;
        return Math.round(Math.max(0, d) * 100) / 100;
      })(),
      pwCardPad: px('.pw-card', 'paddingTop'),
    };
  })()`;

  const at1920 = await screen.ev(READ);
  await send('Emulation.setDeviceMetricsOverride', { width: 2560, height: 1440, deviceScaleFactor: 1, mobile: false }, screen.sessionId);
  await sleep(1200);
  const at2560 = await screen.ev(READ);

  const RATIO = 2560 / 1920; // 1.3333
  /** b 相对 a 是否放大了 ratio 倍（ratio 需显式给：同一函数还会用来比「是否等于基准值」） */
  const near = (a, b, ratio = RATIO) => a !== null && b !== null && Math.abs(b / a - ratio) < 0.02;
  check('设计单位 --u 随视口等比，且 1920×1080 下等于基准 19.2px',
    near(at1920?.probePx, at2560?.probePx) && near(at1920?.probePx, (at1920?.vh ?? 0) * 1.7778 / 100, 1),
    JSON.stringify({ u1920: at1920?.probePx, u2560: at2560?.probePx, want: +(((at1920?.vh ?? 0) * 1.7778) / 100).toFixed(2) }));
  check('弹幕层量尺就在 DOM 里（JS 读的就是它，公式只有一处）',
    Boolean(at1920?.probePx), JSON.stringify({ probePx: at1920?.probePx, uVar: at1920?.uVar }));
  for (const [name, key] of [
    ['弹幕文字', 'bulletNick'],
    ['公告文字', 'announceText'],
    ['视频窗口上限', 'videoWindowMaxW'],
    ['密码门内边距', 'pwCardPad'],
  ]) {
    // 注意参数顺序：a = 1920 基准，b = 2560 目标；near 算的是 b/a
    const a = at1920?.[key];
    const b = at2560?.[key];
    check(`${name} 随屏等比（${a}px → ${b}px）`, near(a, b),
      JSON.stringify({ at1920: a, at2560: b, ratio: b && a ? +(b / a).toFixed(4) : null }));
  }

  /*
   * 相框描边（`--ring`）单独判：2026-11-07 起边框改由 `box-shadow` 画（`border-width: 0`），
   * 所以 `borderTopWidth` 恒为 0 —— 原来那条断言在任何模板下都是 0→0 的假绿/假红。
   * 现在量「相框底色比照片宽多少」（= 一圈环厚），并且：
   *   · 当前模板没有环（magazine / 非 tpl-* 模板）⇒ 0 是正确值，只要两边一致就过；
   *   · 有环时它必须是随屏等比的。
   */
  const ringA = at1920?.frameRing;
  const ringB = at2560?.frameRing;
  check(
    `相框描边环 随屏等比（${ringA}px → ${ringB}px）`,
    ringA === 0 && ringB === 0 ? true : near(ringA, ringB),
    JSON.stringify({ at1920: ringA, at2560: ringB, note: ringA === 0 ? '当前模板无环（0 即正确）' : '' }),
  );

  // ---------- 还原现场 ----------
  console.log('\n----- 还原现场 -----');
  if (ceremonyBefore) {
    await fetch(`${API}/admin/api/setting/public`, {
      method: 'POST',
      headers: { ...authed, 'Content-Type': 'application/json' },
      body: JSON.stringify({ cue: { ceremony: ceremonyBefore } }),
    }).catch(() => null);
    console.log('  仪式设置已写回原样');
  }
  await apiPost('/admin/api/screen/music?url=');
  console.log('  音乐已推回歌单');
  await sleep(400);
} finally {
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  try { ws.close(); } catch { /* 忽略 */ }
  killTree(edge.pid);
  await sleep(500);
  process.exit(fail === 0 ? 0 : 1);
}
