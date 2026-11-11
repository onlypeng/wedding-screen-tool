/**
 * 管理台「分享封面选中即裁切、后台自动压缩」UI 验收（需 8899 后端 + 3000 前端）。
 *
 * <p>接口层的正确性（真裁切、压到 32KB、原图不动、不上照片墙）由手工/接口验证覆盖，
 * 这里补 UI 那半边 —— 本项目的历史坑几乎都是「按钮点了没反应」：
 *   ① 从封面下拉选一张图，**裁切窗直接弹出**（不再有「裁切并压缩」这一步，
 *      选中即裁是刻意的：微信超限图的表现与没配图一模一样，不能给人跳过压缩的机会）；
 *   ② 弹窗是**覆盖视口**的（祖先若有 transform 会成为 fixed 的包含块，弹窗会缩在
 *      卡片里 —— 这类问题不打开浏览器根本看不出来）；
 *   ③ 确认后新图自动写进 imageUrl，提示里摆出真实字节数；
 *   ④ 收尾断言**服务端封面配置指向的图必须存在**：og:image 404 在微信里就是
 *      「卡片没图」，与没配图一模一样且界面上不报错 —— 这是「先改指再删 /
 *      删图先摘引用 / 保存口子挡悬空值」整条链路唯一真正要守的不变量。
 *      （原封面图按设计已删，脚本不回写它；回写已删除的 id 也存不进去。）
 *
 * 用法：node scripts/verify-share-crop-ui.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE =
  process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9277;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const WATCHDOG_MS = 300000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

const watchdog = setTimeout(() => {
  console.log('\n✗ 看门狗超时，强制退出');
  spawnSync('taskkill', ['/pid', String(process.pid), '/T', '/F'], { stdio: 'ignore' });
  process.exit(3);
}, WATCHDOG_MS);
watchdog.unref?.();

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-crop-'));
const edge = spawn(
  EDGE,
  [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
  ],
  { stdio: 'ignore' },
);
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

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  const ev = async (expr) => {
    const r = await send(
      'Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true },
      sessionId,
    );
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  await send(
    'Emulation.setDeviceMetricsOverride',
    { width: 1366, height: 768, deviceScaleFactor: 1, mobile: false },
    sessionId,
  );
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(1200);
  await ev(`(() => { localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); return 1; })()`);

  /** 进邀请函 Tab 并等到分享卡片渲染 */
  async function openInviteTab() {
    await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
    for (let i = 0; i < 60; i += 1) {
      const n = await ev(`document.querySelectorAll('aside button[data-tab]').length`);
      if (n > 0) break;
      await sleep(1000);
    }
    await ev(`(() => { const b = document.querySelector('aside button[data-tab="invite"]'); if (b) b.click(); return !!b; })()`);
    /*
      分享卡片已移入页头「公共设置」弹层（全站配置，不随模板切换）：弹层没打开时
      卡片不在 DOM 里。而按钮本身也要等页面加载完才存在 —— 加载中点是空气，
      表现为「验收随机红」（快的时候全绿、慢的时候全红），所以两步都要等。
    */
    for (let i = 0; i < 60; i += 1) {
      const hasBtn = await ev(`!!document.querySelector('[data-testid="open-public-settings"]')`);
      if (hasBtn) break;
      await sleep(800);
    }
    await ev(`(() => { const b = document.querySelector('[data-testid="open-public-settings"]'); if (b && !b.disabled) { b.click(); return true; } return false; })()`);
    for (let i = 0; i < 40; i += 1) {
      const open = await ev(`!!document.querySelector('[data-testid="public-settings-dialog"]')`);
      if (open) break;
      await sleep(500);
    }
    for (let i = 0; i < 40; i += 1) {
      const has = await ev(
        `!![...document.querySelectorAll('h3')].find(h => h.textContent.includes('微信分享卡片'))`,
      );
      if (has) return true;
      await sleep(800);
    }
    return false;
  }

  /** 只读「封面图地址」那个 input（卡片里第二个 input） */
  const readImageUrl = () =>
    ev(`(() => {
      const h = [...document.querySelectorAll('h3')].find(x => x.textContent.includes('微信分享卡片'));
      const card = h ? h.closest('section') : null;
      if (!card) return null;
      const inputs = [...card.querySelectorAll('input')];
      return inputs.length ? inputs[inputs.length - 1].value : null;
    })()`);

  console.log('\n============ ① 打开邀请函 Tab ============');
  const ready = await openInviteTab();
  check('「微信分享卡片」已渲染', ready);
  const originUrl = await readImageUrl();
  check('读到当前封面地址', originUrl !== null, `"${originUrl}"`);
  /*
    拿不到（null = 卡片/输入框都不在）就**立刻停**：下面 ⑤ 的还原是把原值
    原样写回，读不到时写空串等于把封面地址清空（与 verify-share-card-ui
    同款事故，实测过一次）。「读不到」说明弹层还没渲染完或页面没加载好 ——
    那是环境问题，宁可中止也不许往用户配置里写空值。
    注意 null（没读到）与 ''（本来就没配封面）是两回事，后者还原空串无害。
  */
  if (originUrl === null) {
    console.log('\n✗ 读不到原封面地址，中止（不写回任何值，避免清空用户配置）');
    throw new Error('missing original cover url');
  }

  console.log('\n============ ② 下拉选中图片 → 裁切窗直接弹出 ============');
  // 旧的「先选图、再点裁切按钮」流程已下线：入口只能是选中即弹
  const staleBtn = await ev(`!!document.querySelector('[data-testid="share-crop-open"]')`);
  check('不再有独立的「裁切并压缩」按钮（选中即裁）', staleBtn === false);
  // 下拉里挑一张图（跳过空选项）—— 选中这一刻就该弹裁切窗
  const picked = await ev(`(() => {
    const h = [].slice.call(document.querySelectorAll('h3')).find(x => x.textContent.includes('微信分享卡片'));
    const sel = h ? h.closest('section').querySelector('select') : null;
    if (!sel) return null;
    const opt = [...sel.options].find(o => o.value && o.value !== '');
    if (!opt) return null;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, opt.value);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return opt.value;
  })()`);
  check('下拉里选中一张图', !!picked, `id=${picked}`);

  console.log('\n============ ③ 裁切器自动打开（且真的覆盖全屏） ============');
  let dialog = false;
  for (let i = 0; i < 30; i += 1) {
    dialog = await ev(`!!document.querySelector('[data-testid="crop-dialog"]')`);
    if (dialog) break;
    await sleep(500);
  }
  check('选中后裁切弹窗自动打开', dialog);

  // 弹窗开着的时候，下拉应显示「正在裁的那张」（取消则弹回原封面）
  const pendingShown = await ev(`(() => {
    const h = [].slice.call(document.querySelectorAll('h3')).find(x => x.textContent.includes('微信分享卡片'));
    const sel = h ? h.closest('section').querySelector('select') : null;
    return sel ? sel.value : null;
  })()`);
  check('下拉显示待裁切的那张图', pendingShown === picked, `"${pendingShown}"`);

  /*
    祖先若有 transform，fixed 会以它为包含块 ⇒ 遮罩缩在卡片里（几百像素、且 left/top 不贴边）。
    判据用「贴左上 + 覆盖视口」：宽度允许差一根滚动条（fixed 的包含块不含滚动条，
    实测 1366 视口下遮罩 1351，正好 15px），但绝不能差出几十上百像素。
  */
  const box = await ev(`(() => {
    const d = document.querySelector('[data-testid="crop-dialog"]');
    if (!d) return null;
    const o = d.parentElement.getBoundingClientRect();
    return { x: Math.round(o.left), y: Math.round(o.top),
             w: Math.round(o.width), h: Math.round(o.height),
             vw: window.innerWidth, vh: window.innerHeight };
  })()`);
  check(
    '遮罩贴边铺满视口（未被祖先 transform 困住）',
    !!box && box.x <= 1 && box.y <= 1 && box.w >= box.vw - 24 && box.h >= box.vh - 1,
    box ? `遮罩 ${box.w}×${box.h}@(${box.x},${box.y}) / 视口 ${box.vw}×${box.vh}` : 'null',
  );

  console.log('\n============ ④ 确认范围 → 后台自动裁切压缩 ============');
  const confirmText = await ev(
    `(() => { const b = document.querySelector('[data-testid="crop-confirm"]'); return b ? b.textContent.trim() : null; })()`,
  );
  check('确认按钮只谈范围（压缩是后台的事）', confirmText === '用这个范围', `"${confirmText}"`);
  await ev(`(() => { const b = document.querySelector('[data-testid="crop-confirm"]'); if (b) b.click(); return !!b; })()`);
  let note = null;
  for (let i = 0; i < 60; i += 1) {
    note = await ev(
      `(() => { const n = document.querySelector('[data-testid="share-crop-note"]'); return n ? n.textContent : null; })()`,
    );
    if (note) break;
    await sleep(1000);
  }
  check('出现裁切结果提示', !!note, note ?? '');
  check('提示里带真实字节数', !!note && /\d+(\.\d+)?\s*KB/.test(note), '');

  // 裁切压缩是「后台自动执行」：出结果时弹窗应当自己关掉，不需要用户再点任何东西
  const stillOpen = await ev(`!!document.querySelector('[data-testid="crop-dialog"]')`);
  check('裁切完成后弹窗自动关闭（无需再操作）', stillOpen === false);

  const newUrl = await readImageUrl();
  check('封面地址已换成新图', !!newUrl && newUrl !== originUrl, `${originUrl} → ${newUrl}`);

  // 真去后端量一次新图的字节数（UI 提示可能说谎，字节数才是微信认的那回事）
  const bytes = await (async () => {
    const m = /\/image\/raw\/(\d+)/.exec(newUrl || '');
    if (!m) return null;
    const r = await fetch(`${API}/image/raw/${m[1]}`);
    const b = await r.arrayBuffer();
    return b.byteLength;
  })();
  check('新图 ≤32KB（微信缩略图上限）', bytes !== null && bytes <= 32 * 1024, `${bytes} 字节`);

  /*
    裁切产物**不进媒体库**（分组 share-cover，相册/照片墙/媒体库分页都挡在外面）：
    它是给微信抓的 300×300 小图，夹在婚礼方挑照片的列表里只会碍事。
    这一项钉住「不入库」—— 媒体库分页是 id 倒序，新 id 若没被挡住必然出现在第一页。
  */
  const newId = Number(/(\d+)$/.exec(newUrl || '')?.[1] ?? 0);
  const inLibrary = await (async () => {
    const r = await fetch(`${API}/admin/api/image/list?page=1&size=50`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await r.json();
    const ids = (body?.data?.records ?? []).map((it) => it.id);
    return ids.includes(newId);
  })();
  check('裁切产物不出现在媒体库列表里', newId > 0 && inLibrary === false, `新图 id=${newId}`);

  console.log('\n============ ⑤ 收尾：输入框往返 + 服务端无悬空引用 ============');
  // 能走到这里说明 originUrl 一定读到了（① 里读不到就直接中止），原样写回
  await ev(`(() => {
    const h = [].slice.call(document.querySelectorAll('h3')).find(x => x.textContent.includes('微信分享卡片'));
    const card = h.closest('section');
    const inputs = [...card.querySelectorAll('input')];
    const input = inputs[inputs.length - 1];
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(originUrl)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return input.value;
  })()`);
  await sleep(400);
  await ev(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('保存并刷新预览'));
    if (b && !b.disabled) { b.click(); return true; }
    return false;
  })()`);
  await sleep(2500);
  const restored = await readImageUrl();
  /*
    ⚠️ 这一项只验「输入框接受写回」，**不要**期待它把服务端配置改回原封面：
    裁切链路的设计就是「全站只留当前一张」—— 原封面图在 ④ 里已经被删掉了
    （/image/raw/74 → 404 实测过），写回一个已不存在的 id 既存不进去也不该存。
    真正该守的不变量在下面：服务端配置指的图必须存在。
  */
  check('输入框接受原值写回（草稿层往返）', restored === originUrl, `"${restored}"`);

  /*
    收尾的真正不变量：服务端 share.imageUrl 指的图必须存在。
    og:image 404 的表现是「微信卡片没图」，与没配图一模一样且界面上不报错 ——
    这正是本链路（先改指再删 / 删图先摘引用 / 保存口子挡悬空值）全部在防的事，
    端到端必须实测一次，不能只靠单测。
  */
  const finalCfg = await (async () => {
    const r = await fetch(`${API}/admin/api/setting/public`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await r.json();
    return body?.data?.config?.share?.imageUrl ?? null;
  })();
  const finalId = /(\d+)$/.exec(finalCfg || '')?.[1];
  const finalAlive = finalId
    ? (await fetch(`${API}/image/raw/${finalId}`)).ok
    : false;
  check(
    '服务端封面配置指向的图存在（无悬空 og:image）',
    !!finalId && finalAlive,
    `${finalCfg} → HTTP ${finalAlive ? 200 : '404'}`,
  );

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  ws.close();
} catch (e) {
  console.log('\n✗ 异常：', e?.message || e);
  fail += 1;
} finally {
  killTree(edge.pid);
  setTimeout(() => process.exit(fail === 0 ? 0 : 1), 300);
}
