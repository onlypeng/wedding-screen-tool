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

/** 当前张的相框尺寸（供 `--frame-w/h` 用）。一格恒定一张，所有屏共用同一个 index。 */
function frameBoxOf(img: HTMLImageElement | undefined): { w: number; h: number } | null {
  if (!img || !img.complete || !img.naturalWidth) return null;
  const w = img.offsetWidth;
  const h = img.offsetHeight;
  return w && h ? { w, h } : null;
}

/**
 * 大屏照片轮播。
 *
 * <p>数据源 `/image/screen-list`（只回元信息，展示走直链 `/image/raw/{id}`）；只轮播
 * `screenEnabled=true` 的照片，一张都没标记时回退全部。12 相框 = 基础 4 + 装饰 8，
 * 切换动画见 {@link EFFECT_FX}。`random` 由服务端走带号 `photo.seq` 推导，
 * 保证多块屏同一帧动画一致。
 *
 * <p>两块屏必须一致的两个点：动画由 `seq` 算（不在客户端 `Math.random()`），
 * 且旧图要走配对的 `lv-*` 出场（否则旧图原地消失）。
 */

/** 显示方式：`contain` 完整显示（默认，不裁） / `face` 智能聚焦（铺满 + 主体定位）。 */
type DisplayMode = 'contain' | 'face';

/** 遮罩：夹在照片层与背景层之间的一层效果，`off` 时整层不装配。 */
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
 * random 模式的入场动画池。随机源是服务端 `photo.seq`，所有屏算出同一个结果；
 * 刻意不含 `fx-fade`（混进来会像「没切换」）。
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
 * 由服务端走带号推导入场动画（纯函数，无随机源）。
 *
 * <p>禁用最近 4 档而不是 1 档：`seq` 步长可能是 2（跳转后再 tick），只比上一档会
 * 连着两张同一个动画。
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

/** 过渡时长：0–2000ms，0 是合法值（立刻切），不能当「没配」回落兜底。 */
const TRANSITION_MS_MIN = 0;
const TRANSITION_MS_MAX = 2000;
const TRANSITION_MS_FALLBACK = 900;

function clampTransitionMs(value: number | undefined): number {
  if (value == null || !Number.isFinite(value)) return TRANSITION_MS_FALLBACK;
  return Math.min(Math.max(Math.round(value), TRANSITION_MS_MIN), TRANSITION_MS_MAX);
}

/** 擦除类：入场那张第一帧就不透明，不参与「按尺寸差收缩重叠」。 */
const COVER_FX = new Set(['fx-reveal', 'fx-iris', 'fx-blinds', 'fx-curtain']);

/** 尺寸差档位区间（宽高比之比）：<1.25 视作一样大，>1.9 视作一大一小，中间线性。 */
const FX_JUMP_MIN_RATIO = 1.25;
const FX_JUMP_MAX_RATIO = 1.9;

/** 首帧就带 0.3~0.4 透明度的几款：延迟期间会露出重影，需要补一层透明帘子。 */
const IN_VISIBLE_FX = new Set(['fx-blur', 'fx-coverflow', 'fx-stack']);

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
   * 「当前张加载完了，请重新量一次相框尺寸」的信号。
   *
   * <p>为什么需要它：图片 `load` **不会**改 `class/style/src` 三个属性，
   * 而下面的测量 effect 只在 `index / template / displayMode` 变化时重跑 ⇒
   * 首图解码完成的那一刻没有任何东西叫它重新量。
   */
  const [measureTick, setMeasureTick] = useState(0);
  /**
   * 是否**并排显示两张**（舞台很宽/很高、单张很窄时）。
   *
   * <p>判定放在量尺寸的那个 effect 里（需要照片的 naturalWidth/Height 与舞台内容盒），
   * 且判据只看「照片宽高比 vs 舞台宽高比」——不看渲染宽度，否则并排之后
   * 占用率变高、又会被判回单张，来回抖。
   */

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

  /**
   * 每张照片的**固有宽高比**（`naturalWidth / naturalHeight`），按 `src` 缓存。
   *
   * <p>只有一个用途：判断「上一张与当前张的**画面尺寸差多少**」，据此决定切换时
   * 两张照片要不要重叠（见下面 `fxJumpT`）。所有 slide 的 `<img>` 都渲染、
   * 也都会加载，顺手在 `onLoad` 记一笔即可，不需要额外请求或测量。
   *
   * <p>查不到（还没解码）时取**中档**而不是「尺寸相同」—— 理由见 `fxJumpT` 里的注释：
   * 猜成「一样大」会退回到重影，猜成「一大一小」只是切换变成先出后进，后者可接受。
   */
  const aspectsRef = useRef<Map<string, number>>(new Map());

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
  /**
   * 「宽屏并排」总开关（图片控制台 →「样式」里可关）。
   *
   * 缺字段按**开**处理：老配置里没有这个键，而并排是用户要的默认行为；
   * 关掉就是永远单张（适合「一张一张慢慢看」的场合）。
   */

  /** 本帧的入场动画类（random 由服务端走带号推导，所有屏一致） */
  const fxClass =
    effect === 'random' ? randomFx(photo?.seq ?? 0) : EFFECT_FX[effect] || 'fx-fade';
  /** 与入场配对的出场动画类（`fx-zoom` → `lv-zoom`） */
  const leaveClass = `lv-${fxClass.slice(3)}`;
  /**
   * 刚被换下的那张（播配对出场动画）。只记下标，动画与当前张天然成对。
   *
   * <p>必须在**渲染期**推算：放进 effect 会晚一次提交，那一帧旧图既没 `active` 也没
   * `leaving`，落到 base 的 `opacity:0` ⇒ 现场闪一下空白。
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
   * 把照片按 contain 缩放后的**布局**尺寸写进 `--frame-w/h`（相框底色要贴着照片）。
   *
   * <p>★ 必须用 `offsetWidth/Height`：`getBoundingClientRect()` 含自身变换，相框是照片的
   * 同层兄弟、会吃同一份变换，再量投影值等于变换应用两次（`fx-cube` 下相框会飞到 5 万 px）。
   * 也不能 `rect.width / scale` 反推 —— 透视投影不是线性缩放。
   */
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    // 动画期间 MutationObserver 会高频触发，合到下一帧统一量一次
    let rafId = 0;
    /**
     * 首图还没解码完时的重试计时器。
     *
     * ★ 为什么必须有它（2026-11-05 实锤「图片在大屏上显示不正常」）：
     * 这个 effect 的依赖是 `index / template / displayMode`，而**首次**跑起来时
     * 照片列表往往还在路上（`images.length === 0`，一个 slide 都没有），或者
     * 首图 `<img>` 已经挂上但还没解码（`offsetWidth === 0`）。两种情况都会让
     * {@link write} 提前 return —— 而此时**没有任何后续触发器**：
     *   · `ResizeObserver` 只 observe `root`，root 是 `inset: 0`，尺寸从不变化；
     *   · `MutationObserver` 只监听 `class/style/src` 三个属性，
     *     图片列表**新增子节点**（childList）不在监听范围内；
     *   · 图片 `load` 完也不会改这三个属性。
     * 于是 `--frame-w/--frame-h` 永远停在空串 ⇒ `.carousel-card-bg` 的
     * `width: calc(0px + 2 * var(--ring))` 算出 **0×0**：金色 / 霓虹 / 复古 /
     * 杂志 / 胶片 / 悬浮投影这六套模板的「相框底色」整块消失，照片看着就是
     * 「裸着浮在星空上」，而代码本身零报错、接口全 200 —— 只能靠实测发现。
     * 表现为**偶发**（快的时候首次就量到了，就正常）。
     */
    let retryId = 0;
    const write = () => {
      rafId = 0;
      const img = root.querySelector<HTMLImageElement>('.carousel-slide.active .carousel-img');
      if (!img) return;
      /*
       * ★ 必须先确认「图真的解码好了」再量。
       *
       * 没解码的 `<img>` **不是 0×0**：`display:block` + `max-width:100%` 会让它按
       * 容器宽度铺开（实测 1600×900）——于是量出来的是**整块舞台**的尺寸，
       * 写进 `--frame-w/h` 后相框底色（gold / neon / vintage / magazine）会变成
       * 一大块盖住整屏的色板。所以判据是 `complete && naturalWidth`，不是 `width > 0`。
       */
      if (!img.complete || !img.naturalWidth) {
        scheduleRetry();
        return;
      }
      // 布局尺寸：不受照片自己的入场 / 出场动画影响（那正是相框不该跟着变的量）
      const box = frameBoxOf(
        root.querySelector<HTMLImageElement>('.carousel-slide.active .carousel-img') ?? undefined,
      );
      if (!box) {
        scheduleRetry();
        return;
      }
      // 只在真的变了才写，避免每帧都触发样式重算
      const next = `${box.w}px`;
      const nextH = `${box.h}px`;
      if (root.style.getPropertyValue('--frame-w') === next
        && root.style.getPropertyValue('--frame-h') === nextH) return;
      root.style.setProperty('--frame-w', next);
      root.style.setProperty('--frame-h', nextH);
    };
    /** 图还没解码：每 120ms 重试一次（最多 ~5s），成功了走下一轮 sync() */
    const scheduleRetry = () => {
      if (retryId) return;
      let tries = 0;
      const retry = () => {
        retryId = 0;
        tries += 1;
        const el = root.querySelector<HTMLImageElement>('.carousel-slide.active .carousel-img');
        if (el && el.complete && el.naturalWidth && el.offsetWidth && el.offsetHeight) {
          sync();
          return;
        }
        if (tries < 40) retryId = window.setTimeout(retry, 120);
      };
      retryId = window.setTimeout(retry, 120);
    };
    const sync = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(write);
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(root);
    // 照片换张（容器尺寸不变）时 ResizeObserver 不会触发，补一个子树的变更监听。
    // ★ `childList: true` 不能省：照片列表是异步到达的，新增 slide 节点只走 childList。
    const mo = new MutationObserver(sync);
    mo.observe(root, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'src'],
    });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (retryId) window.clearTimeout(retryId);
      ro.disconnect();
      mo.disconnect();
    };
  }, [index, template, displayMode, measureTick]);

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
   * 切换节奏：两张差不多大才交叉淡化，一大一小改成「先清场再上片」。
   *
   * <p>相框是内容尺寸，小图切大图时若仍交叉淡化，会出现「小图 0.94 + 大图 0.34」的重影。
   * 重叠量做成尺寸差的函数（`--xf-out-ms` / `--xf-in-delay` / `--xf-in-ms`），总时长不变。
   * 铺满显示与擦除类特技不调整（前者尺寸一样，后者入场即不透明）。
   */
  const fxJumpT = (() => {
    if (!leavingImage || !activeImage || leavingImage.id === activeImage.id) return 0;
    if (displayMode !== 'contain') return 0;
    if (COVER_FX.has(fxClass)) return 0;
    const a1 = aspectsRef.current.get(leavingImage.src);
    const a2 = aspectsRef.current.get(activeImage.src);
    /*
     * 有一张还没解码（刚打开大屏、这张还没轮到下载）⇒ 不知道尺寸差。
     * 这里取一个**偏保守的中档**而不是 0：
     *   猜小了（当成一样大）→ 又变回「小图还亮着」的重影，代价最贵；
     *   猜大了（当成一大一小）→ 只是把切换做成了「先出后进」，观感仍成立。
     * 等这张照片 load 完（onLoad 会 setMeasureTick 触发重渲染），下一帧就会用真实值。
     */
    if (!a1 || !a2) return 0.5;
    const ratio = Math.max(a1, a2) / Math.min(a1, a2);
    return Math.min(1, Math.max(0, (ratio - FX_JUMP_MIN_RATIO) / (FX_JUMP_MAX_RATIO - FX_JUMP_MIN_RATIO)));
  })();
  /** 旧图淡出时长：t=1 时缩到 45%（先清场） */
  const xfOutMs = Math.round(transitionMs * (1 - 0.55 * fxJumpT));
  /** 新图延迟：t=1 时 42%（比旧图结束早一点点，留 ~3% 重叠，避免中间空一帧） */
  const xfInDelay = Math.round(transitionMs * 0.42 * fxJumpT);
  /** 新图时长：补到总时长为止（不把整场切换拉长） */
  const xfInMs = Math.max(1, transitionMs - xfInDelay);
  /**
   * 需要给相框补一层「延迟期全透明」的帘子吗 —— 只有那几款首帧就带 0.3~0.4 透明度的
   * 特效需要（见 IN_VISIBLE_FX）。其余特效首帧 opacity 为 0，延迟期间本来就看不见。
   */
  const xfInVeil = fxJumpT > 0 && IN_VISIBLE_FX.has(fxClass);
  /**
   * 遮罩的「正在淡出」态：只为点停止时不要闪一下。
   *
   * <p>只有停止（`hidden`）走淡出；改配置导致遮罩消失属于配置生效，立即卸载。
   * 用渲染期修正 state，避免 effect 晚一次提交把中间态画出来。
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
      // 本次切换的「尺寸差档位」0~1（0 = 一样大，1 = 一大一小）。排查现场观感时直接读它。
      data-fx-jump={fxJumpT.toFixed(2)}
      // 已知宽高比的张数（< 2 就说明还没解码完，此时按「尺寸相同」处理）
      data-aspects-known={aspectsRef.current.size}
      // 首帧就半透明的那几款特效，在「一大一小」时给相框补一层延迟期全透明的帘子
      data-xf-veil={xfInVeil ? '1' : '0'}
      style={
        {
          '--carousel-ms': `${transitionMs}ms`,
          '--kb-ms': `${clampKbMs(photo?.intervalSec)}ms`,
          // 切换节奏（见 fxJumpT 的说明）：尺寸差越大，旧图越早淡完、新图越晚开始
          '--xf-out-ms': `${xfOutMs}ms`,
          '--xf-in-ms': `${xfInMs}ms`,
          '--xf-in-delay': `${xfInDelay}ms`,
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
                  <div
                    className="carousel-frame"
                    // 并排模式由 JS 判定（舞台很宽/很高 + 单张很窄），CSS 见 globals.css
                  >
                    <span className="carousel-card-bg" aria-hidden="true" />
                    {/* 统一使用原生 <img>（架构要求），关闭 Next 图片优化 */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      className={`carousel-img fill-${displayMode}`}
                      src={image.src}
                      alt={image.filename}
                      draggable={false}
                      decoding="async"
                      /*
                       * 当前张优先下载。
                       *
                       * 25 个 slide 都是 `position:absolute; inset:0`，全部落在视口内 ⇒
                       * 浏览器会把 25 张（现场约 7 MB）**同时**排进队列，当前张排在第 9 位
                       * 时要等前面 8 张先下完。实测「大屏刚打开」有 5~6 秒是只有动态背景、
                       * 没有照片 —— 现场看着就是「图片没出来」。
                       *
                       * 用 `fetchpriority`（小写、走展开传参）而不是 `loading="lazy"`：
                       * 全部在视口内，lazy 不会延后任何一张，只有优先级有用。
                       * React 18.2 还不认 `fetchPriority` 驼峰写法，会报 unknown prop 警告。
                       */
                      {...({ fetchpriority: active ? 'high' : 'low' } as unknown as Record<string, string>)}
                      style={focusStyle}
                      // 焦点百分比 + 检测来源，方便现场排查「为什么裁到了这儿」（回归脚本也读它）
                      data-focus={
                        displayMode === 'face' && insight
                          ? `${insight.x},${insight.y},${insight.via}`
                          : undefined
                      }
                      // 当前张解码完成 → 让相框重新量一次尺寸。
                      // 图片 load 不改 class/style/src，MutationObserver 收不到这个信号。
                      // 顺带把固有宽高比记进表：切换时要按「两张照片的画面尺寸差」决定重叠量
                      // （见 fxJumpT），而那时再去读 naturalWidth 属于跨帧读取，来不及。
                      onLoad={(e) => {
                        const el = e.currentTarget;
                        if (el.naturalWidth && el.naturalHeight) {
                          aspectsRef.current.set(image.src, el.naturalWidth / el.naturalHeight);
                        }
                        setMeasureTick((n) => n + 1);
                      }}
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
