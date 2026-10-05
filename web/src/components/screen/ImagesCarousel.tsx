'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { api } from '@/lib/request';
import { mediaUrl } from '@/lib/publicConfig';
import { subscribe } from '@/lib/ws';
import { useScreenOffline } from '@/lib/connectivity';
import { imageInsight, peekInsight } from '@/lib/smartFocus';
import type { FocusInsight } from '@/lib/smartFocus';
import { WS_CODE } from '@/types/api';
import type {
  ImageItem,
  ImageMetaItem,
  PublicScreen,
  ScreenSnapshotPhoto,
} from '@/types/models';

/**
 * 大屏照片轮播（PORT-SC-2 + 一期 SC1-FE-3，等价升级 screen/components/Images.vue）。
 *
 * 与主仓库的差异（零新增依赖的约束下用原生 CSS 重实现）：
 * - 数据源：`/image/screen-list`（公开、无 Token、**只回元信息**）；**只轮播「进大屏照片墙」的图片**
 *   （`screenEnabled=true`；若一张都没标记则回退到全部，绝不打白大屏）；
 *   展示地址用直链 `/image/raw/{id}`（P3-09），旧服务端 `/image/screen-list` 不存在时
 *   回退 `/image/list` 并沿用它的 Base64 兜底；
 * - **12 相框**（原「模板」）：基础 4（full / frame / polaroid / kenburns）+ 装饰 8
 *   （film / magazine / shadow / gold / neon / vintage / heart / circle）；
 * - 切换动画：见 {@link EFFECT_FX}（fade/slide/cube/flip/coverflow + 二期新增 6 种 + random）；
 *   `random` = **每张图片各自随机**（由服务端走带号推导，两块屏一致），非「每组一个」；
 * - **显示方式**（原「照片填充」）：智能聚焦（铺满 + 主体/人脸定位）/ 完整显示（不裁剪）；
 * - **遮罩**（照片与背景之间那一层）：关闭 / 纯色 / 磨砂玻璃 / 图片主色渐变 / 照片模糊 /
 *   镜像反射 / 平铺马赛克，带透明度；
 * - **一期新增**：应用 `transitionMs`（0–2000ms）；自动轮播由服务端推进（快照）。
 *
 * <h3>为什么默认不裁照片</h3>
 * 旧的 `fit=cover` 走 `object-fit: cover`，横向铺满的同时把上下（或左右）切掉——
 * 合影切头、竖构图婚照切得只剩一条，现场反馈最直接。因此「完整显示」是默认：
 * 前景 `object-fit: contain`，四周留出的地方交给**遮罩层**（照片与背景之间）与动态背景；
 * 旧配置里残留的 `auto` / `blur` / `cover` 等值都归到「完整显示」。要铺满才显式选
 * 「智能聚焦」——它会先做一次主体 / 人脸定位，把裁切窗口挪到人身上（见 {@link smartFocus}）。
 *
 * <h3>两块屏的「出场动画」必须一致</h3>
 * `random` 以前是**每块屏各自 `Math.random()`** 挑一个入场动画——同一帧两块屏大概率挑到
 * 两个不同的动画，现场看起来就是「这边缩放、那边翻转」。而且它是写在 `useEffect` 里的，
 * 动画类比 `active` 类晚一个 commit 才落到 DOM 上，起播时刻也各不相同。
 *
 * 现在动画由**服务端走带号 `photo.seq` 决定**：`seq` 是权威快照里的值，所有屏读到的是同一个
 * 数字，经 {@link randomFx}（纯函数、无随机源）算出同一个动画，且直接在渲染期算出类名、
 * 与 `active` 同一次提交生效。既逐帧一致，也不再有「晚一拍」的错位。
 *
 * <h3>入场 / 出场成对</h3>
 * 以前只有「新图入场」，旧图是靠 `opacity` 过渡硬切没的——滑动类动画会看到旧图原地消失。
 * 现在换张时把上一张标成 `leaving`，与当前张用**同一个动效的配对出场动画**（`lv-*`），
 * 二者时长都由后台「过渡时长」`--carousel-ms` 驱动。
 */

/**
 * 显示方式（原「照片填充」）。
 *
 * <p>只有两种：
 * <ul>
 *   <li>{@code contain} **完整显示**：前景 `object-fit: contain`，**一个像素都不裁**，
 *       四周留出的地方交给遮罩层与动态背景；</li>
 *   <li>{@code face} **智能聚焦**：前景 `object-fit: cover` 铺满整屏，会裁边——但先做一次
 *       主体 / 人脸检测，把裁切窗口挪到主体上（见 {@link smartFocus}），铺满又不丢人。</li>
 * </ul>
 *
 * <p>历史值（`auto` / `blur` / `cover` / `gradient` / `mirror` / `tiled` / `solid` / `crop`）
 * 由 {@link decideDisplay} 归一：`crop` 归 `face`（没人脸时就是居中裁，行为等价），
 * 其余一律归 `contain`。当年无条件 `cover` 会横竖切掉合影边缘，所以默认绝不裁切。
 */
type DisplayMode = 'contain' | 'face';

/**
 * 遮罩：夹在照片层与背景层之间的一层效果（原来的「铺底」）。
 *
 * <p>`off` 时整层不装配（连一次解码都省掉）；其余效果铺在照片后面，
 * 强度由 `maskOpacity` 控制，动态背景按需透出来。
 */
type MaskKind = 'off' | 'solid' | 'frost' | 'gradient' | 'blur' | 'mirror' | 'tile';

const MASK_KINDS: readonly MaskKind[] = ['off', 'solid', 'frost', 'gradient', 'blur', 'mirror', 'tile'];

interface SlideImage {
  id: number;
  filename: string;
  /** 当前实际使用的地址（直链，失败后回退 Base64） */
  src: string;
  /** Base64 兜底地址（元信息接口不含 Base64 时为空串，即无兜底） */
  fallback: string;
}

/**
 * random 模式可选的入场动画池（样式见 globals.css）。
 *
 * <p>语义是「**每张图片各自随机**」：随机源是服务端走带号 `photo.seq`，
 * 每换一张 seq +1 → 就换一个动画；而 seq 对所有屏是同一个值，所以现场两块屏
 * 同一帧的动画一致（不会「这边缩放、那边翻转」）。刻意不含 `fx-fade` ——
 * 混进来会让某些张看起来「像没切换」，与「每次切换都看得出变化」的预期不符。
 */
const RANDOM_FX = [
  'fx-zoom',
  'fx-slide-left',
  'fx-slide-right',
  'fx-rot',
  'fx-blur',
  'fx-drop',
  'fx-flip',
  'fx-heart',
  'fx-cube',
  'fx-coverflow',
  'fx-reveal',
  'fx-iris',
  'fx-blinds',
  'fx-curtain',
  'fx-bounce',
  'fx-stack',
] as const;

/**
 * 后台「切换动画」下拉 → 入场动画类。
 *
 * 未列出的值（含历史脏数据）一律回落 `fx-fade`：宁可平淡，也不能算出 `undefined` 类名。
 */
const EFFECT_FX: Record<string, string> = {
  fade: 'fx-fade',
  slide: 'fx-slide-left',
  cube: 'fx-cube',
  flip: 'fx-flip',
  coverflow: 'fx-coverflow',
  // 二期新增
  reveal: 'fx-reveal',
  iris: 'fx-iris',
  blinds: 'fx-blinds',
  curtain: 'fx-curtain',
  bounce: 'fx-bounce',
  stack: 'fx-stack',
};

/**
 * 由「服务端走带号」推导入场动画（**纯函数，无随机源**）。
 *
 * <p>这是「两块屏出场动画不一致」的修复点：入参是权威快照里的 {@code photo.seq}，
 * 所有屏拿到同一个数字 → 算出同一个动画。用一次 32 位整数混合（xorshift + 乘法）
 * 而不是直接 {@code seq % 长度}，是为了让相邻两次切换看起来不像「按顺序轮」。
 *
 * <p><b>为什么禁用最近 4 档而不是只禁上一档</b>：`seq` 的步长并不保证恒为 1
 * （暂停/恢复、跳转、以及 tick 自动推进都会 +1，实测一次 `photo-jump` 之后
 * 又跟了一次 tick 时步长就是 2）。只和 {@code seq-1} 比对时，步长为 2 就会漏掉
 * 「上一张真正用过的那个动画」，于是出现连着两张一样——现场看着像「随机没生效」。
 * 把 {@code seq-1..4} 的映射全部列为禁用、取其后的第一个空位，步长 1~4 都能兜住；
 * 且它仍然是 {@code seq} 的纯函数，各屏算出来完全一致。
 */
const RANDOM_FX_BAN_DEPTH = 4;

function randomFx(seq: number): string {
  const mix = (n: number): number => {
    // lowbias32 终混器：把递增的 seq 打散成看不出规律的下标
    let h = (n + 0x9e3779b9) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
    // 末尾必须 >>>0：JS 的 ^ 返回**带符号** int32，直接取模会拿到负下标（实测会算出 undefined 类名）
    h = (h ^ (h >>> 16)) >>> 0;
    return h % RANDOM_FX.length;
  };
  const banned = new Set<number>();
  for (let back = 1; back <= RANDOM_FX_BAN_DEPTH; back += 1) banned.add(mix(seq - back));
  let idx = mix(seq);
  // 池子有 16 个、最多禁 4 个，一定找得到空位
  for (let step = 0; step < RANDOM_FX.length && banned.has(idx); step += 1) {
    idx = (idx + 1) % RANDOM_FX.length;
  }
  return RANDOM_FX[idx];
}

/**
 * 过渡时长兜底与夹取区间（docs/08 §4.1：大屏端夹 **0–2000ms**）。
 *
 * <p>下限是 0：现场要「立刻切」时不想要过渡，就不该被迫留一段拖影。
 * 注意 0 是**合法值**，不能被 `!value` 当成「没配」而回落到兜底。
 */
const TRANSITION_MS_MIN = 0;
const TRANSITION_MS_MAX = 2000;
const TRANSITION_MS_FALLBACK = 900;

function clampTransitionMs(value: number | undefined): number {
  if (value == null || !Number.isFinite(value)) return TRANSITION_MS_FALLBACK;
  return Math.min(Math.max(Math.round(value), TRANSITION_MS_MIN), TRANSITION_MS_MAX);
}

/** 遮罩不透明度兜底与夹取区间（%）—— 与 `screenConsole.clampMaskOpacity` 同口径 */
const MASK_OPACITY_FALLBACK = 60;

function clampMaskOpacity(value: number | undefined): number {
  if (value == null || !Number.isFinite(value)) return MASK_OPACITY_FALLBACK;
  return Math.min(Math.max(Math.round(value), 0), 100);
}

/** 缓慢推近（kenburns）时长：跟着停留时长走，夹在 4~30 秒 */
const KB_MS_MIN = 4000;
const KB_MS_MAX = 30000;

function clampKbMs(intervalSec: number | undefined): number {
  const ms = (intervalSec && intervalSec > 0 ? intervalSec : 8) * 1000;
  return Math.min(Math.max(Math.round(ms), KB_MS_MIN), KB_MS_MAX);
}

/**
 * 后台「显示方式」下拉值 → 前景显示方式。
 *
 * `face` / `smart` / `focus` / `crop` 都归到 face（智能聚焦；识别不出主体时等价于居中裁）；
 * 其余（`contain` 与历史值 `auto` / `blur` / `cover` / `gradient` / `mirror` / `tiled` / `solid`）
 * 一律归 `contain`（完整显示、不裁切）—— 当年的「铺底效果」已搬到遮罩层。
 */
function decideDisplay(mode: string): DisplayMode {
  switch (mode) {
    case 'face':
    case 'smart':
    case 'focus':
    case 'crop':
      return 'face';
    default:
      return 'contain';
  }
}

/** 后台「遮罩」下拉值 → 遮罩效果；未知 / 脏数据回落 `blur`（等价改造前的模糊铺底） */
function normalizeMask(value: string | undefined): MaskKind {
  return MASK_KINDS.includes(value as MaskKind) ? (value as MaskKind) : 'blur';
}

/**
 * 合法模板（与后台「图片样式」下拉一一对应）。
 *
 * 未知值 / 脏数据一律回落 `full`：模板值直接进类名 `tpl-{value}`，
 * 若拼出一个不存在的模板，那张照片会拿不到任何模板样式（既不铺底也没装饰），
 * 现场看上去就是「这张图怎么裸着」。宁可退化成全屏，也不要出现无样式的空档。
 */
const TEMPLATES = [
  'full',
  'frame',
  'polaroid',
  'kenburns',
  'film',
  'magazine',
  'shadow',
  'gold',
  'neon',
  'vintage',
  'heart',
  'circle',
] as const;

function normalizeTemplate(value: string | undefined): string {
  return (TEMPLATES as readonly string[]).includes(value ?? '')
    ? (value as string)
    : 'full';
}

/**
 * 遮罩是否需要装配。
 *
 * <p>三条排除（前两条是后台的联动口径，这里**硬判**一道，旧配置也不会露出遮罩）：
 * <ul>
 *   <li>`off`：用户主动关掉；</li>
 *   <li>`face`**铺满**：照片铺满整屏，遮罩会被整块盖住；</li>
 *   <li>`full`**全屏相框**：卡片本身就占满整屏，遮罩没有可见空间。</li>
 * </ul>
 */
function needsMask(mask: MaskKind, display: DisplayMode, template: string): boolean {
  return mask !== 'off' && display !== 'face' && template !== 'full';
}

interface ImagesCarouselProps {
  /** 大屏展示配置（来自 /config/public 的 screen 段） */
  display: PublicScreen | null;
  /**
   * 权威照片墙进度（来自快照）。
   *
   * **谁在第几张由服务端决定**——本组件不再自己 `setInterval` 翻页。
   * 本地计时正是「现场大屏与控制台预览窗不同步」的根因：两个实例的计时器起点不同、
   * 暂停/跳转历史不同，当前张就永久错开。现在所有屏渲染同一个 {@code index}，天然一致。
   *
   * null = 尚未拿到快照，按第 0 张静止渲染。
   */
  photo: ScreenSnapshotPhoto | null;
  /**
   * 视频占屏期间「照片让位」（二期 SC2-FE-1）：为 true 时整层隐去并暂停自动轮播。
   * DOM 装配 + 布局层处理（`photo-yield` 类），不动数据。
   */
  yielded?: boolean;
  /** 照片列表就绪时上报地址列表（父页据此做资源预取缓存，三期 SC3-FE-1） */
  onImagesChange?: (urls: string[]) => void;
}

export default function ImagesCarousel({
  display,
  photo,
  yielded = false,
  onImagesChange,
}: ImagesCarouselProps) {
  const [images, setImages] = useState<SlideImage[]>([]);
  /**
   * 当前张 / 暂停态：全部来自权威快照，本地不持有。
   *
   * 末位夹取是**安全网**：服务端按「进大屏照片墙」的集合计数，若本地列表恰好短一张
   * （某张直链与 Base64 都取不到而被剔除），不夹取就会 index 越界、整层空白。
   */
  const index = photo
    ? Math.min(Math.max(0, photo.index), Math.max(0, images.length - 1))
    : 0;
  const paused = Boolean(photo?.paused);
  /**
   * 控制台 ⏹「停止」：整层不显示（`photo-yield` 是视频占屏期间的临时让位，两者来源不同）。
   * 隐藏时连 img 都不装配，现场切到「只放视频 / 清屏讲话」不会有残留解码开销。
   */
  const hidden = Boolean(photo?.hidden);
  /** 连 Base64 兜底都取不到的图片 id（离线占位层的判定依据；成功加载即移除） */
  const [brokenIds, setBrokenIds] = useState<Set<number>>(new Set());
  /**
   * 每张图的「智能聚焦 / 主色」检测结果，按 `src` 缓存。
   *
   * <p>只在真的用得上时才算（显示方式=智能聚焦，或遮罩=图片主色渐变）：一次 112px 的
   * canvas 主体 / 肤色判定，很便宜，但用不到时也没必要白算。key 用 `src` 而非 id ——
   * 同一张图可能有直链与 Base64 两个地址，各算各的互不干扰。
   */
  const [insights, setInsights] = useState<Record<string, FocusInsight>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  /** 离线判定：WS 断连 >5s 或浏览器级 navigator.onLine === false（P2-2） */
  const offline = useScreenOffline();
  /** 上一帧离线态（用于「恢复联网」时重新拉取） */
  const wasOfflineRef = useRef(false);
  /** 当前图片列表（供 handleError 读最新值，避免闭包旧值） */
  const imagesRef = useRef<SlideImage[]>([]);
  imagesRef.current = images;
  const onImagesChangeRef = useRef(onImagesChange);
  onImagesChangeRef.current = onImagesChange;

  const template = normalizeTemplate(display?.template);
  const effect = display?.effect || 'fade';
  // 注意：这里不再读 intervalSeconds —— 翻页节拍归服务端（快照 photo.intervalSec）
  const transitionMs = clampTransitionMs(display?.transitionMs);
  /**
   * 显示方式 / 遮罩都**在渲染期**算，不进 state。
   *
   * 曾经把填充方式存进每张图的状态里，结果后台改配置时（code 2 推送，
   * **不一定**伴随图片列表刷新）大屏端拿到的是旧值，要等下一次列表拉取才生效。
   * 这两项本来就与具体哪张图无关，跟着配置走即可。
   */
  const displayMode = decideDisplay(display?.fit || 'auto');
  /** 遮罩效果 / 强度 / 纯色色值（强度在这里就除以 100，直接当 CSS 不透明度用） */
  const mask = normalizeMask(display?.mask);
  const maskOpacity = clampMaskOpacity(display?.maskOpacity) / 100;
  const maskColor = display?.maskColor || '#101018';
  /** 遮罩要不要装配：关掉、「照片铺满」与「全屏相框」三种情况都不装（与后台联动同一口径） */
  const showMask = needsMask(mask, displayMode, template);

  /** 本帧的入场动画类（random 由服务端走带号推导，所有屏一致） */
  const fxClass =
    effect === 'random' ? randomFx(photo?.seq ?? 0) : EFFECT_FX[effect] || 'fx-fade';
  /** 与入场配对的出场动画类（`fx-zoom` → `lv-zoom`） */
  const leaveClass = `lv-${fxClass.slice(3)}`;

  /**
   * 刚被换下的那张（播配对出场动画）。
   * 只记下标：它用的动画与「当前张正在用的入场动画」天然成对，不必再单独存一份。
   *
   * <h3>为什么必须在**渲染期**推算，不能放进 useEffect</h3>
   * effect 跑在提交之后。于是「index 变了」的那一次提交里 `leavingIndex` 还是旧值 ——
   * 刚被换下的那张既没有 `active`（它已经不是当前张）也没有 `leaving`，按 base 规则
   * 落到 `opacity: 0`；遮罩层的 `is-out` 同样缺席。合起来就是**一帧空白**：
   * 旧照片消失、新照片还没进场、底也缺一块 —— 现场看到的就是「切换时闪一下」。
   * （修掉 slide 级 opacity 过渡之后这帧更明显了：以前那条约 0.9s 的 opacity 过渡
   *   会把它糊过去，现在没有过渡，一秒的破绽都藏不住。）
   *
   * 这里用 React 官方的「渲染期修正 state」写法：在渲染中 setState 会**立刻重算本次渲染**、
   * 不把中间态提交到 DOM，因此「新张 + 旧张」永远在同一次提交里一起就位，没有空档。
   */
  const [leavingIndex, setLeavingIndex] = useState<number | null>(null);
  const [renderedIndex, setRenderedIndex] = useState(index);
  if (renderedIndex !== index) {
    setRenderedIndex(index);
    setLeavingIndex(renderedIndex);
  }
  // 出场动画放完就撤（多留 80ms 保险）。这只是「延迟清理」，与上面那一帧的装配无关。
  useEffect(() => {
    if (leavingIndex == null) return;
    const timer = window.setTimeout(
      () => setLeavingIndex((cur) => (cur === leavingIndex ? null : cur)),
      transitionMs + 80,
    );
    return () => window.clearTimeout(timer);
  }, [leavingIndex, transitionMs]);

  /**
   * 把「照片按 contain 缩放后的实际**布局**尺寸」写进根节点的 `--frame-w/h`。
   *
   * <p>为什么必须由 JS 提供：相框底色层要**紧贴照片**（不能再铺满整块 stage-pad，
   * 那会把动态背景挡住）。可 `contain` 之后照片到底占多大，是浏览器按图片原始
   * 比例算的，CSS 侧表达不出来 —— 三种纯 CSS 写法都试过并失败：
   * 挂卡片上会挤小照片、`max-content` 会退回原始像素、`fit-content` 会让照片溢出。
   *
   * <h3>★ 为什么量 `offsetWidth/Height` 而不是 `getBoundingClientRect()`</h3>
   * `rect` 是**变换后**的外接框 —— 它把照片自己的缩放/旋转/透视投影也算进去了。
   * 相框底色（`.carousel-card-bg`）是照片的**同层兄弟**，会吃到**同一份**父级
   * 动画变换；如果这里再量投影值写进相框尺寸，等于把同一个变换**应用两次**：
   * 实测 `fx-cube` 过渡期间相框宽度会飙到 5 万 px、中心偏离照片 2.6 万 px，
   * 现场看到的就是「框飞出去 / 框和照片完全脱节」。
   *
   * `offsetWidth/Height` 是**布局尺寸**，不含任何 transform —— 正是相框该有的
   * 基准尺寸。本项目所有相框都不占布局（`border-width: 0`，环厚用 `box-shadow`
   * 画，见 globals.css「相框的边框统一改成不占布局的描边」），因此它与「无 transform
   * 时的 rect 尺寸」逐像素相等，切换测量方式不会改变任何模板的视觉。
   *
   * <h3>为什么不能用 `scale` 反推</h3>
   * 试过 `rect.width / scale`：`fx-cube` / `fx-coverflow` 用的是
   * `perspective(...) rotateY(...)`，投影宽度**不是**简单的 scale 关系（近大远小），
   * 反推不出来；只有布局尺寸是干净的。
   *
   * <p>`ResizeObserver` 兼听两件事：窗口/舞台尺寸变化，以及跨模板切换时
   * `--stage-pad` 变化导致的照片尺寸变化。
   */
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    // 动画期间 MutationObserver 会高频触发，合到下一帧统一量一次
    let rafId = 0;
    const write = () => {
      rafId = 0;
      const img = root.querySelector<HTMLElement>('.carousel-slide.active .carousel-img');
      if (!img) return;
      // 布局尺寸：不受照片自己的入场 / 出场动画影响（那正是相框不该跟着变的量）
      const w = img.offsetWidth;
      const h = img.offsetHeight;
      if (!w || !h) return;
      // 只在真的变了才写，避免每帧都触发样式重算
      const next = `${w}px`;
      const nextH = `${h}px`;
      if (root.style.getPropertyValue('--frame-w') === next
        && root.style.getPropertyValue('--frame-h') === nextH) return;
      root.style.setProperty('--frame-w', next);
      root.style.setProperty('--frame-h', nextH);
    };
    const sync = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(write);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(root);
    // 照片换张（容器尺寸不变）时 ResizeObserver 不会触发，补一个子树的变更监听
    const mo = new MutationObserver(sync);
    mo.observe(root, { subtree: true, attributes: true, attributeFilter: ['class', 'style', 'src'] });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro.disconnect();
      mo.disconnect();
    };
  }, [index, template, displayMode]);

  /** 落库一份列表（元信息与整包两条路共用）：换列表、清失败标记、通知父页预取地址 */
  const applyList = useCallback((list: SlideImage[]) => {
    setImages(list);
    // 不在这里纠正下标：当前第几张由服务端快照说了算（列表变短时服务端会自己取模收敛）
    // 列表刷新即重置「取不到」标记（曾失败的地址会在恢复后重新尝试）
    setBrokenIds(new Set());
    // 通知父页照片地址列表（资源预取缓存用）
    onImagesChangeRef.current?.(list.map((item) => item.src));
  }, []);

  const load = useCallback(async () => {
    try {
      // 元信息接口优先：不含 Base64，几 KB 就能让新开的一块屏立刻对齐当前张
      const res = await api.getScreenImageList();
      if (res.code === 200 && Array.isArray(res.data)) {
        const list = pickScreenImages(res.data as ImageMetaItem[]).map((item) => ({
          id: item.id,
          filename: item.filename,
          src: mediaUrl(item.url || `/image/raw/${item.id}`),
          fallback: '',
        }));
        applyList(list);
        return;
      }
    } catch {
      // 落到下面的 /image/list 兜底（旧服务端还没有 /image/screen-list）
    }
    try {
      // 兜底：整包（含 Base64）的老接口，行为与改造前一致
      const res = await api.getImageList();
      if (res.code === 200 && Array.isArray(res.data)) {
        const list = pickScreenImages(res.data as ImageItem[]).map((item) => ({
          id: item.id,
          filename: item.filename,
          src: mediaUrl(`/image/raw/${item.id}`),
          fallback: `data:${item.fileType};base64,${item.fileData}`,
        }));
        applyList(list);
      }
    } catch {
      // 大屏容错：拉取失败保持当前画面，等待 WS code=2 或下次重连
    }
  }, [applyList]);

  useEffect(() => {
    void load();
  }, [load]);

  // 从离线恢复到在线：清掉失败标记并重新拉取，让断网期间取不到的照片自动回来（无需手动刷新）
  useEffect(() => {
    if (offline) {
      wasOfflineRef.current = true;
      return;
    }
    if (wasOfflineRef.current) {
      wasOfflineRef.current = false;
      setBrokenIds(new Set());
      void load();
    }
  }, [offline, load]);

  // WS code=2：图片有更新（也可能只是配置有变），列表内容由拉取结果决定，保持一致即可
  useEffect(
    () =>
      subscribe((message) => {
        if (message.code === WS_CODE.UPDATE_IMG) {
          void load();
        }
      }),
    [load],
  );

  // 这里原本有一段「本地 setInterval 自动翻页」+「code 14 命令改 index」+「翻页后上报 code 9」。
  // 三类逻辑全部删除，原因同一个：它们都建立在「每块屏自己维护当前张」之上，
  // 而正是这一点导致现场大屏与控制台预览窗各走各的（计时起点不同、暂停/跳转历史不同）。
  // 现在改由「大屏服务」推进 index 并广播快照，本组件只负责把 index 画出来。

  const handleError = (id: number) => {
    const target = imagesRef.current.find((img) => img.id === id);
    if (!target) return;
    if (target.fallback && target.src !== target.fallback) {
      // 直链失败：回退到 /image/list 的 Base64（既有兜底，必须保持有效）
      setImages((prev) =>
        prev.map((img) => (img.id === id ? { ...img, src: img.fallback } : img)),
      );
      return;
    }
    // 直链与 Base64 都取不到：记为「取不到」，离线时由占位层接管（单张 404 走上面的兜底，不在此列）
    setBrokenIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  const activeImage = images[index] ?? null;
  /** 刚被换下的那张（独立铺底层的「淡出方」；列表变短时下标会越界，故用 ?? null 兜底） */
  const leavingImage = leavingIndex != null ? images[leavingIndex] ?? null : null;
  /**
   * 遮罩的「正在淡出」态 —— 只为了**点停止时不要闪一下**。
   *
   * <p>停止会把 `.screen-carousel` 整层 `display:none`，遮罩跟着瞬间消失。但照片墙
   * 上有交叉淡变，遮罩又压着背景特效，瞬时卸掉会看到一下突兀的跳变。所以：**点停止**
   * 时**先不卸载**，挂上 `is-closing` 让它按 `bedClose` 淡出，动画结束
   * （`onAnimationEnd`）再真正卸载。淡出时长交给 CSS（`--bed-close-ms`），
   * 这里不重复一份数字。
   *
   * <p>★ 只有**停止（`hidden`）**走淡出。其它让遮罩消失的原因——把遮罩设成「关闭」、
   * 相框切成「全屏」、显示方式切成「铺满（智能聚焦）」——都是**配置变更**，
   * 本来就该立刻生效（用户刚在后台点了选项，等 420ms 才消失反而像卡住）。
   * 而且那几条路径上整层 `.screen-carousel` 并不隐藏，慢慢淡出的旧遮罩会与
   * 新的「无遮罩」画面重叠一段时间，看着更怪。所以它们维持原来的瞬时卸载。
   *
   * <p>为什么用「渲染期修正 state」而不是 `useEffect`：effect 跑在提交**之后**，
   * 那么「停止」那一次提交会带着**旧值**（`closing=false`）渲染 —— 遮罩还在、
   * 还没来得及挂 `is-closing`，中间态就被真的画到屏幕上（这就是以前各种「闪一下」的成因）。
   * 在渲染里直接 `setState` 会立刻重算、不提交中间态。
   *
   * <p>（这段必须写在 `activeImage` / `leavingImage` **之后** —— 它要读这两个值。）
   */
  const bedShouldShow = !hidden && Boolean(activeImage) && showMask;
  /** 只有「因为停止而消失」才淡出；因为改配置（遮罩关闭 / 全屏相框 / 铺满）而消失的，立即卸载 */
  const bedFades = hidden;
  const [bedClosing, setBedClosing] = useState(false);
  /** 淡出动画播完后的真正卸载标记（重新显示时复位） */
  const [bedUnmounted, setBedUnmounted] = useState(false);
  /**
   * 遮罩**最后一次正常显示**时的内容快照（含当时的遮罩类型 / 色值）。
   * 淡出期间照它渲染 —— 否则实时值已经变了（`activeImage` 可能为 null，
   * 也可能已切成下一张），淡出内容会在中途跳一下。
   * 在渲染期赋值（不是 effect）：必须保证「这一次提交」就带上最新快照。
   */
  const bedFrozenRef = useRef<{
    active: SlideImage;
    leaving: SlideImage | null;
    mask: MaskKind;
    maskColor: string;
  } | null>(null);
  if (bedShouldShow && activeImage) {
    bedFrozenRef.current = {
      active: activeImage,
      leaving: leavingImage && leavingImage.id !== activeImage.id ? leavingImage : null,
      mask,
      maskColor,
    };
  }
  const bedFrozen = bedFrozenRef.current;
  /**
   * `bedClosing` 的语义是「遮罩还留着、正在淡出」——只在**停止**这条路径上成立：
   *   - 该显示 → false；
   *   - 不该显示且 `bedFades`（即停止）且**淡出还没播完** → true；
   *   - 不该显示但**不是**停止（改配置），或淡出已经播完 → false（立刻卸载）。
   *
   * `bedUnmounted` 就是「这次淡出播完了」；它由 `onAnimationEnd` 置位。
   * 把 `bedUnmounted` 并进 `wantClosing` 的条件里，就能让「淡完」自然地把 bed 收掉
   * ——否则 `bedClosing` 会一直为 true，遮罩永远挂在 DOM 里。
   * 用渲染期 setState 修正（而非 effect），保证不提交中间态。
   */
  const wantClosing = !bedShouldShow && bedFades && !bedUnmounted;
  if (bedClosing !== wantClosing) {
    setBedClosing(wantClosing);
  }
  if (bedShouldShow && bedUnmounted) setBedUnmounted(false);
  /** 按 src 取焦点 / 主色：算过的直接命中缓存，没算过的用轻量探测 */
  const insightOf = (src: string): FocusInsight | null => insights[src] ?? peekInsight(src);
  const currentBroken = activeImage != null && brokenIds.has(activeImage.id);
  // 离线且当前画面取不到（无照片列表 / 当前张直链与 Base64 都失败）时显示占位层。
  // 「已停止（隐藏）」是操作者主动清屏，不该被断网提示盖回去。
  const showOfflineLayer = !hidden && offline && (images.length === 0 || currentBroken);
  /** 缓慢推近方向：奇偶张反向，连着两张不会都是同一个推法 */
  const kbClass = (photo?.seq ?? 0) % 2 === 0 ? 'kb-in' : 'kb-out';

  /**
   * 需要「焦点 / 主色」时才分析当前这张。
   *
   * 触发条件跟着消费方走：**智能聚焦**要焦点，**图片主色渐变**遮罩要配色；
   * 其余情况（完整显示 + 非渐变遮罩）根本用不到，不必白算一次 canvas。
   * 依赖 `activeImage?.src` 而不是 `activeImage`：同一张图从直链退到 Base64 兜底时
   * 地址变了，焦点得重算。结果进 {@link insights} 后翻页回来直接命中缓存。
   */
  useEffect(() => {
    const src = activeImage?.src;
    if (!src) return;
    if (displayMode !== 'face' && mask !== 'gradient') return;
    if (insights[src]) return;
    let alive = true;
    void imageInsight(src).then((insight) => {
      if (!alive) return;
      setInsights((prev) => (prev[src] ? prev : { ...prev, [src]: insight }));
    });
    return () => {
      alive = false;
    };
  }, [activeImage?.src, displayMode, mask, insights]);

  return (
    <div
      ref={rootRef}
      className={
        `screen-carousel tpl-${template} effect-${effect}` +
        (yielded ? ' photo-yield' : '') +
        // 遮罩正在淡出时先别收起整层：`photo-hidden` 是 `display:none`（瞬时），
        // 它一连上就会把正在淡出的遮罩一起抹掉，`bedClose` 永远看不到。
        // 等淡出动画播完（bedUnmounted 置位）再交给 `photo-hidden` 收起整层。
        (hidden && !(bedClosing && !bedUnmounted) ? ' photo-hidden' : '')
      }
      data-paused={paused ? 'true' : 'false'}
      data-hidden={hidden ? 'true' : 'false'}
      data-yielded={yielded ? 'true' : 'false'}
      data-fx={fxClass}
      style={
        {
          '--carousel-ms': `${transitionMs}ms`,
          '--kb-ms': `${clampKbMs(photo?.intervalSec)}ms`,
        } as unknown as CSSProperties
      }
    >
      {/*
        遮罩层：**照片与背景之间**的那一层（与 slides 平级，不挂进 slide）。

        以前它是每张 slide 的子元素，而切换动画作用在 slide 上 —— 立方体翻转、
        滑入时，整块遮罩跟着一起翻、一起滑，看着像「整张背景在动」；
        杂志 / 胶片这类自带卡片底色的相框还会被它盖掉。

       现在它自己一层，只做「上一张 → 当前张」的交叉淡入淡出（opacity），
       照片该怎么动画就怎么动画，两层互不干扰。强度由后台「遮罩透明度」决定
       （--mask-o）；选「关闭」或照片铺满（智能聚焦）时整层不装配。

       ★ 控制台点 ⏹「停止」时遮罩**跟着关闭**（用户要求）：
       遮罩的意义是「托住正在切换的那张照片」，照片都停了就没有托的意义了；
       而且它是一层铺在照片与背景之间的实色/模糊层，留着会把用户专门选的
       动态背景（极光 / 花瓣…）挡掉。做法不是「突然卸掉」（会闪一下），
       而是加 `is-closing` 让它**淡出**，与进场对称；淡完由 `onAnimationEnd`
       真正卸载。`bedClosing` 的推导见上方注释（渲染期修正，不用 effect）。
       注意：整层 `.screen-carousel` 本来就有 `photo-hidden { display:none }`，
       但那是**瞬时**的 —— 淡出需要一个「还在 DOM 里但即将消失」的中间态，
       所以要单独一层动画，见 globals.css 的 `bedClose`。

       ★ 安装条件 `bedShouldShow || bedClosing`：只有**停止**这条路径会让
       `bedClosing` 为真、从而「该卸载了还先留着」。改配置（遮罩关闭 / 全屏相框 /
       铺满）时 `bedClosing` 保持 false，这里立刻卸载 —— 与原来一致。 */}
      {bedShouldShow || bedClosing ? (
        <div
          className={`carousel-bed${bedClosing ? ' is-closing' : ''}`}
          aria-hidden="true"
          data-mask={mask}
          data-closing={bedClosing ? 'true' : 'false'}
          style={{ '--mask-o': String(maskOpacity) } as unknown as CSSProperties}
          onAnimationEnd={(e) => {
            // 只认自己这层的淡出动画，避免子元素冒泡上来的动画结束事件误触发
            if (e.target === e.currentTarget && bedClosing) setBedUnmounted(true);
          }}
        >
          {bedClosing ? (
            /*
              淡出期间**冻结画面**：这时的 `activeImage` 可能已经是 null（停止）、
              也可能已经换成下一张（关闭遮罩 / 切相框）。继续按实时值渲染会让
              淡出的内容在中途变一下，那就不是「淡出」而是「先跳一下再淡出」——
              正是要避免的效果。所以记下最后一次显示的那一对，照它渲。
            */
            bedFrozen ? (
              <>
                {bedFrozen.leaving && bedFrozen.leaving.id !== bedFrozen.active.id ? (
                  <div className="carousel-bed-item is-out" key={`bed-frozen-out-${bedFrozen.leaving.id}`}>
                    <PhotoMask
                      mask={bedFrozen.mask}
                      src={bedFrozen.leaving.src}
                      insight={insightOf(bedFrozen.leaving.src)}
                      color={bedFrozen.maskColor}
                    />
                  </div>
                ) : null}
                <div className="carousel-bed-item is-in" key={`bed-frozen-in-${bedFrozen.active.id}`}>
                  <PhotoMask
                    mask={bedFrozen.mask}
                    src={bedFrozen.active.src}
                    insight={insightOf(bedFrozen.active.src)}
                    color={bedFrozen.maskColor}
                  />
                </div>
              </>
            ) : null
          ) : activeImage ? (
            <>
              {leavingImage && leavingImage.id !== activeImage.id ? (
                <div className="carousel-bed-item is-out" key={`bed-out-${leavingImage.id}`}>
                  <PhotoMask
                    mask={mask}
                    src={leavingImage.src}
                    insight={insightOf(leavingImage.src)}
                    color={maskColor}
                  />
                </div>
              ) : null}
              <div className="carousel-bed-item is-in" key={`bed-in-${activeImage.id}`}>
                <PhotoMask
                  mask={mask}
                  src={activeImage.src}
                  insight={insightOf(activeImage.src)}
                  color={maskColor}
                />
              </div>
            </>
          ) : null}
        </div>
      ) : null}
      {hidden
        ? null
        : images.map((image, i) => {
            const active = i === index;
            const leaving = !active && i === leavingIndex;
            const classes = ['carousel-slide'];
            if (active) {
              classes.push('active', fxClass);
              if (template === 'kenburns') classes.push(kbClass);
            }
            if (leaving) classes.push('leaving', leaveClass);
            // 这张图自己的焦点 / 主色：翻页回来时上一轮已算过，直接从缓存读（不会先中心再跳）
            const insight = insightOf(image.src);
            const focusStyle =
              displayMode === 'face' && insight
                ? ({
                    '--focus-x': `${insight.x}%`,
                    '--focus-y': `${insight.y}%`,
                  } as unknown as CSSProperties)
                : undefined;
            return (
              <div
                key={image.id}
                className={classes.join(' ')}
                data-fill={displayMode}
                data-template={template}
              >
                {/* 卡片 = 相框：模板底色 / 圆角 / 投影 / 装饰（胶片齿孔、杂志金线）。
                    它跟着照片一起做切换动画 —— 相框本来就该和照片一起走。 */}
                <div className="carousel-card">
                  {/* .carousel-frame = 「相框」本体，**尺寸由照片决定**：
                      它是一条 inline 级（inline-flex）的包裹层，宽高就是照片按
                      contain 缩放后的实际尺寸。底色层就贴在它底下、只比它大一个
                      环厚 —— 于是底色永远紧贴照片，不会在照片左右两侧露出
                      「contain 留白」那一大圈（卡片本身是撑满 stage-pad 的）。
                      相框装饰（胶片齿孔、杂志金线、暗角）也都以它为基准。 */}
                  <div className="carousel-frame">
                    <span className="carousel-card-bg" aria-hidden="true" />
                    {/* 统一使用原生 <img>（架构要求），关闭 Next 图片优化 */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      className={`carousel-img fill-${displayMode}`}
                      src={image.src}
                      alt={image.filename}
                      draggable={false}
                      decoding="async"
                      style={focusStyle}
                      // 焦点百分比 + 检测来源，方便现场排查「为什么裁到了这儿」（回归脚本也读它）
                      data-focus={
                        displayMode === 'face' && insight
                          ? `${insight.x},${insight.y},${insight.via}`
                          : undefined
                      }
                      onError={() => handleError(image.id)}
                    />
                  </div>
                </div>
              </div>
            );
          })}
      {/* 断网占位层（P2-2）：离线且照片取不到时才出现，恢复联网自动撤下。
          直链优先 + Base64 兜底仍有效——这里只在兜底也失败（或照片列表为空）时接管画面。 */}
      {showOfflineLayer ? (
        <div className="carousel-offline" data-testid="carousel-offline">
          <span className="carousel-offline-dot" aria-hidden="true" />
          <span>网络已断开 · 正在重连</span>
        </div>
      ) : null}
    </div>
  );
}

/**
 * 挑出「进大屏照片墙」的照片；一张都没标记则回退到全部（绝不让大屏变黑）。
 *
 * 元信息接口与整包接口的 `screenEnabled` 同名字段，这里统一兼容两种形态。
 */
function pickScreenImages<T extends { screenEnabled?: boolean }>(list: T[]): T[] {
  const marked = list.filter((item) => item.screenEnabled);
  return marked.length ? marked : list;
}

/**
 * 遮罩内容：按后台「遮罩」选项渲染照片与背景之间的那一层。
 *
 * <p>三种来源：
 * <ul>
 *   <li>照片派生（`blur` 模糊 / `mirror` 镜像 / `tile` 平铺）—— 当前这张照片的加工版；</li>
 *   <li>配色派生（`gradient` 主色渐变）—— 用 {@link smartFocus} 算出的照片主色；</li>
 *   <li>与照片无关（`solid` 纯色 / `frost` 磨砂玻璃）。</li>
 * </ul>
 *
 * <p>每个效果都叠一层柔和暗角（`.carousel-veil`），把视线收进照片。
 * 强度统一由父层 `.carousel-bed` 上的 `--mask-o` 控制，这里不再各写各的透明度。
 */
function PhotoMask({
  mask,
  src,
  insight,
  color,
}: {
  mask: MaskKind;
  src: string;
  insight: FocusInsight | null;
  color: string;
}) {
  if (mask === 'blur' || mask === 'mirror') {
    return (
      <>
        <PhotoRaw
          className={mask === 'mirror' ? 'carousel-bg carousel-bg--mirror' : 'carousel-bg'}
          src={src}
        />
        <span className="carousel-veil" aria-hidden="true" />
      </>
    );
  }
  if (mask === 'gradient' || mask === 'solid') {
    return (
      <>
        <span
          className={mask === 'solid' ? 'carousel-grad carousel-grad--solid' : 'carousel-grad'}
          aria-hidden="true"
          style={
            {
              // 纯色用后台指定色；渐变用照片主色（算不出来时退回中性深蓝灰）
              '--fill-c1': mask === 'solid' ? color : insight?.c1 ?? '#232a3d',
              '--fill-c2': insight?.c2 ?? '#0a0d16',
            } as unknown as CSSProperties
          }
        />
        <span className="carousel-veil" aria-hidden="true" />
      </>
    );
  }
  if (mask === 'frost') {
    return (
      <>
        <span className="carousel-frost" aria-hidden="true" />
        <span className="carousel-veil" aria-hidden="true" />
      </>
    );
  }
  if (mask === 'tile') {
    return (
      <>
        <span
          className="carousel-tile"
          aria-hidden="true"
          // 平铺只能靠 background-repeat（<img> 不会自己重复），所以走 div + background-image
          style={{ backgroundImage: `url(${JSON.stringify(src)})` }}
        />
        <span className="carousel-veil" aria-hidden="true" />
      </>
    );
  }
  return null;
}

/** 遮罩用的装饰 <img>：`alt=""` + `aria-hidden`，不进无障碍树、不参与交互 */
function PhotoRaw({ className, src }: { className: string; src: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={className}
      src={src}
      alt=""
      aria-hidden="true"
      draggable={false}
      decoding="async"
    />
  );
}
