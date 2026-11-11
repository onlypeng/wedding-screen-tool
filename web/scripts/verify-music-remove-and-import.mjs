/**
 * 验收：音乐控制台「🗑 移除」与「已导入不可重复导入」。
 *
 * 背景（2026-11-07 用户报的两个现象）：
 *   1. 点歌单里的 🗑，歌曲还在 —— 根因是**歌单里有重复曲目**（历史上「导入」允许重复追加，
 *      库里真的存成 `[10,42,42,10]`），列表项 key 取 `id-url` 撞车后 React 复用节点，
 *      多出来的行留在 DOM 里；服务端其实已经保存干净了。
 *   2. 导入能把同一首再导一遍。
 *
 * 断言：
 *   M1 歌单渲染条数 = 服务端条数（不出现幽灵行）
 *   M2 点第一首 🗑 → 列表少一条（DOM 与服务端都少）
 *   M3 被删的是**点的那一首**（其余顺序与名字不变）
 *   M4 歌单里没有重复曲目（去重生效）
 *   P1 挑选弹窗里，已在歌单的项带「已导入」角标
 *   P2 这些项不可点选（勾选计数不变）
 *   P3 未导入的项仍可正常勾选（禁选没有误伤）
 *
 * 用法：node web/scripts/verify-music-remove-and-import.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://192.168.10.13:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = Number(process.env.CDP_PORT || 9620);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`  ✓ ${name}${detail ? `  （${detail}）` : ''}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${name}${detail ? `  （${detail}）` : ''}`);
  }
}

const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ pwd: 'test-admin-pwd' }),
})).json();
const token = login?.data?.token;
const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };

/** 服务端当前歌单 */
async function serverPlaylist() {
  const r = await (await fetch(`${API}/admin/api/setting/public`, { headers: auth })).json();
  return r?.data?.config?.screen?.musicPlaylist ?? [];
}
const savePlaylist = (list) =>
  fetch(`${API}/admin/api/setting/public`, {
    method: 'POST', headers: auth, body: JSON.stringify({ screen: { musicPlaylist: list } }),
  });

const original = await serverPlaylist();
console.log(`初始歌单：${original.map((t) => `${t.id}:${t.name}`).join(' | ')}`);

const profile = mkdtempSync(path.join(tmpdir(), 'edge-mtest-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });

let wsUrl = null;
for (let i = 0; i < 80 && !wsUrl; i += 1) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    wsUrl = list.find((t) => t.type === 'page')?.webSocketDebuggerUrl ?? null;
  } catch { /* 等启动 */ }
  if (!wsUrl) await sleep(250);
}
if (!wsUrl) { console.log('浏览器没起来'); process.exit(1); }

const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let seq = 0;
const pending = new Map();
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) {
    const { res, rej } = pending.get(m.id);
    pending.delete(m.id);
    if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
  }
};
const send = (method, params = {}) => new Promise((res, rej) => {
  seq += 1;
  pending.set(seq, { res, rej });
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
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

  const gotoConsole = async () => {
    await send('Page.navigate', { url: `${WEB}/admin` });
    await sleep(1500);
    await ev(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}), 1`);
    await send('Page.navigate', { url: `${WEB}/admin` });
    await sleep(3500);
    await ev(`(() => { const b = document.querySelector('aside button[data-tab=screen]'); if (b) b.click(); return 1; })()`);
    await sleep(4500);
  };

  const readRows = () => ev(`(() => {
    const card = document.querySelector('[data-card="music"]');
    if (!card) return null;
    const rows = [...card.querySelectorAll('li[data-track-row]')];
    return {
      n: rows.length,
      names: rows.map((r) => (r.querySelector('span.truncate')?.textContent || '').trim()),
    };
  })()`);

  console.log('\n----- M) 移除歌曲 -----');
  await gotoConsole();
  const beforeRows = await readRows();
  const beforeSrv = await serverPlaylist();
  check('M1 列表条数 = 服务端条数（没有幽灵行）',
    beforeRows?.n === beforeSrv.length,
    `DOM ${beforeRows?.n} / 服务端 ${beforeSrv.length}`);

  if (beforeSrv.length >= 2) {
    const target = beforeRows.names[0];
    await ev(`(() => {
      const card = document.querySelector('[data-card="music"]');
      const btn = card && card.querySelector('li[data-track-row="0"] button[data-remove-track]');
      if (btn) btn.click();
      return Boolean(btn);
    })()`);
    let afterRows = beforeRows;
    for (let i = 0; i < 20; i += 1) {
      await sleep(400);
      afterRows = await readRows();
      if (afterRows && afterRows.n === beforeRows.n - 1) break;
    }
    const afterSrv = await serverPlaylist();
    check('M2 点 🗑 后列表少一条', afterRows?.n === beforeRows.n - 1,
      `${beforeRows.n} → ${afterRows?.n}`);
    check('M2b 服务端也少一条', afterSrv.length === beforeSrv.length - 1,
      `${beforeSrv.length} → ${afterSrv.length}`);
    check('M3 删的是点的那一首（其余顺序不变）',
      JSON.stringify(afterRows?.names ?? []) === JSON.stringify(beforeRows.names.slice(1)),
      `删「${target}」`);
    const keys = afterSrv.map((t) => `${t.id}|${t.url}`);
    check('M4 歌单里没有重复曲目', new Set(keys).size === keys.length, `共 ${keys.length} 条`);

    // 还原（后续断言与用户现场都依赖原来的歌单）
    await savePlaylist(original);
    await sleep(1500);
    await gotoConsole();
  } else {
    check('M2 歌单至少两首才能验移除', false, `只有 ${beforeSrv.length} 首`);
  }

  console.log('\n----- M5) 历史脏数据：歌单里同一首出现两次 -----');
  if (original.length >= 2) {
    /*
     * 复现用户现场：库里存成 `[A,B,B,A]`。
     * 旧代码在这里会「点了 🗑 歌曲还在」（key 撞车 + DOM 幽灵行），
     * 现在读的时候就去重：列表应显示 2 条，删一条后服务端剩 1 条。
     */
    const dup = [...original, ...original.slice().reverse()];
    await savePlaylist(dup);
    await sleep(1200);
    await gotoConsole();
    const dupRows = await readRows();
    check('M5 重复歌单在界面上被去重（4 条脏数据 → 2 行）',
      dupRows?.n === original.length, `DOM ${dupRows?.n} / 脏数据 ${dup.length}`);
    await ev(`(() => {
      const card = document.querySelector('[data-card="music"]');
      const btn = card && card.querySelector('li[data-track-row="0"] button[data-remove-track]');
      if (btn) btn.click();
      return Boolean(btn);
    })()`);
    let afterDup = dupRows;
    for (let i = 0; i < 20; i += 1) {
      await sleep(400);
      afterDup = await readRows();
      if (afterDup && afterDup.n === original.length - 1) break;
    }
    const afterDupSrv = await serverPlaylist();
    check('M5b 脏数据也能删掉（列表再少一条，且无幽灵行）',
      afterDup?.n === afterDupSrv.length && afterDup?.n === original.length - 1,
      `DOM ${afterDup?.n} / 服务端 ${afterDupSrv.length}`);
    await savePlaylist(original);
    await sleep(1200);
    await gotoConsole();
  }

  console.log('\n----- M6) 删最后一首：不能「复活」 -----');
  if (original.length >= 1) {
    /*
     * `playlist` 有个兜底：`musicPlaylist` 为空但 `musicUrl` 有值时会显示成「背景音乐」。
     * 只清数组的话，删掉最后一首会立刻又冒出一行 —— 现场看就是「删不掉」。
     */
    await savePlaylist([original[0]]);
    await sleep(1200);
    await gotoConsole();
    await ev(`(() => {
      const card = document.querySelector('[data-card="music"]');
      const btn = card && card.querySelector('li[data-track-row="0"] button[data-remove-track]');
      if (btn) btn.click();
      return Boolean(btn);
    })()`);
    let lastRows = null;
    for (let i = 0; i < 20; i += 1) {
      await sleep(400);
      lastRows = await readRows();
      if (lastRows && lastRows.n === 0) break;
    }
    const lastSrv = await serverPlaylist();
    const emptyText = await ev(`(document.querySelector('[data-card="music"]')?.innerText || '').includes('歌单为空')`);
    check('M6 删最后一首后列表为空且服务端为空（没有兜底复活）',
      lastRows?.n === 0 && lastSrv.length === 0 && emptyText === true,
      `DOM ${lastRows?.n} / 服务端 ${lastSrv.length} / 空态提示 ${emptyText}`);
    await savePlaylist(original);
    await sleep(1200);
    await gotoConsole();
  }

  console.log('\n----- P) 已导入不可重复导入 -----');
  const rowsBefore = await readRows();
  await ev(`(() => {
    const card = document.querySelector('[data-card="music"]');
    const b = [...(card ? card.querySelectorAll('button') : [])]
      .find((x) => (x.textContent || '').includes('导入歌曲'));
    if (b) b.click();
    return Boolean(b);
  })()`);
  let picker = null;
  for (let i = 0; i < 30; i += 1) {
    await sleep(300);
    picker = await ev(`(() => {
      const dlgs = [...document.querySelectorAll('[role="dialog"]')];
      const dlg = dlgs[dlgs.length - 1];
      if (!dlg) return null;
      const rows = [...dlg.querySelectorAll('[data-pick-id]')];
      if (!rows.length) return null;
      const list = rows.map((r) => ({
        id: Number(r.getAttribute('data-pick-id')),
        picked: r.getAttribute('data-picked') === '1',
        disabled: r.disabled === true,
        text: (r.textContent || '').trim(),
        hasBadge: (r.textContent || '').includes('已导入'),
      }));
      const confirm = [...dlg.querySelectorAll('button')]
        .find((b) => /确认导入|确定选择/.test(b.textContent || ''));
      return { total: list.length, list, confirmLabel: confirm ? confirm.textContent.trim() : null };
    })()`);
    if (picker) break;
  }
  check('P0 挑选弹窗打开并渲染出条目', Boolean(picker), picker ? `${picker.total} 项` : '没读到弹窗');

  if (picker) {
    const inList = new Set(rowsBefore.names.map((n) => n));
    const dupRows = picker.list.filter((r) => r.picked);
    check('P1 已在歌单的曲子带「已导入」角标',
      dupRows.length > 0 && dupRows.every((r) => r.hasBadge),
      `命中 ${dupRows.length} 项：${dupRows.map((r) => r.text.replace(/\s+/g, '')).slice(0, 3).join(' / ')}`);
    check('P2 已导入的项被禁用', dupRows.length > 0 && dupRows.every((r) => r.disabled),
      `disabled=${dupRows.filter((r) => r.disabled).length}/${dupRows.length}`);

    // 点一下已导入的项：勾选计数不能变
    const beforeLabel = picker.confirmLabel;
    await ev(`(() => {
      const dlgs = [...document.querySelectorAll('[role="dialog"]')];
      const dlg = dlgs[dlgs.length - 1];
      const row = dlg && dlg.querySelector('[data-picked="1"]');
      if (row) row.click();
      return Boolean(row);
    })()`);
    await sleep(600);
    const afterLabel = await ev(`(() => {
      const dlgs = [...document.querySelectorAll('[role="dialog"]')];
      const dlg = dlgs[dlgs.length - 1];
      const b = dlg && [...dlg.querySelectorAll('button')].find((x) => /确认导入|确定选择/.test(x.textContent || ''));
      return b ? b.textContent.trim() : null;
    })()`);
    check('P2b 点已导入的项，勾选数不变（不能重复选）',
      beforeLabel === afterLabel, `${beforeLabel} → ${afterLabel}`);

    const freeRow = picker.list.find((r) => !r.picked && !r.disabled);
    if (freeRow) {
      await ev(`(() => {
        const dlgs = [...document.querySelectorAll('[role="dialog"]')];
        const dlg = dlgs[dlgs.length - 1];
        const row = dlg && dlg.querySelector('[data-pick-id="${freeRow.id}"]');
        if (row) row.click();
        return Boolean(row);
      })()`);
      await sleep(500);
      const afterFree = await ev(`(() => {
        const dlgs = [...document.querySelectorAll('[role="dialog"]')];
        const dlg = dlgs[dlgs.length - 1];
        const b = dlg && [...dlg.querySelectorAll('button')].find((x) => /确认导入|确定选择/.test(x.textContent || ''));
        return b ? b.textContent.trim() : null;
      })()`);
      check('P3 未导入的项仍可正常勾选（禁选没误伤）',
        afterFree !== afterLabel, `${afterLabel} → ${afterFree}`);
    } else {
      check('P3 媒体库里还有未导入的曲子可勾选', true, '全部都已导入，跳过');
    }

    // 收摊：关弹窗
    await ev(`(() => {
      const dlgs = [...document.querySelectorAll('[role="dialog"]')];
      const dlg = dlgs[dlgs.length - 1];
      const x = dlg && [...dlg.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === '取消');
      if (x) x.click();
      return 1;
    })()`);
  }
  console.log('\n----- I) 图片控制台同样显示「已导入」-----');
  await ev(`(() => {
    const card = document.querySelector('[data-card="image"]');
    const b = [...(card ? card.querySelectorAll('button') : [])]
      .find((x) => (x.textContent || '').includes('导入图片'));
    if (b) b.click();
    return Boolean(b);
  })()`);
  let imgPicker = null;
  for (let i = 0; i < 40; i += 1) {
    await sleep(300);
    imgPicker = await ev(`(() => {
      const dlgs = [...document.querySelectorAll('[role="dialog"]')];
      const dlg = dlgs[dlgs.length - 1];
      if (!dlg) return null;
      const rows = [...dlg.querySelectorAll('[data-pick-id]')];
      if (!rows.length) return null;
      return {
        total: rows.length,
        picked: rows.filter((r) => r.getAttribute('data-picked') === '1').length,
        pickedDisabled: rows.filter((r) => r.getAttribute('data-picked') === '1' && r.disabled).length,
      };
    })()`);
    if (imgPicker) break;
  }
  check('I1 照片墙里已导入的照片在挑图弹窗显示「已导入」且禁选',
    Boolean(imgPicker) && imgPicker.picked > 0 && imgPicker.picked === imgPicker.pickedDisabled,
    imgPicker ? `${imgPicker.pickedDisabled}/${imgPicker.picked} 已导入，共 ${imgPicker.total} 项` : '没读到弹窗');
  await ev(`(() => {
    const dlgs = [...document.querySelectorAll('[role="dialog"]')];
    const dlg = dlgs[dlgs.length - 1];
    const x = dlg && [...dlg.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === '取消');
    if (x) x.click();
    return 1;
  })()`);
} finally {
  // 无论成败都还原现场
  try { await savePlaylist(original); } catch { /* 忽略 */ }
  ws.close();
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}
