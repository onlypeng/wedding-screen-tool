/**
 * 经典分支的「解析期同步加载」脚本块（PORT-IN-1，docs/06 §8.3）。
 *
 * 邀请函的硬约束（§8.2）：/config/public.js 必须在 HTML 解析阶段同步执行，
 * 它同步设置 window.__SITE__，紧随其后的内联脚本才能读到 AK 并用 document.write
 * 注入百度地图主脚本。若改成「客户端 fetch 后再插 script」，百度地图内部基于
 * document.write 的加载会被浏览器拦截 → 白屏。
 *
 * 这里用 Server Component 直出原生 <script>（无 async/defer / 无 next/script），
 * React 18 不提升它，标签会原样落到 SSR HTML 的对应位置；curl /invitation 可验。
 */

// 解析期注入百度地图：AK 从刚就绪的 window.__SITE__ 读；用 '<'+'/script>' 拼结束标签，
// 避免在 HTML 源码里出现字面量 </script> 截断当前内联脚本。
const BMAP_BOOTSTRAP = `(function () {
  try {
    var site = window.__SITE__ || {};
    var ak = (site.map && site.map.ak) || '';
    if (!ak) return; // 未配置 AK：地图区域稍后自行降级提示，不再加载脚本
    var nativeAlert = window.alert;
    window.__mapRefusedReason = '';
    window.alert = function (msg) {
      var text = String(msg || '');
      if (/禁用|未授权|白名单|referer|ak/i.test(text)) {
        window.__mapRefusedReason = text.replace(/https?:\\/\\/\\S+/, '').trim();
        return;
      }
      return nativeAlert.apply(window, arguments);
    };
    document.write('<script src="https://api.map.baidu.com/api?v=2.0&ak='
      + encodeURIComponent(ak) + '"><' + '/script>');
  } catch (e) { /* 解析期注入失败：地图区域会降级 */ }
})();`;

export default function PublicConfigScripts() {
  return (
    <>
      {/* 1) 公开配置：同步、阻塞解析（无 async）——设置 window.__SITE__ 的同时下发 AK */}
      <script src="/config/public.js" />
      {/* 2) 解析期同步 document.write 注入百度地图主脚本（时序紧随配置之后） */}
      <script dangerouslySetInnerHTML={{ __html: BMAP_BOOTSTRAP }} />
      {/* 3) 农历换算：零依赖脚本（PRD P4-03；不引 npm 包，见 docs/06 §12.2） */}
      <script src="/invite/public/js/lunar.js" />
    </>
  );
}
