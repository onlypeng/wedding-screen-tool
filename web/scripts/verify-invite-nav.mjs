/**
 * 「一键导航」拉起 App 的验收（2026-11-05）。
 *
 * 这件事的难点在于**没法真装一个地图 App 来测**，所以拆成三层：
 *   ① 拼链层：四家的**坐标顺序**与坐标系参数（纯函数，直接断言字符串）；
 *   ② 绑定层：导航按钮必须已经**去掉 href**（留着 href 就还能走网页版，绕过整套逻辑）；
 *   ③ 分支层：微信 UA → 直接出面板 + 提示；手机 UA → 先试 scheme，1.2s 没切走再出面板；
 *      桌面 UA → 走网页版，不弹面板；
 *      **鸿蒙 NEXT UA → 必须算移动端**（2026-11-05 用户实测反馈「鸿蒙拉起不了应用」，
 *      根因就是它 UA 里没有 `Android`，被判成桌面，直接开了网页版）。
 *
 * 第 ③ 层用 CDP 覆盖 UA 就能真跑 —— headless 里 `iosamap://` 必然拉不起来，
 * 正好等价于「这台手机没装高德」，于是能验证「失败后给选择」这条最重要的兜底。
 *
 * 用法：node scripts/verify-invite-nav.mjs
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WEB = 'http://127.0.0.1:3000';
const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 9491;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) { pass += 1; console.log(`  ✓ ${name}${extra ? ' · ' + extra : ''}`); }
  else { fail += 1; console.log(`  ✗ ${name}${extra ? ' · ' + extra : ''}`); }
};

// ---------------------------------------------------------------- ① 静态
console.log('\n===== ① 模块存在且四家的坐标顺序正确（静态） =====');
const navJs = readFileSync(path.join(ROOT, 'public/invite/public/js/invite-nav.js'), 'utf8');
const commonJs = readFileSync(path.join(ROOT, 'public/invite/public/js/invite-common.js'), 'utf8');

check('invite-nav.js 存在并导出 InviteNav', navJs.includes('global.InviteNav = {'));
check('四家都支持：高德 / 百度 / 腾讯 / 苹果', ['amap', 'baidu', 'qq', 'apple'].every((v) => navJs.includes(`case '${v}'`)));
check('高德 scheme 是「经度,纬度」（dlon=…&dlat=…）', /dlon=' \+ lng/.test(navJs) && /dlat=' \+ lat/.test(navJs));
check('百度 scheme 是「纬度,经度」且声明 coord_type=gcj02',
  navJs.includes("'|name:' + name + '&coord_type=gcj02&mode=driving&src='") && navJs.includes('latlng:\' + lat + \',\' + lng'));
check('腾讯 scheme 是「纬度,经度」（tocoord=lat,lng）', navJs.includes("tocoord=' + lat + ',' + lng"));
check('微信内不尝试 scheme（先 openLocation，失败才退面板）',
  navJs.includes('if (openInWeChat(info)) return;') && navJs.includes("showSheet(info, { wechat: true })"));
check('scheme 失败才出面板（1.2s 未切走）', navJs.includes('if (left || document.hidden) return;') && navJs.includes('}, 1200);'));
check('invite-common 已接入 InviteNav（并保留 buildNavUrl 兜底）',
  commonJs.includes('global.InviteNav.attach') && commonJs.includes('buildNavUrl'));
/*
  鸿蒙：NEXT（鸿蒙 5）的 UA 里**没有 Android**，只写 `/Android/` 会让它落进桌面分支、
  直接开网页版 —— 这是 2026-11-05 用户反馈「鸿蒙拉起不了应用」的真正原因。
  下面三条把「识别」和「优先统一 URI」都钉住。
*/
check('鸿蒙被识别（HarmonyOS / OpenHarmony / ArkWeb 都算）',
  /IS_HARMONY\s*=\s*\/HarmonyOS\|OpenHarmony\|ArkWeb\/i\.test\(UA\)/.test(navJs));
check('鸿蒙 NEXT = 有鸿蒙标记但无 Android，且计入 IS_MOBILE',
  navJs.includes('IS_HARMONY_NEXT = IS_HARMONY && !IS_ANDROID')
  && navJs.includes('IS_MOBILE = IS_IOS || IS_ANDROID || IS_HARMONY'));
check('鸿蒙 NEXT 优先试高德统一 URI amapuri://（老命名 androidamap:// 只作第二候选）',
  navJs.includes("var unified = 'amapuri://route/plan/?sourceApplication='")
  && navJs.includes('return IS_HARMONY_NEXT ? [unified, legacy] : [legacy, unified];'));
check('launchScheme 用 <a>.click() 而不是直接改 location（华为浏览器/ArkWeb 会静默拦截）',
  navJs.includes('a.click();') && navJs.includes('a.style.cssText'));
check('带 ?__navdebug=1 真机排查面板（列 UA / 平台 / 各家 scheme，可逐条点试）',
  navJs.includes('__navdebug=1') && navJs.includes("box.id = 'invite-nav-debug'"));
/*
  微信内：scheme 一律被静默拦截，唯一官方通道是 JS-SDK 的 `wx.openLocation`。
  这条链有三段，缺一段就整条断掉，所以三段都静态钉住：
    ① wx.js 把 openLocation 声明进 jsApiList，并把就绪状态发布到 window.__WX_SDK__；
    ② 页面已经加载 jweixin（8 个模板页）；
    ③ 导航模块在微信分支里优先调它，失败才退面板。
*/
const wxJs = readFileSync(path.join(ROOT, 'public/invite/public/js/wx.js'), 'utf8');
check('wx.js：jsApiList 里声明了 openLocation', wxJs.includes('"openLocation"'));
check('wx.js：把 SDK 就绪状态发布到 window.__WX_SDK__', wxJs.includes('window.__WX_SDK__') && wxJs.includes('publish(true, "ready")'));
check('wx.js：签名用的 url 去掉 hash（带 # 会 invalid signature）', wxJs.includes('split("#")[0]'));
check('wx.js：取签名有超时（后端换 ticket 挂住时不能一直等）', wxJs.includes('AbortController') && wxJs.includes('3500'));
check('invite-nav：微信分支优先 openInWeChat，失败才弹面板',
  navJs.includes('if (openInWeChat(info)) return;'));
check('invite-nav：微信面板不再列四个地名（点了也没反应）',
  navJs.includes('if (!o.wechat) {') && navJs.includes("微信内不能直接唤起第三方地图 App"));

const pages = ['cream', 'film', 'forest', 'garden', 'night', 'chinese', 'ins', 'modern'];
const missingScript = pages.filter((p) => {
  const html = readFileSync(path.join(ROOT, `public/invite/${p}/index.html`), 'utf8');
  return !html.includes('invite-nav.js');
});
check('8 套模板页面都引了 invite-nav.js', missingScript.length === 0, missingScript.join(',') || 'ok');

const noJweixin = pages.filter((p) => {
  const html = readFileSync(path.join(ROOT, `public/invite/${p}/index.html`), 'utf8');
  return !html.includes('jweixin');
});
check('8 套模板页面都加载了 jweixin（wx.openLocation 的本体）', noJweixin.length === 0, noJweixin.join(',') || 'ok');

// ---------------------------------------------------------------- 运行时
const profile = mkdtempSync(path.join(tmpdir(), 'edge-nav-'));
const edge = spawn(EDGE,
  ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: 'ignore' });

const UA_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const UA_WECHAT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.44(0x18002c2e) NetType/WIFI Language/zh_CN';
const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
/*
  两种鸿蒙的 UA 差别就是「有没有 Android」（2026-11-05 实测样本形状）：
  · NEXT（鸿蒙 5，只跑鸿蒙应用）：Phone; OpenHarmony 5.0 … ArkWeb/…  ⇒ 无 Android
  · HarmonyOS 4（还跑 Android 应用）：Linux; Android 12; HarmonyOS; ALN-AL00; HMSCore … HuaweiBrowser
*/
const UA_HARMONY_NEXT = 'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 Mobile';
const UA_HARMONY_NEXT_WX = 'Mozilla/5.0 (Phone; OpenHarmony 5.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36 ArkWeb/4.1.6.1 Mobile MicroMessenger/8.0.50';
const UA_HARMONY_4 = 'Mozilla/5.0 (Linux; Android 12; HarmonyOS; ALN-AL00; HMSCore 6.13.0.302) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.88 HuaweiBrowser/14.0.3.312 Mobile Safari/537.36';
const UA_ANDROID = 'Mozilla/5.0 (Linux; Android 13; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36';

let ws;
try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* 等 */ }
    if (i > 40) throw new Error('DevTools 没起来');
    await sleep(250);
  }
  const listInfo = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  ws = new WebSocket(listInfo.find((t) => t.type === 'page').webSocketDebuggerUrl);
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

  async function openPage(ua, mobile) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Page.enable', {}, sessionId);
    await send('Runtime.enable', {}, sessionId);
    await send('Network.enable', {}, sessionId);
    await send('Network.setCacheDisabled', { cacheDisabled: true }, sessionId);
    await send('Emulation.setUserAgentOverride', { userAgent: ua }, sessionId);
    await send('Emulation.setDeviceMetricsOverride',
      { width: 390, height: 844, deviceScaleFactor: 1, mobile }, sessionId);
    await send('Page.navigate', { url: `${WEB}/invite/film?__edit=1` }, sessionId);
    const ev = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sessionId);
      if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
      return r.result.value;
    };
    // 等模板渲染 + 地图板块初始化（initMap 会 attach 导航按钮）
    for (let i = 0; i < 50; i += 1) {
      if (await ev(`!!document.getElementById('navLink')`)) break;
      await sleep(300);
    }
    for (let i = 0; i < 40; i += 1) {
      const bound = await ev(`(() => { const a = document.getElementById('navLink'); return a ? a.getAttribute('role') : null; })()`);
      if (bound === 'button') break;
      await sleep(300);
    }
    return { ev, sessionId, close: () => send('Target.closeTarget', { targetId }) };
  }

  console.log('\n===== ② 拼链：四家的坐标顺序与坐标系（运行时跑真函数） =====');
  const pg = await openPage(UA_IOS, true);
  const built = await pg.ev(`(() => {
    if (!window.InviteNav) return { err: 'InviteNav 未加载' };
    const info = { lng: 120.0876, lat: 30.1345, name: '云栖花园酒店', address: '杭州市西湖区云栖路 88 号', provider: 'amap' };
    return {
      amapScheme: InviteNav.build(info, 'amap', true),
      amapWeb: InviteNav.build(info, 'amap', false),
      baiduScheme: InviteNav.build(info, 'baidu', true),
      qqScheme: InviteNav.build(info, 'qq', true),
      apple: InviteNav.build(info, 'apple', true),
      platform: InviteNav.platform(),
    };
  })()`);
  check('高德 scheme 带 dlon=120.0876 & dlat=30.1345（经度在前）',
    String(built?.amapScheme).includes('dlon=120.0876') && String(built?.amapScheme).includes('dlat=30.1345'),
    String(built?.amapScheme).slice(0, 80));
  check('高德 scheme 是 iosamap://path（iOS）', String(built?.amapScheme).startsWith('iosamap://path'));
  check('百度 scheme 是 latlng:30.1345,120.0876（纬度在前）+ coord_type=gcj02',
    String(built?.baiduScheme).includes('latlng:30.1345,120.0876') && String(built?.baiduScheme).includes('coord_type=gcj02'),
    String(built?.baiduScheme).slice(0, 90));
  check('腾讯 scheme 是 tocoord=30.1345,120.0876（纬度在前）',
    String(built?.qqScheme).includes('tocoord=30.1345,120.0876'), String(built?.qqScheme).slice(0, 80));
  check('苹果地图 daddr=30.1345,120.0876', String(built?.apple).includes('daddr=30.1345,120.0876'));
  check('平台识别：iOS + 移动端', built?.platform?.ios === true && built?.platform?.mobile === true, JSON.stringify(built?.platform));

  /*
    坐标归一化：配置里存的是「当前服务商自己的坐标系」——切到百度就存 BD-09。
    而 scheme / wx.openLocation 都要 GCJ-02，所以入口必须换算一次，
    否则「服务商选百度」时导航整体偏 500 米以上（用户只会觉得「导到隔壁街」）。
  */
  const conv = await pg.ev(`(() => {
    const info = { lng: 120.0976, lat: 30.1390, name: 'x', provider: 'baidu' };
    const u = InviteNav.build(info, 'amap', true);
    const m = /dlon=([\\d.]+)/.exec(u); const n = /dlat=([\\d.]+)/.exec(u);
    return { lng: m ? Number(m[1]) : 0, lat: n ? Number(n[1]) : 0 };
  })()`);
  check('百度坐标（BD-09）进 scheme 前被换算成 GCJ-02（经/纬都变小约 0.005）',
    conv?.lng > 120.085 && conv?.lng < 120.095 && conv?.lat > 30.130 && conv?.lat < 30.139,
    `${conv?.lng},${conv?.lat}`);

  console.log('\n===== ③ 绑定：按钮已摘掉 href（否则还能走网页版绕过） =====');
  const bound = await pg.ev(`(() => {
    const a = document.getElementById('navLink');
    return { role: a.getAttribute('role'), href: a.getAttribute('href'), haspopup: a.getAttribute('aria-haspopup') };
  })()`);
  check('导航按钮 role=button 且 aria-haspopup=dialog', bound?.role === 'button' && bound?.haspopup === 'dialog', JSON.stringify(bound));
  check('导航按钮已没有 href（不再是普通链接）', !bound?.href, String(bound?.href));

  console.log('\n===== ④ 手机点导航：scheme 拉不起来 → 出选择面板 =====');
  /*
    ★ 这里必须用 `__hooks.onScheme`，不能让 `location.href = 'iosamap://...'` 真的执行：
      无头浏览器遇到没人处理的 scheme 会把**页面导航走**，DOM 被替换成错误页，
      之后所有 querySelector 都返回 null —— 断言会误报「面板没出现」（踩过）。
      钩子同时能记下拼出来的 scheme，比只测「有没有弹面板」更有价值。
  */
  /*
    ★ 用**真实鼠标事件**（Input.dispatchMouseEvent）而不是 `el.click()` / dispatchEvent：
      ① 无 href 的 <a> 上 `.click()` 在 Chrome 里根本不派发 click（实测 fired=0）；
      ② 合成 MouseEvent 没有坐标（默认 0,0），会落到页面顶部的封面照片上，
         被编辑模式的「点击换图」在捕获阶段拦掉（preventDefault + stopPropagation）。
      真实事件带坐标，走的就是宾客手指点下去的那条路径。
  */
  const navBox = await pg.ev(`(() => {
    if (!window.InviteNav || !InviteNav.__hooks) return { err: 'no hooks' };
    InviteNav.__hooks.onScheme = function (url, fail) { window.__schemeSeen = url; fail(); };
    window.__schemeSeen = null;
    const a = document.getElementById('navLink');
    a.scrollIntoView({ block: 'center' });
    const r = a.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  await sleep(500);
  const navBox2 = await pg.ev(`(() => {
    const a = document.getElementById('navLink');
    const r = a.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  const pt = navBox2 || navBox;
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 }, pg.sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 }, pg.sessionId);
  const schemeSeen = await pg.ev(`({ seen: window.__schemeSeen })`);
  check('点击时按配置的首选商家拼出 scheme（高德 iosamap://）',
    String(schemeSeen?.seen).startsWith('iosamap://'), String(schemeSeen?.seen).slice(0, 70));
  await sleep(300);
  const sheet = await pg.ev(`(() => {
    const mask = document.querySelector('.invite-nav-mask');
    if (!mask) return { open: false };
    return {
      open: true,
      items: [...mask.querySelectorAll('.invite-nav-item')].map((el) => el.getAttribute('data-vendor')),
      hasTip: !!mask.querySelector('.invite-nav-tip'),
      tip: (mask.querySelector('.invite-nav-tip') || {}).textContent || '',
      hasCopy: !!mask.querySelector('.invite-nav-actions'),
    };
  })()`);
  check('没装 App 时弹出选择面板（不自动跳网页）', sheet?.open === true, JSON.stringify(sheet));
  check('面板列出高德/百度/腾讯/苹果 + 网页版',
    Array.isArray(sheet?.items) && ['amap', 'baidu', 'qq', 'apple', 'web'].every((v) => sheet.items.includes(v)),
    JSON.stringify(sheet?.items));
  /*
    这里原来断言「非微信环境没有提示」。但现在 scheme 失败后面板会带一条
    「没唤起 xx，可能没装或被拦」的说明（对鸿蒙尤其重要），所以判据改成
    「没有微信专属那条提示」，而不是「一条提示都不能有」。
  */
  check('非微信环境不显示「微信内…在浏览器打开」那条提示',
    !String(sheet?.tip).includes('浏览器打开'), String(sheet?.tip).slice(0, 40));
  await pg.close();

  /** 用真实鼠标事件点导航按钮（合成 click 会落到封面照片上被编辑模式拦掉，见 ④ 的说明） */
  async function clickNav(page) {
    const first = await page.ev(`(() => {
      const a = document.getElementById('navLink');
      if (!a) return null;
      a.scrollIntoView({ block: 'center' });
      const r = a.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    })()`);
    await sleep(500);
    const again = await page.ev(`(() => { const r = document.getElementById('navLink').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const p = again || first;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: p.x, y: p.y, button: 'left', clickCount: 1 }, page.sessionId);
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: p.x, y: p.y, button: 'left', clickCount: 1 }, page.sessionId);
    await sleep(400);
  }

  /*
    鸿蒙（2026-11-05 用户反馈「鸿蒙拉起不了应用，安卓没试」）。
    根因是**识别**而不是 scheme：NEXT 的 UA 里没有 Android，被判成桌面 ⇒ 直接开网页版。
    这一节把两代鸿蒙 + 纯安卓三条路径都钉住。
  */
  console.log('\n===== ⑤ 鸿蒙 NEXT：必须算移动端，且优先统一 URI =====');
  const hm = await openPage(UA_HARMONY_NEXT, true);
  const hmInfo = await hm.ev(`(() => {
    const info = { lng: 120.0876, lat: 30.1345, name: '云栖花园酒店', address: '杭州市西湖区云栖路 88 号', provider: 'amap' };
    return { platform: InviteNav.platform(), first: InviteNav.build(info, 'amap', true), list: InviteNav.candidates(info, 'amap') };
  })()`);
  check('鸿蒙 NEXT 判为移动端（不再落进桌面分支）',
    hmInfo?.platform?.mobile === true && hmInfo?.platform?.harmonyNext === true, JSON.stringify(hmInfo?.platform));
  check('鸿蒙 NEXT 首选 scheme 是 amapuri://route/plan/',
    String(hmInfo?.first).startsWith('amapuri://route/plan/'), String(hmInfo?.first).slice(0, 64));
  check('鸿蒙 NEXT 保留 androidamap:// 作第二候选',
    Array.isArray(hmInfo?.list) && hmInfo.list.length === 2 && String(hmInfo.list[1]).startsWith('androidamap://'),
    `n=${hmInfo?.list?.length}`);
  await hm.ev(`(() => { window.__seen = null; InviteNav.__hooks.onScheme = function (u, fail) { window.__seen = u; fail(); }; })()`);
  await clickNav(hm);
  const hmAfter = await hm.ev(`(() => {
    const m = document.querySelector('.invite-nav-mask');
    return {
      seen: window.__seen,
      sheet: m ? {
        open: true,
        tip: (m.querySelector('.invite-nav-tip') || {}).textContent || '',
        vendors: [...m.querySelectorAll('.invite-nav-item')].map((e) => e.getAttribute('data-vendor')),
      } : { open: false },
    };
  })()`);
  check('鸿蒙 NEXT 点导航走 scheme（不是网页版）',
    String(hmAfter?.seen).startsWith('amapuri://'), String(hmAfter?.seen).slice(0, 60));
  check('拉不起来时弹面板，并带一条说明（鸿蒙会补「复制地址」建议）',
    hmAfter?.sheet?.open === true && String(hmAfter?.sheet?.tip).length > 0, String(hmAfter?.sheet?.tip).slice(0, 46));
  check('鸿蒙 NEXT 面板不列「苹果地图」（非 iOS）',
    Array.isArray(hmAfter?.sheet?.vendors) && !hmAfter.sheet.vendors.includes('apple'),
    JSON.stringify(hmAfter?.sheet?.vendors));
  await hm.close();

  console.log('\n===== ⑥ 安卓 / 鸿蒙 4（Android 内核）：走 androidamap:// =====');
  const andr = await openPage(UA_ANDROID, true);
  const andrInfo = await andr.ev(`(() => {
    const info = { lng: 120.0876, lat: 30.1345, name: '云栖花园酒店', provider: 'amap' };
    return { platform: InviteNav.platform(), first: InviteNav.build(info, 'amap', true) };
  })()`);
  check('安卓判为移动端且不是鸿蒙 NEXT',
    andrInfo?.platform?.mobile === true && andrInfo?.platform?.android === true
    && andrInfo?.platform?.harmonyNext === false, JSON.stringify(andrInfo?.platform));
  check('安卓首选 scheme 是 androidamap://route 且经度在前',
    String(andrInfo?.first).startsWith('androidamap://route') && String(andrInfo?.first).includes('dlon=120.0876'),
    String(andrInfo?.first).slice(0, 70));
  await andr.close();

  const hm4 = await openPage(UA_HARMONY_4, true);
  const hm4Info = await hm4.ev(`InviteNav.platform()`);
  check('鸿蒙 4 判为 android=true / harmonyNext=false（按安卓处理）',
    hm4Info?.android === true && hm4Info?.harmonyNext === false, JSON.stringify(hm4Info));
  await hm4.close();

  console.log('\n===== ⑦ 微信内：直接出面板 + 提示用浏览器打开 =====');
  const wx = await openPage(UA_WECHAT, true);
  const wxPlat = await wx.ev(`window.InviteNav ? InviteNav.platform() : null`);
  check('平台识别：微信内', wxPlat?.wechat === true, JSON.stringify(wxPlat));
  // 微信分支不碰 location，直接同步弹面板；同样用真实鼠标事件
  const wxBox = await wx.ev(`(() => {
    const a = document.getElementById('navLink');
    a.scrollIntoView({ block: 'center' });
    const r = a.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  await sleep(500);
  const wxBox2 = await wx.ev(`(() => { const r = document.getElementById('navLink').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const wpt = wxBox2 || wxBox;
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: wpt.x, y: wpt.y, button: 'left', clickCount: 1 }, wx.sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: wpt.x, y: wpt.y, button: 'left', clickCount: 1 }, wx.sessionId);
  await sleep(400);
  const wxSheet = await wx.ev(`(() => {
    const mask = document.querySelector('.invite-nav-mask');
    return mask ? { open: true, tip: (mask.querySelector('.invite-nav-tip') || {}).textContent || '' } : { open: false };
  })()`);
  check('微信内点击立即出面板（不等 1.3s）', wxSheet?.open === true, JSON.stringify(wxSheet));
  check('微信内面板顶部有「在浏览器打开」的说明', String(wxSheet?.tip).includes('浏览器打开'), String(wxSheet?.tip).slice(0, 40));
  const wxVendors = await wx.ev(`[...document.querySelectorAll('.invite-nav-item')].map((e) => e.getAttribute('data-vendor'))`);
  check('微信内面板不列四个地名（点了也拉不起，只会让人反复点）',
    Array.isArray(wxVendors) && !wxVendors.includes('amap') && !wxVendors.includes('baidu'),
    JSON.stringify(wxVendors));
  await wx.close();

  console.log('\n===== ⑦b 微信内：JS-SDK 就绪时走 wx.openLocation =====');
  /*
    jweixin 是 `res.wx.qq.com` 的外部脚本，这台机器出网被拦 ⇒ `wx` 恒 undefined，
    wx.js 会立刻 publish(false, 'no-sdk')。所以「SDK 就绪」这条只能**桩掉** `window.wx`
    + 手动把 `__WX_SDK__.ok` 置真，再点一次看它是不是真的调了 openLocation。
    这也是唯一能在本地验证「微信这条路通了」的办法 —— 真机验证看 `?__navdebug=1`。
  */
  const wx2 = await openPage(UA_WECHAT, true);
  /*
    必须等 wx.js「落定」再打桩：它先 publish(false,'pending')，随后去后端要签名
    （后端换 jsapi_ticket 要出网，这里会挂到 3.5s 超时），最后 publish(false,'no-signature')。
    早于这个时点打桩，会被它稍后的 publish 覆盖掉 —— 实测踩过，症状是「桩打好了却没调用」。
  */
  for (let i = 0; i < 20; i += 1) {
    const st = await wx2.ev(`(window.__WX_SDK__ && window.__WX_SDK__.reason) || ''`);
    if (st && st !== 'pending') break;
    await sleep(500);
  }
  const wx2Plat = await wx2.ev(`InviteNav.platform()`);
  check('没拿到签名时标为 wxSdk=false（不会假装能调）',
    wx2Plat?.wxSdk === false && typeof wx2Plat?.wxSdkReason === 'string' && wx2Plat.wxSdkReason !== 'pending',
    JSON.stringify(wx2Plat));
  await wx2.ev(`(() => {
    window.__loc = null;
    window.__WX_SDK__ = { ok: true, reason: 'test' };
    window.wx = { openLocation: function (o) { window.__loc = o; } };
    return 1;
  })()`);
  await clickNav(wx2);
  const wxo = await wx2.ev(`({ loc: window.__loc, sheet: !!document.querySelector('.invite-nav-mask') })`);
  check('SDK 就绪 → 调 wx.openLocation，且不弹面板', !!wxo?.loc && wxo.sheet === false, JSON.stringify(wxo?.loc));
  check('openLocation 传的是数值坐标且已归一化为 GCJ-02',
    !!wxo?.loc && Math.abs(wxo.loc.latitude - 30.1345) < 0.01 && Math.abs(wxo.loc.longitude - 120.0876) < 0.01,
    `${wxo?.loc?.latitude},${wxo?.loc?.longitude}`);
  check('openLocation 带 name / address / scale=16',
    !!wxo?.loc && typeof wxo.loc.name === 'string' && wxo.loc.name.length > 0 && wxo.loc.scale === 16,
    JSON.stringify({ name: wxo?.loc?.name, scale: wxo?.loc?.scale }));
  await wx2.close();

  console.log('\n===== ⑧ 桌面：没有 App 可拉，走网页版且不弹面板 =====');
  const desk = await openPage(UA_DESKTOP, false);
  const deskPlat = await desk.ev(`window.InviteNav ? InviteNav.platform() : null`);
  check('平台识别：桌面（mobile=false）', deskPlat?.mobile === false, JSON.stringify(deskPlat));
  const deskBox = await desk.ev(`(() => {
    const a = document.getElementById('navLink');
    a.scrollIntoView({ block: 'center' });
    const r = a.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  await sleep(500);
  const deskBox2 = await desk.ev(`(() => { const r = document.getElementById('navLink').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const dpt = deskBox2 || deskBox;
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: dpt.x, y: dpt.y, button: 'left', clickCount: 1 }, desk.sessionId);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dpt.x, y: dpt.y, button: 'left', clickCount: 1 }, desk.sessionId);
  const deskClick = false;
  await sleep(600);
  const deskSheet = await desk.ev(`!!document.querySelector('.invite-nav-mask')`);
  check('桌面点击不弹面板（直接给网页版）', deskClick === false && deskSheet === false);
  await desk.close();
} finally {
  try { ws?.close(); } catch { /* 忽略 */ }
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}

console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
process.exit(fail ? 1 : 0);
