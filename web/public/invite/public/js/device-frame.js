/**
 * 设备适配壳：桌面（非触屏）打开邀请函时，跳转到手机壳页 frame.html，
 * 由壳内 iframe 以手机视口加载本页 —— 邀请函全部按手机版式渲染，
 * 不会再被拉宽变形。手机 / 平板等触屏设备不受影响，照常全屏打开。
 *
 * 套壳判定：
 *  - URL 带 __noframe=1 → 已经在壳里，绝不再套（防无限重定向）；
 *  - window.self !== window.top → 处于 iframe（管理台实时预览、快照壳）→ 不套；
 *  - 触屏（pointer: coarse）或移动端 UA → 不套。
 *
 * 必须在 <head> 最早处同步加载：赶在配置路由与页面渲染之前完成跳转，
 * 宾客不会看到桌面版式闪一下。
 */
(function () {
  'use strict';

  if (/[?&]__noframe=1/.test(location.search)) return;
  try {
    if (window.self !== window.top) return;
  } catch (e) { /* 跨域 iframe 访问 self/top 抛错时同样视为已在框内 */ return; }

  var isMobileUA = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(navigator.userAgent);
  var isTouch = false;
  try { isTouch = window.matchMedia('(pointer: coarse)').matches; } catch (e) { }

  if (isMobileUA || isTouch) return;

  // 桌面设备：带上当前路径与查询参数跳到手机壳
  var src = location.pathname + location.search;
  location.replace('/invite/frame.html?src=' + encodeURIComponent(src));
})();
