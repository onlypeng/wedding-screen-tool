/**
 * 邀请函「显示范围按模板各存一份」的端到端验收（需 8899 后端 + 3000 前端）。
 *
 * 背景：同一个槽位号在不同模板里的相框形状并不一样（classic 竖幅、garden 横条很常见），
 * 以前所有模板共用一张扁平的 `{槽位: 焦点}` 表 —— 在 A 模板调好的显示范围，
 * 切到 B 模板会被同一组数字整套套上去，位置必歪。
 *
 * 这里验的是改造后的三条：
 *   ① 存储：后端 photoFocal 是 `{模板: {槽位: {x,y,s}}}`，两个模板同一槽位可以是两个值；
 *   ② 读取：宾客页 / 管理台预览都只认**自己那个模板**的桶；
 *   ③ 切换：管理台切模板时「预览焦点覆盖层」要整层清空，否则上一个模板的值会跟着槽位号串过来。
 *
 * ① ② 走真实 HTTP + 浏览器渲染；③ 除了看预览实际读数，还钉住源码里那一处 effect
 * （同时检查 `patchFocal` 必须写 `[layoutKey]` 桶 —— 改回扁平表会立刻红）。
 *
 * 用法：node web/scripts/verify-invite-focal-per-template.mjs
 *
 * ⚠️ 与其它验收脚本一样**不能并行跑**（共用一个 Edge 调试端口会互抢）。
 */
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** web/ 根：文件读取以它为准，不依赖 cwd（从仓库根跑会全文崩掉） */
const WEB_DIR = path.resolve(HERE, '..');
const read = (rel) => readFileSync(path.join(WEB_DIR, rel), 'utf8');

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9297;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
/** 看门狗：卡住就杀浏览器 + exit 3，绝不留孤儿 Edge */
const WATCHDOG_MS = 420_000;
const VW = 1600;
const VH = 900;

/** 两个都参与的静态模板：槽位少、加载快，且第 1 槽一定存在 */
const TPL_A = 'film';
const TPL_B = 'night';
const SLOT = 1;
/** 给两个模板配的焦点：差别要足够大，肉眼/"≈0.6"的容差都分得开 */
const FOCAL_A = { x: 22, y: 30, s: 1 };
const FOCAL_B = { x: 78, y: 66, s: 1 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '\u2713' : '\u2717'} ${name}${extra ? ' \u00b7 ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

// ============================================================ 静态：写入侧必须是「按桶写」
console.log('\n============ 静态：管理台写入侧 ============');
const editorSrc = read('src/components/admin/InviteEditor.tsx');
const photoSrc = read('public/invite/public/js/invite-photo.js');

check('草稿类型是「模板 → 槽位 → 焦点」两层',
  /photoFocal:\s*Record<string,\s*Record<string,\s*InviteFocal>>/.test(editorSrc));
check('patchFocal 写的是当前模板那一桶（不是扁平表）',
  /\[layoutKey\]: bucket/.test(editorSrc));
check('取焦点从当前模板那一桶读',
  /draft\.photoFocal\?\.\[layoutKey\]/.test(editorSrc));
check('切模板时覆盖层换成新模板那一桶（不是继续用旧的，也不是单纯清空）',
  /previewFocalRef\.current = \{ \.\.\.\(draftRef\.current\.photoFocal\?\.\[layoutKey\]/.test(editorSrc)
  && /\}, \[layoutKey, replayFocal\]\)/.test(editorSrc));
check('预览里直接拖照片上报也写当前模板那一桶',
  /all\[draggingLayout\]\s*=/.test(editorSrc));
check('宾客端 focalOf 按 invite.layout 取桶',
  /all\[layout\]\s*\|\|\s*\{\}/.test(photoSrc) && /cfg\.layout/.test(photoSrc));

// ============================================================ 准备：登录 + 备份
const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const auth = { Authorization: `Bearer ${token}` };
const setSetting = (patch) => fetch(`${API}/admin/api/setting/public`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...auth },
  body: JSON.stringify(patch),
});
const publicInvite = async () => {
  const r = await (await fetch(`${API}/config/public`)).json().catch(() => null);
  return r?.data?.invite ?? null;
};

const originInvite = await publicInvite();
const originFocal = { ...(originInvite?.photoFocal ?? {}) };
const originLayout = originInvite?.layout || 'classic';
console.log(`\n  原 layout = ${originLayout}，原 photoFocal = ${JSON.stringify(originFocal)}（跑完还原）`);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-focal-tpl-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
const watchdog = setTimeout(() => {
  console.error('WATCHDOG  超时，强制结束');
  killTree(edge.pid);
  process.exit(3);
}, WATCHDOG_MS);
watchdog.unref?.();

let restorePromise = Promise.resolve();

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* wait */ }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json())
    .find((t) => t.type === 'page').webSocketDebuggerUrl;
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

  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', rej);
  });
  const send = (method, params = {}, sid) => {
    const mid = ++id;
    return new Promise((resolve, reject) => {
      pending.set(mid, { resolve, reject });
      const p = { id: mid, method, params };
      if (sid) p.sessionId = sid;
      ws.send(JSON.stringify(p));
    });
  };

  /** 新开一个标签页并返回它的 sessionId（宾客页用） */
  const openPage = async (url, mobile) => {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    if (mobile) {
      await send('Emulation.setDeviceMetricsOverride',
        { width: 420, height: 900, deviceScaleFactor: 1, mobile: true }, sessionId);
    }
    if (url) await send('Page.navigate', { url }, sessionId);
    return { targetId, sid: sessionId };
  };

  /**
   * 读某个页面里第 `SLOT` 槽位的真实显示状态。
   *
   * 读的是宾客端那一套 CSS（object-position / object-fit / transform scale），
   * 而不是任何中间数据结构 —— 只有它真的不同，才说明「各渲染各的」。
   */
  const renderProbe = (slot) => `(() => {
    const el = document.querySelector('[data-slot="${slot}"]');
    if (!el) return null;
    const img = el.tagName === 'IMG' ? el : el.querySelector('img');
    if (!img) return null;
    const c = getComputedStyle(img);
    let s = 1;
    const mm = (c.transform || '').match(/matrix\\(([^)]+)\\)/);
    if (mm) s = parseFloat(mm[1].split(',')[0]) || 1;
    return { pos: c.objectPosition, fit: c.objectFit, s: s, attr: el.getAttribute('data-focal') };
  })()`;

  // =============================================== ① 两个模板各写一份，后端各存各的
  console.log('\n============ ① 存储：两个模板同一槽位可以是两个值 ============');
  await setSetting({
    invite: {
      layout: TPL_A,
      photoFocal: { [TPL_A]: { [SLOT]: FOCAL_A }, [TPL_B]: { [SLOT]: FOCAL_B } },
    },
  });
  await sleep(400);
  let stored = (await publicInvite())?.photoFocal ?? {};
  let a = stored?.[TPL_A]?.[String(SLOT)];
  let b = stored?.[TPL_B]?.[String(SLOT)];
  check(`${TPL_A} 桶里有第 ${SLOT} 槽`, !!a, `= ${JSON.stringify(a)}`);
  check(`${TPL_B} 桶里有第 ${SLOT} 槽`, !!b, `= ${JSON.stringify(b)}`);
  check('两个模板的值各自独立（没被互相覆盖）',
    !!a && !!b && Math.abs(Number(a.x) - FOCAL_A.x) < 0.6 && Math.abs(Number(b.x) - FOCAL_B.x) < 0.6,
    `${TPL_A}.x=${a?.x} / ${TPL_B}.x=${b?.x}`);

  // =============================================== ② 宾客页：各按自己模板渲染
  console.log('\n============ ② 宾客页：各自按本模板那一版渲染 ============');
  const expectPos = (f) => `${f.x}% ${f.y}%`;
  const readGuest = async (tpl) => {
    const { targetId, sid } = await openPage(`${WEB}/invite/${tpl}/?__noframe=1`, true);
    let got = null;
    for (let i = 0; i < 40; i += 1) {
      const r = await send('Runtime.evaluate',
        { expression: renderProbe(SLOT), returnByValue: true }, sid);
      if (!r.exceptionDetails && r.result.value && r.result.value.pos) { got = r.result.value; break; }
      await sleep(500);
    }
    await send('Target.closeTarget', { targetId }).catch(() => undefined);
    return got;
  };
  /*
    静态模板页会按 `invite.layout` 路由：宾客打开 /invite/night/ 而当前选的是 film 时，
    会被 installRoute 送回 /invite/film/ —— 这不是 bug，宾客看到的本来就该是选中那套。
    所以两个模板得**各自切成当前所选**再看，这也正是真实访问路径。
  */
  const showAs = async (tpl) => {
    await setSetting({ invite: { layout: tpl } });
    await sleep(400);
    return readGuest(tpl);
  };
  const guestA = await showAs(TPL_A);
  const guestB = await showAs(TPL_B);
  check(`/${TPL_A}/ 渲染出来了`, !!guestA, `pos=${guestA?.pos}`);
  check(`/${TPL_B}/ 渲染出来了`, !!guestB, `pos=${guestB?.pos}`);
  check(`${TPL_A} 宾客看到的是 ${TPL_A} 那份（不是 ${TPL_B} 的）`,
    !!guestA && guestA.pos === expectPos(FOCAL_A), `宾客=${guestA?.pos} 期望=${expectPos(FOCAL_A)}`);
  check(`${TPL_B} 宾客看到的是 ${TPL_B} 那份（不是 ${TPL_A} 的）`,
    !!guestB && guestB.pos === expectPos(FOCAL_B), `宾客=${guestB?.pos} 期望=${expectPos(FOCAL_B)}`);

  // =============================================== ③ 管理台切模板：预览不许串味
  console.log('\n============ ③ 管理台切模板：预览焦点覆盖层要整层清空 ============');
  // ② 最后把 layout 停在了 TPL_B，这里先转回 A：管理台首屏要落在 A 上才好往下比
  await setSetting({ invite: { layout: TPL_A } });
  await sleep(400);
  const { targetId: adminId, sid } = await openPage(`${WEB}/admin`, false);
  await send('Runtime.enable', {}, sid);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', {
      expression: expr, awaitPromise: true, returnByValue: true, userGesture: true,
    }, sid);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  const waitFor = async (expr, timeoutMs = 60_000, label = '') => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if ((await ev(expr)) === true) return true;
      await sleep(400);
    }
    console.log(`  \u26a0 等待超时（${label}）`);
    return false;
  };

  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sid);
  if (!(await waitFor(`Boolean(document.querySelector('aside button[data-tab="invite"]'))`,
    60_000, '侧边导航'))) {
    throw new Error('管理台没起来');
  }
  await ev(`(() => { const b = document.querySelector('aside button[data-tab="invite"]'); if (b) b.click(); return 1; })()`);
  if (!(await waitFor(`Boolean(document.querySelector('[data-testid="invite-preview-frame"]'))`,
    90_000, '邀请函页'))) {
    throw new Error('邀请函页没起来');
  }

  /**
   * 切换模板：TemplatePicker 是**下拉列表**，改 `select.value` 再派发 change。
   *
   * ⚠️ React 受控组件监听的是原生 change 事件，只改 `.value` 不派发不会触发 onChange，
   * 页面一动不动而脚本毫无察觉（这是切交互形式后最容易踩的坑）。
   */
  const switchLayout = async (tpl) => {
    await ev(`(() => {
      const sel = document.querySelector('[data-testid="tpl-select"]');
      if (!sel) return 0;
      if (sel.value === '${tpl}') return 1;
      sel.value = '${tpl}';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return 2;
    })()`);
  };

  /** 等预览 iframe 真的切到目标模板（src 里认 layout 段） */
  const waitLayoutPreview = async (tpl, ms = 60_000) =>
    waitFor(
      `(() => { const f = document.querySelector('[data-testid="invite-preview-frame"] iframe');
        return Boolean(f) && /invite\\/${tpl}\\//.test(f.getAttribute('src') || ''); })()`,
      ms, `预览切到 ${tpl}`,
    );

  /** 预览 iframe 里那个槽位的焦点读数（走 <img> 的同源直查） */
  const previewProbe = (slot) => `(() => {
    const f = document.querySelector('[data-testid="invite-preview-frame"] iframe');
    const d = f && f.contentDocument;
    if (!d) return null;
    const el = d.querySelector('[data-slot="${slot}"]');
    if (!el) return null;
    const img = el.tagName === 'IMG' ? el : el.querySelector('img');
    if (!img) return null;
    const c = getComputedStyle(img);
    return { pos: c.objectPosition, attr: el.getAttribute('data-focal') };
  })()`;
  /**
   * 读稳定值，而不是「读到有值就返回」。
   *
   * 切模板后预览是分两步到位的：iframe 先按自己那份 __SITE__（**已保存**的配置，
   * layout 还是上一个模板）渲染一遍，随后管理台才把新模板那一桶推过去覆盖。
   * 只取第一次读数会稳定地读到那个中间态 —— 检查器会长期假红。
   *
   * 这里等「连续 3 次读数一致」再返回。判据不含期望值（不会自我实现）：
   * 覆盖没推过来时，稳定下来的就是旧模板那一版，断言照样会红。
   */
  const readPreview = async (slot, wantMs = 40_000) => {
    const deadline = Date.now() + wantMs;
    let last = null;
    let stable = 0;
    while (Date.now() < deadline) {
      const v = await ev(previewProbe(slot));
      const key = v && v.pos ? `${v.pos}|${v.attr}` : null;
      if (key && key === last) {
        stable += 1;
        if (stable >= 2) return v;
      } else {
        last = key;
        stable = 0;
      }
      await sleep(700);
    }
    return null;
  };

  // 回到 film（① 里已经把 layout 设成 TPL_A，页面初次加载就是它）
  await waitLayoutPreview(TPL_A, 40_000);
  const pvA = await readPreview(SLOT);
  check(`切到 ${TPL_A} 后预览读得到第 ${SLOT} 槽`, !!pvA, `pos=${pvA?.pos}`);
  check(`预览显示的是 ${TPL_A} 那份焦点`,
    !!pvA && pvA.pos === expectPos(FOCAL_A), `预览=${pvA?.pos} 期望=${expectPos(FOCAL_A)}`);

  const hasPick = await ev(
    `(() => {
      const sel = document.querySelector('[data-testid="tpl-select"]');
      return Boolean(sel) && [...sel.options].some((o) => o.value === '${TPL_B}');
    })()`);
  check(`下拉里能选到 ${TPL_B}（option.value = layout）`, hasPick === true,
    `下拉存在=${hasPick}`);

  if (hasPick === true) {
    await switchLayout(TPL_B);
    await waitLayoutPreview(TPL_B, 60_000);
    const pvB = await readPreview(SLOT);
    check(`切到 ${TPL_B} 后预览读得到第 ${SLOT} 槽`, !!pvB, `pos=${pvB?.pos}`);
    // 关键：同一槽位号，换了个模板就该是另一套数字 —— 串味的话这里会等于 A 那份
    check(`③ 切到 ${TPL_B} 后显示的是 ${TPL_B} 那份（没把 ${TPL_A} 的带过来）`,
      !!pvB && pvB.pos === expectPos(FOCAL_B),
      `预览=${pvB?.pos} 期望=${expectPos(FOCAL_B)} 而 ${TPL_A} 那份是 ${expectPos(FOCAL_A)}`);

    await switchLayout(TPL_A);
    await waitLayoutPreview(TPL_A, 60_000);
    const pvBack = await readPreview(SLOT);
    check(`切回 ${TPL_A}：还是 ${TPL_A} 那一版（没被覆盖层改写）`,
      !!pvBack && pvBack.pos === expectPos(FOCAL_A), `预览=${pvBack?.pos}`);
  }

  await send('Target.closeTarget', { targetId: adminId }).catch(() => undefined);

  /*
    还原有个绕不开的限制：`savePatch` 走深合并，**两边都是对象就递归**，
    传 `{}` / `null` 都删不掉键（`null` 的语义还是「这次没改」）。
    所以本脚本新建的那个模板桶是**删不掉**的，只能把它的每个槽位写回
    「居中满幅」—— 那正是 `focalOf` 拿不到配置时的兜底值，渲染结果与没配过完全一样。

    诚实比假装绿重要：脚本明确打印残留情况，而不是把 `{}` 当成删除成功。
  */
  restorePromise = (async () => {
    // originFocal 里本来就有的桶整体写回（键相同者被覆盖回原值）；本次新建的只能复位
    const invaderKeys = [TPL_A, TPL_B].filter((k) => !originFocal[k]);
    const invaderReset = invaderKeys.reduce((acc, tpl) => {
      acc[tpl] = { [String(SLOT)]: { x: 50, y: 50, s: 1 } };
      return acc;
    }, {});
    await setSetting({
      invite: { layout: originLayout, photoFocal: { ...originFocal, ...invaderReset } },
    });
    const pub = await publicInvite();
    const back = pub?.photoFocal ?? {};
    const layoutBack = pub?.layout;
    const originOk = Object.keys(originFocal).every(
      (k) => JSON.stringify(back[k]) === JSON.stringify(originFocal[k]));
    const resetOk = invaderKeys.every(
      (tpl) => back[tpl]?.[String(SLOT)]?.x === 50 && back[tpl]?.[String(SLOT)]?.s === 1);
    const okAll = originOk && resetOk && layoutBack === originLayout;
    console.log(`\n  还原原有桶：${originOk ? 'OK' : '失败 ' + JSON.stringify(back)}`
      + `\n  本次新建的桶已复位成「居中满幅」（等价未配置）：${resetOk ? 'OK' : '失败'}`
      + `\n  ⚠ 深合并删不掉键，配置里会留下这些空壳桶：${invaderKeys.join(', ') || '无'}`
      + `\n  还原 layout：${layoutBack === originLayout ? 'OK' : '失败 ' + layoutBack}`);
    if (okAll) pass += 1; else fail += 1;
  })();
  await restorePromise;

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
  ws.close();
  killTree(edge.pid);
  process.exitCode = fail === 0 ? 0 : 1;
} catch (err) {
  console.error('FATAL', err?.message || err);
  await restorePromise.catch(() => undefined);
  killTree(edge.pid);
  process.exit(4);
} finally {
  clearTimeout(watchdog);
}
