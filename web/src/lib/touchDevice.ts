/**
 * 「这是不是手机（含平板）」—— 只用于**要不要自动播放**这类体验判断。
 *
 * <p>判定用 `(hover: none) and (pointer: coarse)` 为准（iPad 的 UA 现在伪装成 Mac，
 * 光看 UA 会把它判成桌面），UA 只作为不支持 `matchMedia` 时的兜底。
 *
 * <p>★ 只在**客户端事件/副作用**里调用，不要在 render 里算进 props（服务端渲染时
 * 恒为 false，水合前后不一致会让 React 报警，更糟的是 `<video autoPlay>` 已经在
 * 水合前就起播了）。所以「桌面自动播」一律写成 effect 里调 `play()`，
 * 而不是给元素挂 `autoPlay` 属性 —— 手机端也就天然不会播。
 */
export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches) {
      return true;
    }
  } catch {
    // 老浏览器不支持 matchMedia 的媒体特性：落到 UA 判断
  }
  /*
   * UA 兜底要认全鸿蒙：HarmonyOS 3/4 的浏览器 UA 写 `HarmonyOS`，
   * **HarmonyOS NEXT（ArkWeb）常见 `OpenHarmony` + `ArkWeb`**，两者都不带 `Android`
   * —— 只写 `HarmonyOS` 会漏判，于是「手机不自动播」那条判断在鸿蒙上等于没写。
   */
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  return /Android|iPhone|iPad|iPod|Mobile|HarmonyOS|OpenHarmony|ArkWeb/i.test(ua);
}
