/**
 * 一客一链接（P0-3）端到端验收（需 8899 后端 + 3000 前端 + headless Edge）。
 *
 * 用法：node web/scripts/verify-invite-guest-link.mjs
 *
 * 功能：URL 带 ?to=姓名 时——
 *   ① 8 套静态模板 + classic 封面显示「谨呈 · 姓名」（送呈专属姓名）
 *   ② 回执表单「称呼」预填该姓名；宾客自己填过的以宾客为准（mine 优先）
 *   ③ 管理台「一客一链接」卡片批量生成 /invitation?to= 链接
 *
 * 这里钉的是几件「改了不报错、只会静静失效」的事：
 *   · 清洗规则三处各写一份（两个运行环境），限长/正则必须一致 —— 静态兜底
 *   · 布局跳转丢查询串（?to= 被吞 ⇒ 姓名没了而页面照常显示）
 *   · 姓名当 HTML 渲染（XSS）—— 只能 textContent
 *   · 预填被 mine 的空值清掉（老宾客重开链接，称呼消失）
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..');
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB_BASE = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const PORT = 9390;
const WATCHDOG_MS = 240_000;
const VW = 430;
const VH = 900;
/** 固定测试宾客 key：每条断言前先用 API 把它的回执写成确定状态（不依赖上次运行） */
const GUEST_KEY = 'e2e-guest-link-0001';

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '\u2713' : '\u2717'} ${name}${extra ? ' \u00b7 ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ================================================================ ① 静态：清洗规则三处一致
console.log('\n============ ① 静态：称呼清洗规则三处一致（改限长要同步） ============');
const commonSrc = readFileSync(path.join(WEB, 'public/invite/public/js/invite-common.js'), 'utf8');
const saluteSrc = readFileSync(path.join(WEB, 'src/components/invitation/GuestSalute.tsx'), 'utf8');
const linkCardSrc = readFileSync(path.join(WEB, 'src/components/admin/GuestLinkCard.tsx'), 'utf8');
const formsSrc = readFileSync(path.join(WEB, 'public/invite/public/js/invite-forms.js'), 'utf8');
const section2Src = readFileSync(path.join(WEB, 'src/components/invitation/sections/Section2.tsx'), 'utf8');
const inviteTabSrc = readFileSync(path.join(WEB, 'src/components/admin/InviteTab.tsx'), 'utf8');

/** 源码里字面出现的三段清洗（两个运行环境只能各写一份，值必须一样） */
const CTRL_STR = "replace(/[\\u0000-\\u001f\\u007f]/g, '')";
const WS_STR = "replace(/\\s+/g, ' ')";
check('invite-common.js：限长 20 + 控制字符 + 空白压缩',
  commonSrc.includes('GUEST_NAME_MAX = 20') && commonSrc.includes(CTRL_STR) && commonSrc.includes(WS_STR)
  && /slice\(0, GUEST_NAME_MAX\)/.test(commonSrc));
check('GuestSalute.tsx：限长 20 + 同套清洗',
  saluteSrc.includes('NAME_MAX = 20') && saluteSrc.includes(CTRL_STR) && saluteSrc.includes(WS_STR)
  && /slice\(0, NAME_MAX\)/.test(saluteSrc));
check('GuestLinkCard.tsx：限长 20 + 同套清洗',
  linkCardSrc.includes('NAME_MAX = 20') && linkCardSrc.includes(CTRL_STR) && linkCardSrc.includes(WS_STR)
  && /slice\(0, NAME_MAX\)/.test(linkCardSrc));
check('invite-forms.js：预填走 InviteCommon.guestName（不本地重复实现清洗）',
  /InviteCommon && global\.InviteCommon\.guestName/.test(formsSrc)
  && !formsSrc.includes('URLSearchParams'));
check('invite-forms.js：mine 回显不清掉 URL 预填（mine.name || state.name）',
  formsSrc.includes('state.name = mine.name || state.name'));

// ================================================================ ② 静态：挂载点与查询串透传
console.log('\n============ ② 静态：挂载点 / 查询串透传 ============');
check('boot() 安装 salute（8 套静态模板通用）',
  /installGuestSalute\(\);/.test(commonSrc));
check('布局跳转保留 location.search（?to= 不能被吞）',
  /location\.replace\(\(want === 'classic' \? '\/invitation' : '\/invite\/' \+ want \+ '\/'\) \+ location\.search\)/.test(commonSrc));
check('salute 用 textContent（URL 里的标签不会被执行）',
  /p\.textContent = '谨呈 ' \+ name/.test(commonSrc));
check('Section2 渲染 <GuestSalute />（classic 端）',
  section2Src.includes('<GuestSalute') && /import GuestSalute from/.test(section2Src));
check('InviteTab 把 GuestLinkCard 挂进 below 插槽',
  /below=\{[\s\S]{0,220}<GuestLinkCard/.test(inviteTabSrc));

// ================================================================ ③ 端到端：真实页面
console.log('\n============ ③ 真实页面：salute 显示 / 清洗 / 预填 / 优先级 ============');

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}

/** 直接把某 key 的回执写成确定状态（测优先级，不依赖上次运行的残留） */
async function putRsvp(name) {
  const r = await fetch(`${API}/invite/rsvp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Guest-Key': GUEST_KEY },
    body: JSON.stringify({ name, attend: 'yes', count: 2, note: 'e2e-guest-link' }),
  });
  return (await r.json())?.code === 200;
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-glink-'));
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

/** 布局当前值（classic 测试用完要还原） */
let cfgLayout = 'film';
try {
  const pub = await (await fetch(`${API}/config/public`, { cache: 'no-store' })).json();
  cfgLayout = String(pub?.data?.invite?.layout || 'film').trim() || 'film';
} catch { /* 用默认 film */ }
console.log(`  · 配置布局 = ${cfgLayout}`);
/*
 * 页面基址按布局分叉：`classic` 是 React 页 `/invitation`，**没有** `/invite/classic/`
 * 这个静态目录（早先这里一律拼 `/invite/<layout>/`，于是 classic 下 a/c 两项一直
 * 拿着一个 404 页面在等 salute，等到超时后报「no salute」——不是功能坏了，是地址错了）。
 */
const PAGE_BASE = cfgLayout === 'classic' ? `${WEB_BASE}/invitation` : `${WEB_BASE}/invite/${cfgLayout}/`;

/** 探针：salute 文本（没有就 null） */
const SALUTE_PROBE = `(() => {
  const p = document.querySelector('.inv-guest-salute');
  return p ? { text: p.textContent, html: p.innerHTML, hasImg: !!p.querySelector('img') } : null;
})()`;

/**
 * 探针：回执面板里的称呼输入框。
 *
 * <p>三段式，不能合成一段「找到就返回」—— mine 是异步的：
 *   1. 第一次调用只负责点开浮窗（面板此刻刚建，mine 还在飞）⇒ 返回 null 继续等；
 *   2. waitDone=true 时等到完成态容器出现（mine 已回）才读，否则预填值会抢读；
 *      注意不能等 `.ivf-done-line` —— mine 加载出来的完成态只挂 line1 和
 *      「修改回执」，line2（姓名行）只有当场提交后才渲染；
 *   3. 有完成态先点「修改回执」展开表单，再读输入框。
 */
const nameProbe = (waitDone) => `(() => {
  if (!window.__glinkOpen) {
    const btn = [...document.querySelectorAll('.ivf-action')]
      .find((b) => (b.textContent || '').indexOf('出席') >= 0);
    if (!btn) return null;
    btn.click();
    window.__glinkOpen = true;
    return null;
  }
  const done = document.querySelector('.ivf-done');
  ${waitDone ? 'if (!done) return null;' : ''}
  const again = [...document.querySelectorAll('button')]
    .find((b) => (b.textContent || '').trim() === '修改回执');
  if (again) again.click();
  const inp = document.querySelector('input[placeholder^="怎么称呼您"]');
  if (!inp && !done) return null;
  return { input: inp ? inp.value : null, done: done ? done.textContent : null };
})()`;

try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* wait */ }
    if (i > 60) throw new Error('DevTools 未就绪');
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
  const { sessionId: sid } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sid);
  await send('Runtime.enable', {}, sid);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', {
      expression: expr, awaitPromise: true, returnByValue: true, userGesture: true,
    }, sid);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };
  await send('Emulation.setDeviceMetricsOverride',
    { width: VW, height: VH, deviceScaleFactor: 2, mobile: true }, sid);
  // 预置测试宾客 key（每次导航都注入，幂等）
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { localStorage.setItem('wedding:guest-key', '${GUEST_KEY}'); } catch (e) {}`,
  }, sid);

  /** 导航后轮询等表达式为真（固定 sleep 会撞 dev 现编译） */
  const waitFor = async (expr, label, timeoutMs = 40_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const v = await ev(expr);
      if (v && !v.__err) return v;
      await sleep(400);
    }
    console.log(`  \u26a0 等待超时（${label}）`);
    return null;
  };

  // ---- a. 正常姓名：salute 显示「谨呈 张三」
  await putRsvp('');   // 先写一条空姓名记录：模拟「链接发过、宾客没填称呼」
  await send('Page.navigate', { url: `${PAGE_BASE}?to=%E5%BC%A0%E4%B8%89&__noframe=1` }, sid);
  const sa = await waitFor(SALUTE_PROBE, 'a: salute 出现');
  check('a：?to=张三 ⇒ 封面「谨呈 张三」',
    !!sa && !sa.__err && sa.text === '谨呈 张三', sa ? `text=${JSON.stringify(sa.text)}` : 'no salute');
  check('a：salute 是纯文本节点（无 innerHTML 注入）',
    !!sa && !sa.__err && !sa.hasImg && sa.html === '谨呈 张三');
  if (cfgLayout !== 'classic') {
    // 引擎页：salute 必须插在 kicker 与 names 之间（插到后面就成「尾巴」了，
    // 而文本断言照样过 —— 只有 DOM 顺序能抓住插错位置）
    const order = await ev(
      `(() => { const n = document.querySelector('.tpl-cover-names'); return n && n.previousElementSibling ? n.previousElementSibling.className : null; })()`);
    check('a：salute 插在封面姓名前（DOM 顺序）',
      typeof order === 'string' && order.includes('inv-guest-salute'), `prev=${order}`);
  }

  // ---- b. 无参数：整个不出现（普通宾客页面与此前完全一致）
  await send('Page.navigate', { url: `${PAGE_BASE}?__noframe=1` }, sid);
  await waitFor(`!!document.querySelector('.tpl-cover-inner, .cover .names, .names, .hero-names')`, 'b: 封面就绪');
  await sleep(600);   // 给注入轮询一个周期（没有参数时它压根不该动作）
  const sb = await ev(SALUTE_PROBE);
  check('b：无 ?to= ⇒ 没有 salute', !sb || sb.__err === undefined && sb === null, `probe=${JSON.stringify(sb)}`);

  // ---- c. 恶意 + 超长：文本被清洗，onerror 不执行，长度受限
  const evil = encodeURIComponent('<img src=x onerror="window.__xss=1">') + 'x'.repeat(60);
  await send('Page.navigate', { url: `${PAGE_BASE}?to=${evil}&__noframe=1` }, sid);
  const sc = await waitFor(SALUTE_PROBE, 'c: salute 出现');
  check('c：超长姓名被截到 20 字', !!sc && !sc.__err && sc.text.length <= 4 + 20,
    sc ? `len=${sc.text.length} text=${JSON.stringify(sc.text.slice(0, 30))}…` : 'no salute');
  check('c：标签按文本渲染（img 是文本不是元素）',
    !!sc && !sc.__err && !sc.hasImg && sc.text.includes('<img'));
  await sleep(800);   // 若被当 HTML 执行，onerror 早该触发了
  const xss = await ev('window.__xss === undefined ? null : window.__xss');
  check('c：onerror 没有执行（无 XSS）', xss === null || xss === undefined, `__xss=${xss}`);

  // ---- d. 预填：空姓名记录 + ?to=张三 ⇒ 输入框回落显示张三
  // （回执面板只在静态模板页有；配置布局恰为 classic 时没有面板可测，跳过）
  if (cfgLayout === 'classic') {
    console.log('  - 配置布局是 classic（无回执浮窗），d/e 跳过');
  } else {
  await send('Page.navigate', { url: `${PAGE_BASE}?to=%E5%BC%A0%E4%B8%89&__noframe=1` }, sid);
  const pd = await waitFor(nameProbe(false), 'd: 回执面板');
  check('d：称呼输入框预填「张三」（mine 空姓名时回落 URL 名）',
    !!pd && !pd.__err && pd.input === '张三', pd ? `input=${JSON.stringify(pd.input)}` : 'no panel');

  // ---- e. 优先级：记录里是「张三丰」⇒ 显示张三丰（宾客填过的优先，URL 不覆盖）
  await putRsvp('张三丰');
  await send('Page.reload', {}, sid);
  const pe = await waitFor(nameProbe(true), 'e: 回执面板（重载，等 mine 回）');
  check('e：mine 优先 —— 输入框/完成态显示「张三丰」而非 URL 的张三',
    !!pe && !pe.__err && ((pe.input === '张三丰') || (!!pe.done && pe.done.includes('张三丰'))),
    pe ? `input=${JSON.stringify(pe.input)} done=${JSON.stringify(pe.done)}` : 'no panel');
  }

  // ---- f. 壳页透传：/invite/?to=王五 ⇒ 跳转后姓名还在
  await send('Page.navigate', { url: `${WEB_BASE}/invite/?to=%E7%8E%8B%E4%BA%94&__noframe=1` }, sid);
  const pf = await waitFor(SALUTE_PROBE, 'f: 壳页透传后的 salute');
  check('f：/invite/?to=王五 经分流后 salute 仍为「谨呈 王五」（查询串没丢）',
    !!pf && !pf.__err && pf.text === '谨呈 王五', pf ? `text=${JSON.stringify(pf.text)}` : 'no salute');

  // ---- g. classic（React 端）：临时切布局，测完还原
  if (cfgLayout !== 'classic') {
    const save = async (layout) => {
      const r = await fetch(`${API}/admin/api/setting/public`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ invite: { layout } }),
      });
      return (await r.json())?.code === 200;
    };
    let switched = false;
    try {
      switched = await save('classic');
      if (switched) {
        await send('Page.navigate', { url: `${WEB_BASE}/invitation?to=%E6%9D%8E%E5%9B%9B&__noframe=1` }, sid);
        const pg = await waitFor(
          `!!document.querySelector('[data-testid="classic-guest-salute"]')`, 'g: classic salute');
        const txt = await ev(
          `(() => { const p = document.querySelector('[data-testid="classic-guest-salute"]'); return p ? p.textContent : null; })()`);
        check('g：classic（React 端）显示「谨呈 李四」',
          !!pg && !pg.__err && txt === '谨呈 李四', `text=${JSON.stringify(txt)}`);
      } else {
        check('g：切换 classic 布局', false, '保存接口未返回 200');
      }
    } finally {
      if (switched) await save(cfgLayout);   // 必须还原：否则后续页面全变 classic
    }
  } else {
    await send('Page.navigate', { url: `${WEB_BASE}/invitation?to=%E6%9D%8E%E5%9B%9B&__noframe=1` }, sid);
    const pg = await waitFor(`!!document.querySelector('[data-testid="classic-guest-salute"]')`, 'g: classic salute');
    const txt = await ev(
      `(() => { const p = document.querySelector('[data-testid="classic-guest-salute"]'); return p ? p.textContent : null; })()`);
    check('g：classic（React 端）显示「谨呈 李四」',
      !!pg && !pg.__err && txt === '谨呈 李四', `text=${JSON.stringify(txt)}`);
  }

  // ---- g2. 手写页锚点分支：chinese/ins/modern 不走模板引擎，salute 靠
  //      .cover .names / .names / .hero-names 定位。配置布局不是它们时会被
  //      路由弹回，只能临时切布局实测（用完必须还原）。
  if (cfgLayout !== 'chinese') {
    const save = async (layout) => {
      const r = await fetch(`${API}/admin/api/setting/public`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ invite: { layout } }),
      });
      return (await r.json())?.code === 200;
    };
    let switched = false;
    try {
      switched = await save('chinese');
      if (switched) {
        await send('Page.navigate', { url: `${WEB_BASE}/invitation?to=%E8%B5%B5%E5%85%AD&__noframe=1` }, sid);
        const p2 = await waitFor(SALUTE_PROBE, 'g2: chinese salute');
        // 顺序也要对：salute 必须是姓名标题的前一个兄弟（插到后面就成「尾巴」了）
        const order = await ev(
          `(() => { const n = document.querySelector('.cover .names, .names, .hero-names'); return n && n.previousElementSibling ? n.previousElementSibling.className : null; })()`);
        check('g2：手写页（chinese）经分流显示「谨呈 赵六」',
          !!p2 && !p2.__err && p2.text === '谨呈 赵六', p2 ? `text=${JSON.stringify(p2.text)}` : 'no salute');
        check('g2：salute 插在姓名标题前（DOM 顺序）',
          typeof order === 'string' && order.includes('inv-guest-salute'), `prev=${order}`);
      } else {
        check('g2：切换 chinese 布局', false, '保存接口未返回 200');
      }
    } finally {
      if (switched) await save(cfgLayout);   // 必须还原：否则后续页面全变 chinese
    }
  }

  // ---- h. 管理端生成器：预置 admin token ⇒ 邀请函页 ⇒ 生成链接
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { localStorage.setItem('wedding_admin_token', '${token}'); } catch (e) {}`,
  }, sid);
  await send('Page.navigate', { url: `${WEB_BASE}/admin` }, sid);
  // 管理台默认落在「概览」Tab —— 卡片在「邀请函」Tab 里，必须先点过去
  const shell = await waitFor(`!!document.querySelector('[data-tab="invite"]')`, 'h: 管理台骨架', 60_000);
  if (shell && !shell.__err) {
    await ev(`document.querySelector('[data-tab="invite"]').click()`);
  }
  const card = await waitFor(`!!document.querySelector('[data-testid="guest-link-card"]')`, 'h: 生成器卡片', 60_000);
  if (card && !card.__err) {
    // React 受控输入：必须走原生 setter + input 事件，直接赋值不触发 onChange
    const setVal = await ev(`(() => {
      const ta = document.querySelector('[data-testid="guest-link-input"]');
      if (!ta) return 'no-input';
      const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, '张三\\n李四\\n\\n王五');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })()`);
    await ev(`document.querySelector('[data-testid="guest-link-generate"]').click()`);
    const rows = await waitFor(
      `document.querySelectorAll('[data-testid="guest-link-row"]').length >= 3`, 'h: 链接行', 15_000);
    const info = rows && !rows.__err ? await ev(`(() => {
      const rows = [...document.querySelectorAll('[data-testid="guest-link-row"]')];
      return {
        n: rows.length,
        urls: rows.map((r) => r.querySelector('span:nth-child(2)').textContent),
        names: rows.map((r) => r.querySelector('span').textContent),
        copyAll: !!document.querySelector('[data-testid="guest-link-copy-all"]'),
      };
    })()`) : null;
    check('h：输入三行姓名（含空行）生成 3 条链接',
      !!info && !info.__err && info.n === 3 && info.copyAll,
      info ? `n=${info.n} names=${(info.names || []).join('/')}` : 'no rows');
    check('h：链接形态为 /invitation?to=<编码姓名>',
      !!info && !info.__err && info.urls.length === 3
      && info.urls[0].endsWith('/invitation?to=' + encodeURIComponent('张三'))
      && info.urls[1].endsWith('/invitation?to=' + encodeURIComponent('李四'))
      && info.urls[2].endsWith('/invitation?to=' + encodeURIComponent('王五')),
      info ? info.urls.join(' | ') : '');
  } else {
    check('h：管理端渲染出一客一链接卡片', false, '卡片未出现（登录态/导航问题）');
  }
} finally {
  killTree(edge.pid);
}

console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
process.exitCode = fail === 0 ? 0 : 1;
