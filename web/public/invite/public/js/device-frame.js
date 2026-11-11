/**
 * 设备适配壳：**除真机手机外，一律进竖版手机画幅**（frame.html）渲染。
 *
 * 为什么不是「桌面套壳、触屏放行」：
 *   - 邀请函 8 套模板的排版全部按手机竖屏写（100vh 分屏 + 390 宽基准），没有桌面断点；
 *   - 但「触屏 = 手机」这个假设在触屏笔记本（Surface / 触控 MacBook / 触控一体机）上
 *     是错的 —— 它们的 pointer 也是 coarse，屏幕却是横的宽屏，放行后整张邀请函被拉宽、
 *     分屏比例和字号全散（现场用触控本演示时最常见的就是这一类）。
 *   所以判定改成「只有手机才全屏」，其余全部套壳，PC / 平板 / 触屏本看到的都是
 *   与管理台预览完全一致的那一版版式。
 *
 * 放行条件（满足任一即全屏渲染，不套壳）：
 *   ① 手机 UA（iPhone/iPod；Android 且带 Mobile —— Android 平板 UA 不带 Mobile；
 *      HarmonyOS 且带 Mobile）；
 *   ② 视口窄 ≤ 520px（UA 认不出来、但物理上就是手机的小屏浏览器）。
 *   iPad 现在默认发桌面版 UA（Macintosh），会落进套壳分支 —— 这正是「只能手机样式」要的效果。
 *
 * 不套壳的另外两种情况：
 *   - URL 带 __noframe=1（已经在壳里 / 管理台预览 iframe）→ 绝不再套，防无限重定向；
 *   - window.self !== window.top（处于 iframe）→ 视口由外层决定，套壳只会套娃。
 *
 * 必须在 <head> 最早处同步加载：赶在配置路由与页面渲染之前完成跳转，
 * 宾客不会看到宽屏版式闪一下。
 */
(function () {
  'use strict';

  if (/[?&]__noframe=1/.test(location.search)) return;
  try {
    if (window.self !== window.top) return;
  } catch (e) { /* 跨域 iframe 访问 self/top 抛错时同样视为已在框内 */ return; }

  var ua = navigator.userAgent || '';
  var isPhone =
    /iPhone|iPod/i.test(ua) ||
    (/Android/i.test(ua) && /Mobile/i.test(ua)) ||
    (/HarmonyOS/i.test(ua) && /Mobile/i.test(ua));

  var narrow = false;
  try { narrow = window.innerWidth <= 520; } catch (e) { /* 拿不到视口就按非手机处理 */ }

  if (isPhone || narrow) return;

  // 其余设备：带上当前路径与查询参数跳到手机画幅壳
  var src = location.pathname + location.search;
  location.replace('/invite/frame.html?src=' + encodeURIComponent(src));
})();
