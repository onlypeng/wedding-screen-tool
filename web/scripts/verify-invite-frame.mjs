/**
 * 邀请函「桌面手机壳 + 管理台预览画幅」一致性校验（静态，默认不需要起服务）。
 *
 * 用法：node web/scripts/verify-invite-frame.mjs
 *
 * 这里钉的是**一处改、处处要改**的东西 —— 它们全都不会报错，只会悄悄难看：
 *
 *   ① 桌面套壳判定有两份：静态模板用的 `public/invite/public/js/device-frame.js`
 *      与 classic 页内联的那段（`app/invitation/page.tsx`）。classic 是 React 页，
 *      没有模板的 `<head>`，只能内联一份 —— 于是判定条件一旦单边修改，
 *      表现是「有的布局在电脑上套壳、有的不套」，且只在电脑上才看得见。
 *   ② 画幅比例：管理台预览（`InvitePreviewPane`）与桌面壳（`frame.html`）必须同比例。
 *      两边不一致 ⇒ 编辑时看着对、真机上偏上或偏下（这条踩过：frame.html 为此
 *      特意从 9:16 改成了 390×844）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..');
const read = (rel) => fs.readFileSync(path.join(WEB, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(WEB, rel));

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '\u2713' : '\u2717'} ${name}${extra ? ' \u00b7 ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

// ---------------------------------------------------------------- ① 两份套壳判定
console.log('\n============ ① 桌面套壳：两处判定都要在 ============');
const DEVICE_JS = 'public/invite/public/js/device-frame.js';
const CLASSIC_PAGE = 'src/app/invitation/page.tsx';

check('device-frame.js 存在（静态模板用）', exists(DEVICE_JS));
check('classic 页存在', exists(CLASSIC_PAGE));

const deviceJs = exists(DEVICE_JS) ? read(DEVICE_JS) : '';
const classicPage = exists(CLASSIC_PAGE) ? read(CLASSIC_PAGE) : '';

/**
 * 判定里缺任何一条都会真出事：
 *  - `__noframe`：壳内 iframe 会再次跳转 ⇒ 无限重定向，邀请函直接打不开；
 *  - `self !== top`：管理台预览 / 快照壳会被套一层 ⇒ 编辑器里看不到邀请函；
 *  - 触屏 / UA 判定：手机会被套壳 ⇒ 宾客看到的是「壳里的邀请函」。
 */
const MARK_LIST = [
  ['__noframe（防壳内无限重定向）', '__noframe'],
  ['self!==top（iframe 内不套）', 'window.top'],
  // 2026-11-04：判定从「触屏放行」改成「只有手机放行」——
  // 触屏笔记本（Surface / 触控 MacBook）pointer 也是 coarse，但屏幕是横的宽屏，
  // 放行后整张邀请函被拉宽。现在放行条件 = 手机 UA 或视口 ≤ 520px。
  ['窄视口放行（innerWidth <= 520）', 'innerWidth <= 520'],
  ['手机 UA 收紧（Android 须带 Mobile，平板不放行）', '/Mobile/i'],
  ['移动端 UA 判定', 'HarmonyOS'],
  ['跳到 frame.html', '/invite/frame.html'],
];
for (const [label, needle] of MARK_LIST) {
  check(`device-frame.js 有 ${label}`, deviceJs.indexOf(needle) >= 0);
  check(`classic 页有 ${label}`, classicPage.indexOf(needle) >= 0);
}

// ---------------------------------------------------------------- ② 画幅比例一致
console.log('\n============ ② 画幅比例：管理台预览与桌面壳必须同比例 ============');
const PANE = 'src/components/admin/InvitePreviewPane.tsx';
const FRAME_HTML = 'public/invite/frame.html';

check('InvitePreviewPane 存在', exists(PANE));
check('frame.html 存在（桌面壳）', exists(FRAME_HTML));

const pane = exists(PANE) ? read(PANE) : '';
const frameHtml = exists(FRAME_HTML) ? read(FRAME_HTML) : '';

/** 从源码里抠出 390 / 844 这两个数（写法可能带空格，用宽松匹配） */
const RATIO_RE = /390\s*\/\s*844/;
check('管理台预览用 390/844', RATIO_RE.test(pane), 'FRAME_RATIO');
check('桌面壳用 390/844', RATIO_RE.test(frameHtml), 'aspect-ratio');

check(
  '桌面壳是居中的（flex + center）',
  /display:\s*flex/.test(frameHtml) && /justify-content:\s*center/.test(frameHtml)
);
check(
  '桌面壳高度受视口约束（不会超出一屏）',
  /min\(/.test(frameHtml) && /100vh/.test(frameHtml)
);

// ---------------------------------------------------------------- ③ 可选：真实页面
console.log('\n============ ③ 真实页面（可选：拿得到前端才算） ============');
const WEB_BASE = process.env.WEB_BASE || 'http://127.0.0.1:3000';

void (async () => {
  let html = null;
  try {
    const res = await fetch(`${WEB_BASE}/invitation`, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0)' } });
    html = await res.text();
  } catch {
    // 前端没起就跳过：静态部分已经全部校验过了
  }
  if (html == null) {
    console.log(`  - 跳过（拿不到 ${WEB_BASE}）`);
  } else {
    /*
      套壳有两条实现，`/invitation` 走哪条取决于后台选的布局：
        · layout = classic  → React 页内联 DESKTOP_FRAME_BOOT，字面写着 /invite/frame.html
        · 其余              → 307 到静态模板 /invite/<layout>/，由 device-frame.js 负责跳转
                              （fetch 默认跟重定向，所以这里拿到的是模板的 HTML）

      只认第一种会在「站点选了别的布局」时长期假红 —— 那时 classic 页根本不渲染，
      而假红久了这条检查就会被当噪音删掉。两条都算通过，都没踩到才报错。
    */
    const inline = html.indexOf('/invite/frame.html') >= 0;
    const viaScript = /device-frame\.js/.test(html);
    check('/invitation 桌面会被套壳（内联脚本或 device-frame.js）', inline || viaScript,
      inline ? 'classic 内联' : (viaScript ? '静态模板引 device-frame.js' : '两条都没有'));
  }

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
  process.exitCode = fail === 0 ? 0 : 1;
})();
