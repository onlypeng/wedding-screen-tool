/**
 * 媒体库「标签 · 分组」验收：下拉选择 + 新建入口 + 管理弹窗的增删改查。
 *
 * 为什么值得单独验：标签/分组是**自由文本**（没有注册表），「新建一个还没挂到任何文件上的
 * 名字」以往无处存放 —— 一旦词表没生效，下拉里根本看不到刚建的那条，而界面上一切正常，
 * 属于「看起来能用、实际没数据」的静默失效。
 *
 * 覆盖：
 *   ① 进入「媒体库 · 图片」（并确认停留在图片页：只有图片页才有「治理存量超大图」）
 *   ② 管理弹窗默认标签页 → 新建标签 → 列表出现且条数为 0（未使用）
 *   ③ 切分组页 → 新建分组 → 出现
 *   ④ 关掉弹窗，**筛选行的分组下拉**里能看到刚建的分组（池 = 数据 ∪ 词表）
 *   ⑤ 编辑弹窗里分组/标签都是 `<select>`，候选含刚才建的分组 + 「＋ 新建分组…」
 *   ⑥ 用「＋ 新建分组…」就地新建 → 立即选中；标签选一项 → 变 chip
 *   ⑦ 保存 → **落库**（按标签反查图片表，轮询等写入完成），管理弹窗条数变 1
 *   ⑧ 重命名 / 删除各自走**独立表单弹窗**（带影响面说明），改完资源同步
 *   ⑨ 清理：删掉测试标签/分组 + 还原图片行
 *
 * ★ 踩过的坑：子 Tab 的按钮文案带 emoji 图标，用 `textContent === '图片'` 匹配不到，
 *   脚本会**停在音乐页**继续跑 —— 保存写进了 `media` 表，断言却查 `image` 表，
 *   两条都红且看起来像「保存没生效」。现在改成 `includes` 匹配 + 显式断言「确实在图片页」。
 *
 * 用法：node web/scripts/verify-media-taxonomy.mjs    （需 8899 + 3000）
 * 退出码：0 全通过；1 有失败
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9287;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const OUT = path.resolve(process.cwd(), '..', '.workbuddy', 'shots', 'media-taxonomy');
const STAMP = '验收' + Date.now().toString(36).slice(-4);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 轮询直到条件成立（点完「保存」到真的落库之间有几秒窗口，别用固定 sleep 猜） */
async function waitFor(fn, timeoutMs = 12000, stepMs = 400) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeoutMs) {
    last = await fn();
    if (last?.ok) return last;
    await sleep(stepMs);
  }
  return last ?? { ok: false };
}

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

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) { console.log('SKIP 拿不到管理员 token'); process.exit(2); }
const auth = { Authorization: `Bearer ${token}` };

const TAG_NEW = `${STAMP}标签`;
const TAG_INLINE = `${STAMP}标签2`;
const GROUP_NEW = `${STAMP}分组`;
const GROUP_INLINE = `${STAMP}分组2`;

/** 读图片库（分页 DTO：data.records） */
async function readImages() {
  const page = await (await fetch(`${API}/admin/api/image/list?page=1&size=200`, { headers: auth })).json();
  return page?.data?.records ?? page?.data?.list ?? [];
}

/**
 * 跑前清场：把历史上残留的「验收…」标签/分组从图片与媒体上抹掉。
 *
 * <p>这个脚本会真的写库（否则验不出「落库」）。一旦某次中途失败，残留会污染下一次运行 ——
 * 表现为「刚打开编辑弹窗就已经有一堆验收标签」。
 */
async function resetStale() {
  const stale = (row) => /验收/.test(String(row.tags ?? '')) || /验收/.test(String(row.groupName ?? ''));
  const imgs = (await readImages()).filter(stale);
  for (const row of imgs) {
    await fetch(`${API}/admin/api/image/meta?id=${row.id}&groupName=&tags=`, { method: 'POST', headers: auth }).catch(() => {});
  }
  const media = (await (await fetch(`${API}/media/list`, { headers: auth })).json()).data ?? [];
  const dirty = media.filter(stale);
  for (const row of dirty) {
    await fetch(`${API}/admin/api/media/meta?id=${row.id}&groupName=&tags=`, { method: 'POST', headers: auth }).catch(() => {});
  }
  if (imgs.length || dirty.length) console.log(`（清场：图片 ${imgs.length} 条 / 媒体 ${dirty.length} 条残留测试数据）`);
}

await resetStale();
const images = await readImages();
if (!images[0]) { console.log('SKIP 图片库是空的，无法验证落库'); process.exit(2); }

const profile = mkdtempSync(path.join(tmpdir(), 'edge-tax-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
const watchdog = setTimeout(() => { console.log('!! watchdog'); killTree(edge.pid); process.exit(3); }, 260000);
watchdog.unref?.();

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })).ok) break; } catch { /* wait */ }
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
    width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false,
  }, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate',
      { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  const shot = async (name) => {
    mkdirSync(OUT, { recursive: true });
    const s = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
    writeFileSync(path.join(OUT, name), Buffer.from(s.data, 'base64'));
  };
  /** 原生 select / input 赋值要手动派发事件（React 只监听 change / input） */
  const setSelect = (selector, value) => ev(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return 'no-el';
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value;
  })()`);
  const setInput = (selector, value) => ev(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return 'no-el';
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return el.value;
  })()`);
  /** 按「文案包含」点按钮：子 Tab 的按钮文案带 emoji，不能全等匹配 */
  const clickContains = (text, scope = 'document') => ev(`(() => {
    const root = ${scope};
    const btn = [...root.querySelectorAll('button')].find((b) => b.textContent.replace(/\\s/g, '').includes(${JSON.stringify(text)}));
    if (!btn) return 'no-btn';
    btn.click();
    return 'ok';
  })()`);
  const clickExact = (text, scope = 'document') => ev(`(() => {
    const root = ${scope};
    const btn = [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === ${JSON.stringify(text)});
    if (!btn) return 'no-btn';
    btn.click();
    return 'ok';
  })()`);

  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(2000);
  await ev(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); localStorage.removeItem('wedding.media.taxonomy.v1');`);
  await send('Page.navigate', { url: `${WEB}/admin` }, sessionId);
  await sleep(5000);

  console.log('\n============ ① 进入媒体库 · 图片 ============');
  await clickContains('媒体库');
  for (let i = 0; i < 30; i += 1) {
    if (await ev(`Boolean(document.querySelector('[data-testid="tag-manager-open"]'))`)) break;
    await sleep(600);
  }
  await clickContains('图片');
  await sleep(2600);
  // 只有图片页才有「治理存量超大图」：用它确认真的停在图片页，而不是还在音乐页
  const onImageTab = await ev(`Boolean(document.querySelector('[data-testid="clamp-existing"]'))`);
  const rowCount = await ev(`document.querySelectorAll('[data-testid="media-edit-btn"]').length`);
  check('确实停在「图片」页（而非音乐）', onImageTab === true);
  check('图片库已加载出列表', rowCount > 0, `${rowCount} 条`);
  await shot('00-library.png');

  console.log('\n============ ② 管理弹窗：新建标签 ============');
  await ev(`document.querySelector('[data-testid="tag-manager-open"]').click()`);
  await sleep(700);
  // 管理窗口里没有输入框（新建走独立表单），所以用「新建按钮 + 两个页签」判它开了
  const mgrOpen = await ev(`Boolean(document.querySelector('[data-testid="tax-create-open"]')) && document.querySelectorAll('[data-tax-tab]').length === 2`);
  check('「标签 · 分组」管理窗口已打开（页签 + 新建入口）', mgrOpen === true);
  // 新建走**独立表单窗口**：点「＋ 新建标签」→ 填名称 → 提交
  await ev(`document.querySelector('[data-testid="tax-create-open"]').click()`);
  await sleep(500);
  check('新建走独立表单窗口（不是行内输入）', (await ev(`Boolean(document.querySelector('[data-testid="tax-create-input"]'))`)) === true);
  await shot('04-create-dialog.png');
  await setInput('[data-testid="tax-create-input"]', TAG_NEW);
  await ev(`document.querySelector('[data-testid="tax-create-submit"]').click()`);
  await sleep(900);
  const tagRow = await ev(`document.querySelector('[data-tax-row=${JSON.stringify(TAG_NEW)}]')?.textContent.replace(/\\s+/g, ' ') ?? null`);
  check('新建的标签出现在列表里', Boolean(tagRow), tagRow || '未出现');
  check('新建的标签标记为「0 项 · 未使用」', Boolean(tagRow && tagRow.includes('0 项') && tagRow.includes('未使用')), tagRow || '');
  await shot('01-tag-created.png');

  console.log('\n============ ③ 管理弹窗：切分组页并新建 ============');
  await ev(`document.querySelector('[data-tax-tab="group"]').click()`);
  await sleep(500);
  check('切到分组页', (await ev(`document.querySelector('[role="dialog"]')?.textContent.includes('个分组') ?? false`)) === true);
  await ev(`document.querySelector('[data-testid="tax-create-open"]').click()`);
  await sleep(500);
  await setInput('[data-testid="tax-create-input"]', GROUP_NEW);
  await ev(`document.querySelector('[data-testid="tax-create-submit"]').click()`);
  await sleep(900);
  const groupRow = await ev(`document.querySelector('[data-tax-row=${JSON.stringify(GROUP_NEW)}]')?.textContent.replace(/\\s+/g, ' ') ?? null`);
  check('新建的分组出现在列表里', Boolean(groupRow), groupRow || '未出现');
  await shot('02-group-created.png');
  await clickExact('关闭', `document.querySelector('[role="dialog"]')`);
  await sleep(600);

  console.log('\n============ ④ 筛选行的分组下拉已包含新分组 ============');
  const filterGroups = await ev(`(() => {
    const el = [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.textContent.includes('全部分组')));
    return el ? [...el.options].map((o) => o.textContent.trim()) : null;
  })()`);
  check(
    '筛选下拉里出现了刚建的分组（池 = 数据 ∪ 词表）',
    Array.isArray(filterGroups) && filterGroups.includes(GROUP_NEW),
    Array.isArray(filterGroups) ? `${filterGroups.length} 项` : '找不到筛选下拉',
  );

  console.log('\n============ ⑤ 编辑弹窗：分组/标签都是下拉 ============');
  await ev(`document.querySelector('[data-testid="media-edit-btn"]').click()`);
  await sleep(800);
  const shape = await ev(`(() => {
    const g = document.querySelector('[data-testid="group-select"]');
    const t = document.querySelector('[data-testid="tag-select"]');
    return {
      groupTag: g?.tagName ?? null,
      groupOptions: g ? [...g.options].map((o) => o.textContent.trim()) : [],
      tagTag: t?.tagName ?? null,
    };
  })()`);
  check('分组是 <select> 下拉（不是自由输入框）', shape?.groupTag === 'SELECT', shape?.groupTag || '缺失');
  check('标签是 <select> 下拉', shape?.tagTag === 'SELECT', shape?.tagTag || '缺失');
  check(
    '分组下拉里有「＋ 新建分组…」入口',
    Array.isArray(shape?.groupOptions) && shape.groupOptions.some((t) => t.includes('新建分组')),
    JSON.stringify(shape?.groupOptions?.slice(-2)),
  );
  check('分组下拉候选里含刚在管理弹窗建的分组', Array.isArray(shape?.groupOptions) && shape.groupOptions.includes(GROUP_NEW));

  console.log('\n============ ⑥ 就地新建 + 选择 ============');
  await setSelect('[data-testid="group-select"]', '__media_new__');
  await sleep(400);
  check('选「＋ 新建分组…」后出现输入框', (await ev(`Boolean(document.querySelector('[data-testid="group-new-input"]'))`)) === true);
  await setInput('[data-testid="group-new-input"]', GROUP_INLINE);
  await clickExact('确定', `document.querySelector('[role="dialog"]')`);
  await sleep(500);
  check(
    '新建分组后立即选中它',
    (await ev(`document.querySelector('[data-testid="group-select"]')?.value ?? null`)) === GROUP_INLINE,
  );

  await setSelect('[data-testid="tag-select"]', TAG_NEW);
  await sleep(400);
  const chips = await ev(`[...document.querySelectorAll('[data-tag-chip]')].map((e) => e.getAttribute('data-tag-chip'))`);
  check('从标签下拉选一项 → 变成已选 chip', Array.isArray(chips) && chips.includes(TAG_NEW), JSON.stringify(chips));

  await setSelect('[data-testid="tag-select"]', '__media_new__');
  await sleep(400);
  check('选「＋ 新建标签…」后出现输入框', (await ev(`Boolean(document.querySelector('[data-testid="tag-new-input"]'))`)) === true);
  await setInput('[data-testid="tag-new-input"]', TAG_INLINE);
  await clickExact('确定', `document.querySelector('[role="dialog"]')`);
  await sleep(400);
  const chips2 = await ev(`[...document.querySelectorAll('[data-tag-chip]')].map((e) => e.getAttribute('data-tag-chip'))`);
  check('就地新建的标签被自动选中', Array.isArray(chips2) && chips2.includes(TAG_INLINE), JSON.stringify(chips2));
  await shot('03-edit-modal.png');

  console.log('\n============ ⑦ 保存后落库 ============');
  await clickExact('保存', `document.querySelector('[role="dialog"]')`);
  const saved = await waitFor(async () => {
    const rows = await readImages();
    const hit = rows.find((row) => String(row.tags ?? '').includes(TAG_NEW));
    return { ok: Boolean(hit), hit };
  });
  const savedRow = saved.hit;
  check('保存后能在图片库里按标签反查到这条资源', Boolean(savedRow), savedRow ? `#${savedRow.id}` : '未找到');
  check('分组一并写入', savedRow?.groupName === GROUP_INLINE, `group=${savedRow?.groupName}`);
  const tagsNow = String(savedRow?.tags ?? '').split(',').map((t) => t.trim());
  check('两个标签都已写入', tagsNow.includes(TAG_NEW) && tagsNow.includes(TAG_INLINE), `tags=${savedRow?.tags}`);

  /*
   * 重开弹窗要**轮询**：刚点完「保存」，弹窗正在关闭、列表也在重新加载，
   * 这一瞬间点「编辑」可能被关闭中的遮罩吃掉（实测偶发：弹窗根本没开，读到 null）。
   */
  const reopen = await waitFor(async () => {
    const open = await ev(`Boolean(document.querySelector('[data-testid="group-select"]'))`);
    if (!open) {
      await ev(`document.querySelector('[data-testid="media-edit-btn"]')?.click(); 1`);
      return { ok: false };
    }
    const state = await ev(`(() => ({
      group: document.querySelector('[data-testid="group-select"]')?.value ?? null,
      chips: [...document.querySelectorAll('[data-tag-chip]')].map((e) => e.getAttribute('data-tag-chip')),
    }))()`);
    return { ok: Boolean(state?.group), ...state };
  }, 6000, 500);
  check('重开编辑弹窗，值回填正确', reopen?.group === GROUP_INLINE && reopen?.chips?.includes(TAG_INLINE), JSON.stringify(reopen));
  await clickExact('取消', `document.querySelector('[role="dialog"]')`);
  await sleep(300);

  console.log('\n============ ⑧ 管理弹窗里的使用条数已更新 ============');
  await ev(`document.querySelector('[data-testid="tag-manager-open"]').click()`);
  await sleep(700);
  const usedRow = await ev(`document.querySelector('[data-tax-row=${JSON.stringify(TAG_NEW)}]')?.textContent.replace(/\\s+/g, ' ') ?? null`);
  check(
    '标签使用条数变成 1 项（不再是「未使用」）',
    Boolean(usedRow && usedRow.includes('1 项') && !usedRow.includes('未使用')),
    usedRow || '未出现',
  );
  console.log('\n============ ⑨ 重命名走独立表单（含影响面说明） ============');
  const TAG_RENAMED = `${TAG_NEW}改`;
  await ev(`(() => {
    const tr = document.querySelector('[data-tax-row=${JSON.stringify(TAG_NEW)}]');
    [...tr.querySelectorAll('button')].find((b) => b.textContent.trim() === '重命名').click();
    return 1;
  })()`);
  await sleep(700);
  const renameForm = await ev(`(() => {
    const input = document.querySelector('[data-testid="tax-rename-input"]');
    const dlg = input?.closest('[role="dialog"]');
    return { hasInput: Boolean(input), prefilled: input?.value ?? null, text: dlg ? dlg.textContent.replace(/\\s+/g, ' ') : '' };
  })()`);
  check('重命名弹窗带出原名（预填）', renameForm?.hasInput === true && renameForm?.prefilled === TAG_NEW, JSON.stringify(renameForm?.prefilled));
  check('重命名弹窗说明了影响面', String(renameForm?.text ?? '').includes('1 项资源'), renameForm?.text ?? '');
  await shot('05-rename-dialog.png');
  await setInput('[data-testid="tax-rename-input"]', TAG_RENAMED);
  await ev(`document.querySelector('[data-testid="tax-rename-submit"]').click()`);
  await sleep(1300);
  const renamed = await ev(`(() => ({
    oldGone: !document.querySelector('[data-tax-row=${JSON.stringify(TAG_NEW)}]'),
    next: document.querySelector('[data-tax-row=${JSON.stringify(TAG_RENAMED)}]')?.textContent.replace(/\\s+/g, ' ') ?? null,
  }))()`);
  check('列表里旧名消失、新名出现', renamed?.oldGone === true && Boolean(renamed?.next), renamed?.next ?? '');
  const dbRenamed = await waitFor(async () => {
    const list = await readImages();
    const hit = list.find((row) => String(row.tags ?? '').includes(TAG_RENAMED));
    return { ok: Boolean(hit), hit };
  });
  check('资源上的标签跟着改名', Boolean(dbRenamed.hit), dbRenamed.hit ? `tags=${dbRenamed.hit.tags}` : '未找到');

  console.log('\n============ ⑩ 删除走独立确认窗口 ============');
  await ev(`(() => {
    const tr = document.querySelector('[data-tax-row=${JSON.stringify(TAG_RENAMED)}]');
    [...tr.querySelectorAll('button')].find((b) => b.textContent.trim() === '删除').click();
    return 1;
  })()`);
  await sleep(700);
  const delForm = await ev(`(() => {
    const btn = document.querySelector('[data-testid="tax-delete-submit"]');
    const dlg = btn?.closest('[role="dialog"]');
    return { hasBtn: Boolean(btn), text: dlg ? dlg.textContent.replace(/\\s+/g, ' ') : '' };
  })()`);
  check('删除是独立表单（不是行内确认）', delForm?.hasBtn === true);
  check('删除弹窗写明「文件本身不会被删除」', String(delForm?.text ?? '').includes('文件本身不会被删除'), delForm?.text ?? '');
  await shot('06-delete-dialog.png');
  await ev(`document.querySelector('[data-testid="tax-delete-submit"]').click()`);
  await sleep(1500);
  check('删除后列表里不再有该标签', (await ev(`!document.querySelector('[data-tax-row=${JSON.stringify(TAG_RENAMED)}]')`)) === true);
  const dbCleared = await waitFor(async () => {
    const list = await readImages();
    return { ok: !list.some((row) => String(row.tags ?? '').includes(TAG_RENAMED)) };
  });
  check('资源上的该标签已被移除', dbCleared.ok === true);

  console.log('\n============ ⑪ 分组页同样能删（资源变未分组） ============');
  await ev(`document.querySelector('[data-tax-tab="group"]').click()`);
  await sleep(600);
  for (const name of [GROUP_INLINE, GROUP_NEW]) {
    const exists = await ev(`Boolean(document.querySelector('[data-tax-row=${JSON.stringify(name)}]'))`);
    if (!exists) continue;
    await ev(`(() => {
      const tr = document.querySelector('[data-tax-row=${JSON.stringify(name)}]');
      [...tr.querySelectorAll('button')].find((b) => b.textContent.trim() === '删除').click();
      return 1;
    })()`);
    await sleep(600);
    await ev(`document.querySelector('[data-testid="tax-delete-submit"]').click()`);
    await sleep(1000);
  }
  const groupGone = await ev(`(() => ({
    a: !document.querySelector('[data-tax-row=${JSON.stringify(GROUP_INLINE)}]'),
    b: !document.querySelector('[data-tax-row=${JSON.stringify(GROUP_NEW)}]'),
  }))()`);
  check('两个测试分组都已从列表删除', groupGone?.a === true && groupGone?.b === true, JSON.stringify(groupGone));
  const dbGroup = await waitFor(async () => {
    const list = await readImages();
    return { ok: !list.some((row) => String(row.groupName ?? '').includes(STAMP)) };
  });
  check('资源的分组已清空（不是删文件）', dbGroup.ok === true);

} finally {
  clearTimeout(watchdog);
  killTree(edge.pid);

  // 还原：把带测试标签/分组的行清空
  const rows = await readImages().catch(() => []);
  const dirty = rows.filter((row) => String(row.tags ?? '').includes(STAMP) || String(row.groupName ?? '').includes(STAMP));
  for (const row of dirty) {
    await fetch(`${API}/admin/api/image/meta?id=${row.id}&groupName=&tags=`, { method: 'POST', headers: auth }).catch(() => {});
  }
  console.log(`\n（已还原 ${dirty.length} 条测试数据${dirty.length ? `：${dirty.map((r) => r.id).join(',')}` : ''}）`);
  console.log(`（测试用的「${STAMP}…」名称留在本机词表里，可在「标签 · 分组」弹窗里删掉）`);
  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
  process.exitCode = fail > 0 ? 1 : 0;
}
