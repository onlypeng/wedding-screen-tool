/**
 * 管理台「微信分享卡片」UI 验收（需 8899 后端 + 3000 前端）。
 *
 * 接口层（verify-share-config.mjs）只证明后端收 share 覆盖值；这脚本补 UI 那半边：
 *   ① 邀请函 Tab 里真的挂出了「微信分享卡片」；
 *   ② 改标题 → 保存 → 重新加载，值还在（证明 draft 与 diff 都对，不是「能填但存不进去」）；
 *   ③ 选一张封面图 → 预览真的出图（相对直链被拼成绝对地址，不再是透明方块）；
 *   ④ 跑完还原回原值（覆盖值是全站共享的，脚本不留脏数据）。
 *
 * 用法：node scripts/verify-share-card-ui.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE =
  process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9266;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
/** 看门狗：卡死就自杀，绝不留孤儿 Edge（TaskStop 硬杀会留进程） */
const WATCHDOG_MS = 240000;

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

/** 页面内没有 token 就进不去管理台：先把 token 塞进 localStorage */
const profile = mkdtempSync(path.join(tmpdir(), 'edge-share-'));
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

  /** 进邀请函 Tab 并等到「微信分享卡片」渲染出来 */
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

  console.log('\n============ ① 分享卡片挂在邀请函 Tab ============');
  const ready = await openInviteTab();
  check('「微信分享卡片」已渲染', ready);

  // 读当前标题（卡片里第一个 input）
  const readTitle = () =>
    ev(`(() => {
      const h = [...document.querySelectorAll('h3')].find(x => x.textContent.includes('微信分享卡片'));
      const card = h ? h.closest('section') : null;
      return card ? card.querySelector('input').value : null;
    })()`);
  const original = await readTitle();
  check('能读到当前分享标题', !!original, `"${original}"`);

  /*
    拿不到原值就**立刻停**：下面 ④ 的还原是把 original 原样写回，
    空串写回去等于把分享标题清空（实测过一次，配置被写成 ""）。
    「读不到」说明弹层还没渲染完或页面没加载好 —— 那是环境问题，不是功能失败，
    宁可中止也不许往用户配置里写空值。
  */
  if (!original) {
    console.log('\n✗ 读不到分享标题原值，中止（不写回任何值，避免清空用户配置）');
    throw new Error('missing original title');
  }

  /** 封面地址（「封面图地址」那个 input，卡片里最后一个 input） */
  const readImageUrl = () =>
    ev(`(() => {
      const h = [...document.querySelectorAll('h3')].find(x => x.textContent.includes('微信分享卡片'));
      const card = h ? h.closest('section') : null;
      if (!card) return null;
      const inputs = [...card.querySelectorAll('input')];
      return inputs.length ? inputs[inputs.length - 1].value : null;
    })()`);
  const originImageUrl = await readImageUrl();

  // ------------------------------------------------------------ ② 改值 → 保存
  console.log('\n============ ② 改标题 → 保存 → 重载后仍在 ============');
  const stamp = `UI验收-${Date.now()}`;
  await ev(`(() => {
    const h = [...document.querySelectorAll('h3')].find(x => x.textContent.includes('微信分享卡片'));
    const card = h.closest('section');
    const input = card.querySelector('input');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(stamp)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return input.value;
  })()`);
  await sleep(400);
  const dirtyShown = await ev(
    `!![...document.querySelectorAll('span')].find(s => s.textContent.includes('有未保存改动'))`,
  );
  check('改动被识别（出现「有未保存改动」）', dirtyShown);

  await ev(`(() => {
    const b = [...document.querySelectorAll('button')].find(x => x.textContent.includes('保存并刷新预览'));
    if (b && !b.disabled) { b.click(); return true; }
    return false;
  })()`);
  // 保存按钮 busy 期间 disabled（防连点），等它跑完
  await sleep(2500);

  const afterSave = await readTitle();
  check('保存后卡片回显新标题', afterSave === stamp, `"${afterSave}"`);

  const reopened = await openInviteTab();
  const reopenedTitle = await readTitle();
  check('重新加载后仍是新标题', reopened && reopenedTitle === stamp, `"${reopenedTitle}"`);

  // ------------------------------------------------------------ ③ 封面预览真出图
  console.log('\n============ ③ 选封面图 → 预览真的显示出图 ============');
  // 封面图下拉所在的 <select>：卡片靠 h3 文本定位，不用整页第 N 个 select
  const cardSel = `(function () {
    var h = [].slice.call(document.querySelectorAll('h3')).find(function (x) { return x.textContent.includes('微信分享卡片'); });
    return h ? h.closest('section').querySelector('select') : null;
  })()`;
  const coverOrigin = await ev(`(${cardSel} ? ${cardSel}.value : null)`);
  const pickedId = await ev(`(() => {
    const sel = ${cardSel};
    if (!sel) return null;
    const opt = [...sel.options].find((o) => o.value && o.value !== '');
    if (!opt) return null;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, opt.value);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return opt.value;
  })()`);
  check('封面图下拉里有媒体库图片可选', !!pickedId, `选了 id=${pickedId}`);

  // 预览图要先下载完才谈得上「显示出图」，轮询到 complete 为止
  let cover = null;
  for (let i = 0; i < 24; i += 1) {
    cover = await ev(`(() => {
      const el = document.querySelector('[data-cover-preview]');
      if (!el) return null;
      const src = el.getAttribute('src') || '';
      return {
        state: el.dataset.coverPreview,
        tag: el.tagName,
        loaded: el.tagName === 'IMG' && el.complete && el.naturalWidth > 0,
        absolute: /^https?:\\/\\//i.test(src),
        tail: src.slice(-28),
      };
    })()`);
    if (cover && (cover.loaded || cover.state === 'broken')) break;
    await sleep(500);
  }
  check('封面预览渲染出来了', !!cover, cover ? `${cover.tag}/${cover.state}` : '没有预览元素');
  check('预览地址是绝对地址（相对直链已补全域名）', cover?.absolute === true, cover?.tail);
  check('预览真的下载到图（不是空方块）', cover?.loaded === true, cover?.tail);

  /*
    还原封面：写「封面图地址」那个 input 而不是下拉 —— 下拉只在封面恰好是库里某张图时才
    选得回来，而地址是唯一真相。下面那次保存会把整个 share 一起提交，
    不还原就会把验收时选的图存进用户配置（实测留下过 id=67 的脏数据）。
  */
  if (originImageUrl) {
    await ev(`(() => {
      const h = [...document.querySelectorAll('h3')].find(x => x.textContent.includes('微信分享卡片'));
      const card = h.closest('section');
      const inputs = [...card.querySelectorAll('input')];
      const input = inputs[inputs.length - 1];
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, ${JSON.stringify(originImageUrl)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return input.value;
    })()`);
    await sleep(300);
  }

  // ------------------------------------------------------------ ④ 还原
  console.log('\n============ ④ 还原原值 ============');
  await ev(`(() => {
    const h = [...document.querySelectorAll('h3')].find(x => x.textContent.includes('微信分享卡片'));
    const card = h.closest('section');
    const input = card.querySelector('input');
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(original ?? '')});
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
  const restored = await readTitle();
  check('已还原为原值', restored === original, `"${restored}"`);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  ws.close();
  killTree(edge.pid);
  process.exit(fail === 0 ? 0 : 1);
} catch (e) {
  console.error('脚本异常：', e);
  try { killTree(edge.pid); } catch { /* ignore */ }
  process.exit(2);
}
