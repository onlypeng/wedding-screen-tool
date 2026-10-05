/**
 * 大屏声音静音闸口 —— 音乐与视频**共用**的静音判定。
 *
 * <p><b>为什么要有这个模块</b>：大屏上出声的东西会越来越多（背景音乐、推送视频、
 * 将来的提示音 / 掌声 / 走仪式音效……）。如果每个组件各自写一遍
 * {@code muted || masterMute || musicMute || previewMuted || ...}，那么每次新增一个
 * 静音来源就多一处「记得把它算进去」——漏一处就是「明明静音了，它还在响」的现场事故。
 *
 * <p>本模块把「谁来决定静音」收敛成**一个纯函数**：`isGated()`。
 * 所有音源必须、且只需要调用它来算自己的 `muted`。
 * 新增音源时**不需要**改动本文件，只要照常用 `isGated()` 即可自动受总开关管辖
 * （闸口是「默认拦」的：入参漏给某个来源，不等于放行；见下）。
 *
 * <h3>静音的层次</h3>
 * <ul>
 *   <li><b>总开关（masterMute）</b>：管理台「大屏声音」开关，下发给**所有在线大屏**，
 *       关掉 = 全场彻底静音（音乐 + 视频 + 未来的任何音源），不打断播放。</li>
 *   <li><b>音乐静音（musicMute）</b>：**只关背景音乐**，视频照常出声 —— 与总开关
 *       是两个东西。管理台音乐控制台有自己的喇叭按钮，下发给所有大屏。
 *       只有音乐类音源把它并进 {@link isGated}。</li>
 *   <li><b>预览静音（previewMuted）</b>：管理台那个 iframe 的**本机**静音，
 *       只影响操作者自己屏幕里的预览窗，绝不污染现场。</li>
 * </ul>
 * 区别只在「作用范围」：`masterMute` 全场、`musicMute` 只音乐、`previewMuted` 只本机预览。
 * 本地静音（现场应急的 M 键、视频层的点击静音、自动播被浏览器拦下的兜底静音）
 * 是**另一类**，由各组件自己持有，但最终仍要并进 `isGated()` 一起算。
 */

/** 静音来源。任一为真 → 静音。 */
export interface AudioGateSources {
  /**
   * 大屏声音总开关（配置 `screen.masterMute`）。
   * `true` = **全场静音**，音乐/视频/将来的任何音源一律不出声。
   */
  readonly masterMute: boolean;
  /**
   * 背景音乐静音（配置 `screen.musicMute`）。
   *
   * <p>**只有音乐类音源才传它** —— 视频不该因为它被静音（那正是它与
   * `masterMute` 的区别）。它对应音乐控制台那枚独立的喇叭按钮。
   */
  readonly musicMute?: boolean;
  /** 管理台预览静音（`postMessage` 下发，仅本机预览窗）。 */
  readonly previewMuted: boolean;
  /** 本地静音：现场应急（音乐 M 键 / 视频点击静音）。 */
  readonly localMuted?: boolean;
  /**
   * 自动播被浏览器拦下时的兜底静音。
   * 它也是「当前必须静音」的一个来源 —— 漏掉它，操作者这时一调总开关
   * 就会把静音播放的元素解开、被浏览器直接暂停（画面/进度反而断了）。
   */
  readonly autoplayBlocked?: boolean;
  /** 媒体自带的静音（如视频快照里的 `muted`）。 */
  readonly mediaMuted?: boolean;
}

/**
 * 是否应当静音。**所有音源都必须经这里判定**。
 *
 * <p>用 `||` 而不是先收集再判断，是为了让「新增一个来源」的默认行为保持
 * 「多一个静音理由」而不是「多一条放行路径」—— 静音判定天然应当**默认拦**。
 */
export function isGated(sources: AudioGateSources): boolean {
  return Boolean(
    sources.masterMute
      || sources.musicMute
      || sources.previewMuted
      || sources.localMuted
      || sources.autoplayBlocked
      || sources.mediaMuted,
  );
}

/**
 * 供媒体组件直接赋值用：算好的 `muted` 落到元素上。
 *
 * <p>抽出来是为了**统一写法**，顺带避免各组件把 `el.muted = xxx || yyy || ...`
 * 这种表达式抄散在各处（抄散正是漏算的来源）。
 */
export function applyGate(el: HTMLMediaElement | null | undefined, sources: AudioGateSources): void {
  if (!el) return;
  el.muted = isGated(sources);
}
