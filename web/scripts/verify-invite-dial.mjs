/**
 * 一键拨号（tel:）端到端验收（需 8899 后端 + 3000 前端 + headless Edge）。
 *
 * 用法：node web/scripts/verify-invite-dial.mjs
 *
 * 背景：同类请柬产品的标配能力，本项目只有「把联系方式显示出来」——
 * 宾客看到号码得靠脑子记、手动切输入法。这里补上「像电话号码就可点」。
 *
 * 设计口径（三处一致）：联系方式是**自由文本**，存「新郎&新娘」这种名称
 * 完全合理 —— 那种情况下绝不渲染 tel:（点下去只会调起拨错号的界面）；
 * 只有文本里能抠出 7~15 位号码时才给链接。
 *
 * 这里钉的事：
 *   ① 三条宾客端路径都接线：引擎模板结尾（film 等 5 套）/ classic 第 6 屏 /
 *      手写页 data-site="contact"（chinese/ins/modern）；
 *   ② 号码形态 → tel: 链接存在且 href 是纯数字；
 *   ③ 名称形态 → 没有链接（普通文本），页面与此前完全一致；
 *   ④ 判定规则三处一致（两个运行环境各写一份，静态兜底）；
 *   ⑤ 覆盖共享配置（brand.contact）的改动必须还原。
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
const PORT = 9394;
const WATCHDOG_MS = 240_000;

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '\u2713' : '\u2717'} ${name}${extra ? ' \u00b7 ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ================================================================ ① 静态
console.log('\n============ ① 静态：三条路径都接线、判定规则一致 ============');
const siteCfg = readFileSync(path.join(WEB, 'public/invite/public/js/site-config.js'), 'utf8');
check('site-config.js：phoneOf 判定 + applyContact 升级 tel:',
  /function phoneOf\(text\)/.test(siteCfg) && /function applyContact\(value\)/.test(siteCfg)
  && /a\.href = 'tel:' \+ phone/.test(siteCfg));
check('site-config.js：contact 改走 applyContact（不再是纯文本）',
  /applyContact\(data\.brand\.contact\)/.test(siteCfg)
  && !/applyText\('contact'/.test(siteCfg));
check('phoneOf 挂到 window（模板引擎复用同一份判定）',
  /window\.__WED_PHONE_OF__ = phoneOf/.test(siteCfg));

const tplSrc = readFileSync(path.join(WEB, 'public/invite/public/js/invite-tpl.js'), 'utf8');
check('invite-tpl.js：结尾板块按号码形态条件渲染拨号行',
  /tpl-closing-contact/.test(tplSrc) && /__WED_PHONE_OF__/.test(tplSrc)
  && /a\.href = 'tel:' \+ phone/.test(tplSrc));

const css = readFileSync(path.join(WEB, 'public/invite/public/css/tpl-common.css'), 'utf8');
check('tpl-common.css：拨号行样式（继承墨色 + 下划线表可点）',
  /\.tpl-closing-contact\s*\{/.test(css) && /\.tpl-closing-contact\s+a\s*\{/.test(css));

const sec6 = readFileSync(path.join(WEB, 'src/components/invitation/sections/Section6.tsx'), 'utf8');
check('Section6.tsx：classic 同规则条件渲染 tel:',
  /function phoneOf\(text: string\)/.test(sec6) && /href=\{`tel:\$\{phone\}`\}/.test(sec6));

// 判定规则三处一致：限长数字与正则形状
const DIGIT_RULE = 'length >= 7 && digits.length <= 15';
check('判定规则：静态页与 classic 的限长口径一致',
  siteCfg.includes(DIGIT_RULE) && sec6.includes('digits.length >= 7 && digits.length <= 15'));
check('判定规则：正则形状一致（第一段 7~15 位数字）',
  siteCfg.includes('/\\d[\\d\\s\\-+()]{5,}\\d/') && sec6.includes('/\\d[\\d\\s\\-+()]{5,}\\d/'));

const editor = readFileSync(path.join(WEB, 'src/components/admin/InviteEditor.tsx'), 'utf8');
check('管理台：联系方式字段有一键拨号提示',
  /填电话号码时，邀请函末尾自动出现可点的「一键拨号」链接/.test(editor));

// ================================================================ ② 端到端
console.log('\n============ ② 端到端：号码形态有链接 / 名称形态没有 / 还原 ============');
const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const auth = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
const getSetting = async () =>
  (await (await fetch(`${API}/admin/api/setting/public`, { headers: auth })).json())?.data;
const saveBrand = async (contact) => {
  const r = await fetch(`${API}/admin/api/setting/public`, {
    method: 'POST', headers: auth, body: JSON.stringify({ brand: { contact } }),
  });
  return (await r.json())?.code === 200;
};

const setting = await getSetting();
const original = setting?.config?.brand?.contact ?? '';
const cfgLayout = String(setting?.config?.invite?.layout || 'film').trim() || 'film';
console.log(`  · 原 brand.contact = ${JSON.stringify(original)}，布局 = ${cfgLayout}`);

const PHONE = '138-1234-5678';
const DIGITS = '13812345678';

const profile = mkdtempSync(path.join(tmpdir(), 'edge-dial-'));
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
    { width: 430, height: 900, deviceScaleFactor: 2, mobile: true }, sid);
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
  /** 探针：页面上所有 tel: 链接的 href + 所在节点类名 */
  const DIAL_PROBE = `(() => [...document.querySelectorAll('a[href^="tel:"]')]
    .map((a) => ({ href: a.getAttribute('href'), cls: a.parentElement ? a.parentElement.className : '' })))()`;

  // ---- a. 号码形态：引擎模板结尾出现 tel:
  check('配置改为号码形态成功', await saveBrand(PHONE));
  await send('Page.navigate', { url: `${WEB_BASE}/invite/${cfgLayout}/?__noframe=1` }, sid);
  const da = await waitFor(`!!document.querySelector('a[href^="tel:"]')`, 'a: 拨号链接');
  const dials = da && !da.__err ? await ev(DIAL_PROBE) : [];
  check('a：引擎模板结尾出现 tel: 链接（href 为纯数字）',
    Array.isArray(dials) && dials.some((d) => d.href === `tel:${DIGITS}`),
    dials && dials.length ? dials.map((d) => `${d.href}@${d.cls}`).join(' | ') : 'no tel link');

  // ---- b. classic 第 6 屏（切布局，测完还原）
  if (cfgLayout !== 'classic') {
    const switched = await saveBrand(PHONE) && await (async () => {
      const r = await fetch(`${API}/admin/api/setting/public`, {
        method: 'POST', headers: auth, body: JSON.stringify({ invite: { layout: 'classic' } }),
      });
      return (await r.json())?.code === 200;
    })();
    try {
      if (switched) {
        await send('Page.navigate', { url: `${WEB_BASE}/invitation?__noframe=1` }, sid);
        const db = await waitFor(`!!document.querySelector('a[href^="tel:"]')`, 'b: classic 拨号链接');
        const dialsB = db && !db.__err ? await ev(DIAL_PROBE) : [];
        check('b：classic 第 6 屏出现 tel: 链接',
          Array.isArray(dialsB) && dialsB.some((d) => d.href === `tel:${DIGITS}`),
          dialsB && dialsB.length ? dialsB.map((d) => d.href).join(' | ') : 'no tel link');
      } else {
        check('b：切换 classic 布局', false, '保存接口未返回 200');
      }
    } finally {
      await fetch(`${API}/admin/api/setting/public`, {
        method: 'POST', headers: auth, body: JSON.stringify({ invite: { layout: cfgLayout } }),
      });
    }
  }

  // ---- c. 手写页 data-site="contact"（chinese，切布局，测完还原）
  if (cfgLayout !== 'chinese') {
    const switched = await (async () => {
      const r = await fetch(`${API}/admin/api/setting/public`, {
        method: 'POST', headers: auth, body: JSON.stringify({ invite: { layout: 'chinese' } }),
      });
      return (await r.json())?.code === 200;
    })();
    try {
      if (switched) {
        await send('Page.navigate', { url: `${WEB_BASE}/invitation?__noframe=1` }, sid);
        const dc = await waitFor(
          `!!document.querySelector('[data-site="contact"] a[href^="tel:"]')`, 'c: 手写页拨号链接');
        const dialsC = dc && !dc.__err ? await ev(
          `(() => [...document.querySelectorAll('[data-site="contact"] a[href^="tel:"]')].map((a) => a.getAttribute('href')))()`) : [];
        check('c：手写页（chinese）联系方式升级为 tel: 链接',
          Array.isArray(dialsC) && dialsC.includes(`tel:${DIGITS}`),
          dialsC && dialsC.length ? dialsC.join(' | ') : 'no tel link');
      } else {
        check('c：切换 chinese 布局', false, '保存接口未返回 200');
      }
    } finally {
      await fetch(`${API}/admin/api/setting/public`, {
        method: 'POST', headers: auth, body: JSON.stringify({ invite: { layout: cfgLayout } }),
      });
    }
  }

  // ---- d. 名称形态：精确还原成原值（空串或名称）⇒ 链接全部消失
  check('配置还原为名称形态成功', await saveBrand(original));
  await send('Page.navigate', { url: `${WEB_BASE}/invite/${cfgLayout}/?__noframe=1` }, sid);
  await waitFor(`!!document.querySelector('.tpl-cover-inner, .cover .names, .names, .hero-names')`, 'd: 封面就绪');
  await sleep(800);
  const dd = await ev(`document.querySelectorAll('a[href^="tel:"]').length`);
  check('d：名称形态没有任何 tel: 链接（与此前行为一致）', dd === 0, `tel 链接数=${dd}`);
} finally {
  killTree(edge.pid);
  // 配置还原兜底：无论如何把 brand.contact 写回原值
  try {
    if (original !== PHONE) await saveBrand(original);
  } catch { /* 进程都要退了，尽力而为 */ }
}

console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
process.exitCode = fail === 0 ? 0 : 1;
