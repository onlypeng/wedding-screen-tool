/**
 * 验证「图片样式」弹窗的版式与联动（用户给的版式是硬要求，逐条量）。
 *
 * 判据：
 *   ① **2 列 × 4 行共 8 格**，标签顺序为：
 *      显示方式·相框 / 切换动画·动画时长 / 切换节奏（秒）·遮罩 / 遮罩颜色·遮罩透明度；
 *   ② **控件尺寸一致**：8 个控件的渲染高度全部相同（h-9 = 36px，±1px）、宽度撑满各自列；
 *   ③ **没有备注信息**：弹窗正文里不得再有那类小字提示（`text-[11px]` 的说明行）；
 *   ④ **联动**：相框=全屏 → 遮罩自动显示「关闭」且三个遮罩控件置灰；
 *              显示方式=智能聚焦（铺满）→ 同上；
 *              切回非全屏 / 完整显示 → 解锁并**恢复原先选的遮罩**（不是被悄悄改掉）。
 *
 * 只读不写：全程不点「✓ 生效」，最后点「取消」关闭。
 *
 * 用法：node web/scripts/verify-image-cfg-modal.mjs   （需 8899 后端 + 3000 前端）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9263;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (s, n) => String(s).padEnd(n, ' ');
const report = [];

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token');
  process.exit(2);
}

const EXPECT_LABELS = [
  '显示方式', '相框', '切换动画', '动画时长', '切换节奏（秒）', '遮罩', '遮罩颜色', '遮罩透明度',
];

const profile = mkdtempSync(path.join(tmpdir(), 'edge-cfg-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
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
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);

  /** 页面里用到的公共小工具：找弹窗、找格子、按原生 setter 触发 React 的 onChange */
  const HELPERS = `
    window.__findDialog = () => [...document.querySelectorAll('.fixed.inset-0')]
      .find((el) => el.textContent && el.textContent.includes('图片样式'));
    window.__cells = () => {
      const d = window.__findDialog();
      if (!d) return null;
      const grid = [...d.querySelectorAll('div')].find((el) => /grid-cols-2/.test(el.className));
      if (!grid) return null;
      return [...grid.children].map((cell) => {
        const span = cell.querySelector('span');
        const ctl = cell.querySelector('select, input');
        const r = ctl ? ctl.getBoundingClientRect() : null;
        return {
          label: span ? span.textContent.trim() : '',
          tag: ctl ? ctl.tagName.toLowerCase() : '',
          type: ctl ? (ctl.getAttribute('type') || '') : '',
          disabled: ctl ? ctl.disabled : null,
          value: ctl ? ctl.value : null,
          w: r ? Math.round(r.width) : 0,
          h: r ? Math.round(r.height) : 0,
          helper: [...cell.querySelectorAll('span')].filter((s) => /text-\\[11px\\]/.test(s.className)).length,
        };
      });
    };
    window.__setCtl = (field, val) => {
      const d = window.__findDialog();
      const ctl = d.querySelector('[data-field="' + field + '"]');
      if (!ctl) return false;
      const proto = ctl.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(ctl, val);
      ctl.dispatchEvent(new Event('input', { bubbles: true }));
      ctl.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    };
  `;

  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  for (let i = 0; i < 60; i += 1) {
    await sleep(500);
    const ok = await ev(`(() => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('大屏控制'));
      if (b) { b.click(); return 1; }
      return 0;
    })()`);
    if (ok && (await ev(`Boolean(document.querySelector('[data-card="image"]'))`))) break;
  }
  // 打开「样式」弹窗
  for (let i = 0; i < 40; i += 1) {
    const ok = await ev(`(() => {
      const card = document.querySelector('[data-card="image"]');
      if (!card) return 0;
      const b = [...card.querySelectorAll('button')].find((x) => (x.textContent || '').trim() === '样式');
      if (b) { b.click(); return 1; }
      return 0;
    })()`);
    if (ok) break;
    await sleep(500);
  }
  await sleep(700);
  await ev(HELPERS);

  // ============================================================
  console.log('============ ① 版式：2 列 × 4 行 / 标签顺序 ============');
  const cells = await ev(`window.__cells()`);
  if (!cells || !Array.isArray(cells)) {
    console.log(`  打不开弹窗或找不到栅格：${JSON.stringify(cells)}`);
    process.exitCode = 1;
  } else {
    cells.forEach((c, i) => {
      console.log(`  ${pad(`第 ${i + 1} 格`, 8)}${pad(c.label, 16)}${pad(`${c.tag}${c.type ? '[' + c.type + ']' : ''}`, 16)}${c.w}x${c.h}`);
    });
    const labelsOk = cells.length === 8 && cells.every((c, i) => c.label === EXPECT_LABELS[i]);
    console.log(`  → 8 格 / 顺序正确：${labelsOk ? '✓' : '✗'}（期望 ${EXPECT_LABELS.join(' · ')}）`);
    report.push(['版式：8 格且顺序正确', labelsOk]);

    console.log('\n============ ② 控件尺寸一致 ============');
    const hs = [...new Set(cells.map((c) => c.h))];
    const ws0 = cells[0].w;
    const allW = cells.every((c) => Math.abs(c.w - ws0) <= 1);
    const sizeOk = hs.length === 1 && hs[0] === 36 && allW;
    console.log(`  高度：${cells.map((c) => c.h).join(' / ')} → ${hs.length === 1 ? `全部 ${hs[0]}px ✓` : `不一致 ✗`}`);
    console.log(`  宽度：${cells.map((c) => c.w).join(' / ')} → ${allW ? '全部一致 ✓' : '不一致 ✗'}`);
    report.push(['控件尺寸一致（等高满宽）', sizeOk]);

    console.log('\n============ ③ 没有备注信息 ============');
    const helpers = cells.reduce((a, c) => a + c.helper, 0);
    console.log(`  弹窗内的提示小字数量：${helpers}`);
    console.log(`  → ${helpers === 0 ? '已全部去除 ✓' : '仍有备注 ✗'}`);
    report.push(['去除备注信息', helpers === 0]);
  }

  // ============================================================
  console.log('\n============ ④ 联动：全屏 / 铺满 自动关闭遮罩 ============');
  const probe = `(() => {
    const d = window.__findDialog();
    const g = (f) => { const el = d.querySelector('[data-field="' + f + '"]'); return el ? { v: el.value, dis: el.disabled } : null; };
    return { mask: g('mask'), color: g('maskColor'), op: g('maskOpacity') };
  })()`;
  const base = await ev(probe);
  console.log(`  初始（相框=${(await ev(`window.__findDialog().querySelector('[data-field="template"]').value`))}）` +
    ` 遮罩=${base.mask.v} 颜色禁用=${base.color.dis} 透明度禁用=${base.op.dis}`);
  const startMask = base.mask.v;

  await ev(`window.__setCtl('template', 'full')`);
  await sleep(250);
  const full = await ev(probe);
  const lockOnFull = full.mask.v === 'off' && full.mask.dis && full.color.dis && full.op.dis;
  console.log(`  相框=全屏      遮罩=${pad(full.mask.v, 6)} 禁用=${full.mask.dis} 颜色禁用=${full.color.dis} 透明度禁用=${full.op.dis} ${lockOnFull ? '✓' : '✗'}`);
  report.push(['联动：全屏自动关闭遮罩', lockOnFull]);

  await ev(`window.__setCtl('template', 'gold')`);
  await sleep(250);
  const back = await ev(probe);
  const unlockOk = back.mask.v === startMask && !back.mask.dis;
  console.log(`  切回金色画框   遮罩=${pad(back.mask.v, 6)} 禁用=${back.mask.dis}（应恢复为「${startMask}」且解锁）${unlockOk ? '✓' : '✗'}`);
  report.push(['联动：解锁后恢复原选择', unlockOk]);

  await ev(`window.__setCtl('fit', 'face')`);
  await sleep(250);
  const face = await ev(probe);
  const lockOnFace = face.mask.v === 'off' && face.mask.dis && face.color.dis && face.op.dis;
  console.log(`  显示方式=铺满  遮罩=${pad(face.mask.v, 6)} 禁用=${face.mask.dis} 颜色禁用=${face.color.dis} 透明度禁用=${face.op.dis} ${lockOnFace ? '✓' : '✗'}`);
  report.push(['联动：铺满自动关闭遮罩', lockOnFace]);

  // 颜色 / 透明度只在自己的遮罩效果下可调
  await ev(`window.__setCtl('fit', 'contain')`);
  await ev(`window.__setCtl('mask', 'blur')`);
  await sleep(200);
  const onBlur = await ev(probe);
  await ev(`window.__setCtl('mask', 'solid')`);
  await sleep(200);
  const onSolid = await ev(probe);
  const colorGateOk = onBlur.color.dis === true && onSolid.color.dis === false;
  console.log(`  遮罩=照片模糊 → 颜色取色器禁用=${onBlur.color.dis}（应禁用）`);
  console.log(`  遮罩=纯色     → 颜色取色器禁用=${onSolid.color.dis}（应可用） ${colorGateOk ? '✓' : '✗'}`);
  report.push(['颜色取色器只对「纯色」开放', colorGateOk]);

  // 不落库：直接点取消
  await ev(`(() => {
    const d = window.__findDialog();
    const b = [...d.querySelectorAll('button')].find((x) => (x.textContent || '').trim() === '取消');
    if (b) b.click();
    return Boolean(b);
  })()`);
  const closed = await ev(`Boolean(window.__findDialog())`);
  console.log(`\n  已点「取消」关闭弹窗（未下发任何配置）：${closed ? '仍开着 ✗' : '已关闭 ✓'}`);
  report.push(['取消不落库且能关闭', !closed]);

  // ------------------------------------------------------------
  console.log('\n============================================================');
  const failed = report.filter(([, ok]) => !ok);
  console.log(`汇总：${report.length - failed.length} / ${report.length} 项通过` +
    (failed.length ? ` · 未通过：${failed.map(([n]) => n).join('、')}` : ''));
} finally {
  killTree(edge.pid);
}
