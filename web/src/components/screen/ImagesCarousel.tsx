'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, SyntheticEvent } from 'react';
import { api } from '@/lib/request';
import { mediaUrl } from '@/lib/publicConfig';
import { subscribe } from '@/lib/ws';
import { useScreenOffline } from '@/lib/connectivity';
import { WS_CODE } from '@/types/api';
import type { ImageItem, PublicScreen } from '@/types/models';
import type { PhotoCommand } from '@/app/screen/page';

/**
 * 大屏照片轮播（PORT-SC-2 + 一期 SC1-FE-3，等价升级 screen/components/Images.vue）。
 *
 * 与主仓库的差异（零新增依赖的约束下用原生 CSS 重实现）：
 * - 数据源：`/image/list`（公开、无 Token）；**只轮播「进大屏照片墙」的图片**
 *   （`screenEnabled=true`；若一张都没标记则回退到全部，绝不打白大屏）；
 *   展示地址用直链 `/image/raw/{id}`（P3-09），加载失败回退 Base64；
 * - 4 模板：full / frame / polaroid / kenburns（P3-06）；
 * - 切换动画：fade / slide / cube / flip / coverflow + random（P3-07）；
 * - 填充方式：auto（阈值 0.8）/ cover / contain / blur，视口变化重算（P3-08）；
 * - **一期新增**：响应 code 14（pause/resume/jump，手动翻页不受暂停限制）；
 *   应用 `transitionMs`（切换过渡时长）；自动轮播受暂停门控。
 */

type FillMode = 'cover' | 'contain' | 'blur';

interface SlideImage {
  id: number;
  filename: string;
  /** 当前实际使用的地址（直链，失败后回退 Base64） */
  src: string;
  /** Base64 兜底地址 */
  fallback: string;
  /** 照片自身宽高比（加载后才有值） */
  ratio: number | null;
  /** 计算出的填充方式 */
  fill: FillMode;
  /** random 模式下这一张的入场动画类名 */
  fx: string;
  /** 模糊铺底时照片实际占屏宽度百分比 */
  widthPct: number;
}

/** random 模式可选的入场动画（样式见 globals.css） */
const RANDOM_FX = [
  'fx-zoom',
  'fx-slide-left',
  'fx-slide-right',
  'fx-rot',
  'fx-blur',
  'fx-drop',
  'fx-flip',
  'fx-heart',
] as const;

/** auto 模式「照片比屏幕窄多少就放弃铺满」的阈值（复刻主仓库现场调出的 0.8） */
const COVER_RATIO_THRESHOLD = 0.8;

/** 过渡时长兜底与夹取区间（docs/08 §4.1：大屏端夹 200–5000ms） */
const TRANSITION_MS_MIN = 200;
const TRANSITION_MS_MAX = 5000;
const TRANSITION_MS_FALLBACK = 800;

function clampTransitionMs(value: number | undefined): number {
  if (!value || !Number.isFinite(value)) return TRANSITION_MS_FALLBACK;
  return Math.min(Math.max(Math.round(value), TRANSITION_MS_MIN), TRANSITION_MS_MAX);
}

/** 决定某张照片的填充方式 */
function decideFill(mode: string, ratio: number | null, viewRatio: number): FillMode {
  if (mode === 'cover' || mode === 'contain' || mode === 'blur') return mode;
  // auto：还没量到比例就先按铺满显示
  if (!ratio || !viewRatio) return 'cover';
  return ratio >= viewRatio * COVER_RATIO_THRESHOLD ? 'cover' : 'blur';
}

/** 竖图模糊铺底时，照片实际占屏宽度百分比 */
function widthPctOf(ratio: number | null, viewRatio: number): number {
  if (!ratio || !viewRatio) return 100;
  return Math.min(100, (ratio / viewRatio) * 100);
}

interface ImagesCarouselProps {
  /** 大屏展示配置（来自 /config/public 的 screen 段） */
  display: PublicScreen | null;
  /** 父页分发的照片墙命令（code 14：pause/resume/jump） */
  command?: PhotoCommand | null;
  /**
   * 视频占屏期间「照片让位」（二期 SC2-FE-1）：为 true 时整层隐去并暂停自动轮播。
   * DOM 装配 + 布局层处理（`photo-yield` 类），不动数据。
   */
  yielded?: boolean;
  /** 当前张变化时上报父页（父页据此上行 code 9 照片墙进度，三期 SC3-FE-1） */
  onIndexChange?: (index: number) => void;
  /** 照片列表就绪时上报地址列表（父页据此做资源预取缓存，三期 SC3-FE-1） */
  onImagesChange?: (urls: string[]) => void;
}

export default function ImagesCarousel({
  display,
  command = null,
  yielded = false,
  onIndexChange,
  onImagesChange,
}: ImagesCarouselProps) {
  const [images, setImages] = useState<SlideImage[]>([]);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  /** 容器宽高比：用于 fit=auto 判定与模糊宽度计算 */
  const [viewRatio, setViewRatio] = useState(0);
  /** 连 Base64 兜底都取不到的图片 id（离线占位层的判定依据；成功加载即移除） */
  const [brokenIds, setBrokenIds] = useState<Set<number>>(new Set());
  const rootRef = useRef<HTMLDivElement>(null);
  /** 离线判定：WS 断连 >5s 或浏览器级 navigator.onLine === false（P2-2） */
  const offline = useScreenOffline();
  /** 上一帧离线态（用于「恢复联网」时重新拉取） */
  const wasOfflineRef = useRef(false);
  /** 当前图片列表（供 handleError 读最新值，避免闭包旧值） */
  const imagesRef = useRef<SlideImage[]>([]);
  imagesRef.current = images;
  /** 上一张用过的随机入场动画，避免连续两次相同 */
  const lastFxRef = useRef('');
  /** 上报回调经 ref 引用，避免因父组件重渲染而重订阅 */
  const onIndexChangeRef = useRef(onIndexChange);
  onIndexChangeRef.current = onIndexChange;
  const onImagesChangeRef = useRef(onImagesChange);
  onImagesChangeRef.current = onImagesChange;

  const template = display?.template || 'full';
  const effect = display?.effect || 'fade';
  const fit = display?.fit || 'auto';
  const intervalSec =
    display?.intervalSeconds && display.intervalSeconds > 0 ? display.intervalSeconds : 5;
  const transitionMs = clampTransitionMs(display?.transitionMs);

  const measure = useCallback(() => {
    const el = rootRef.current;
    if (!el || !el.clientWidth || !el.clientHeight) return;
    setViewRatio(el.clientWidth / el.clientHeight);
  }, []);

  // 量容器比例 + 窗口变化重算（投屏临时切分辨率是现场常态）
  useEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);

  // 视口比例或 fit 变化：重算每张的填充方式
  useEffect(() => {
    setImages((prev) =>
      prev.map((img) => ({
        ...img,
        fill: decideFill(fit, img.ratio, viewRatio),
        widthPct: widthPctOf(img.ratio, viewRatio),
      })),
    );
  }, [viewRatio, fit]);

  const load = useCallback(async () => {
    try {
      const res = await api.getImageList();
      if (res.code === 200 && Array.isArray(res.data)) {
        // 只轮播「进大屏照片墙」的图片；一张都没标记则回退到全部（绝不打白大屏）
        const marked = res.data.filter((item: ImageItem) => item.screenEnabled);
        const chosen = marked.length ? marked : res.data;
        const list: SlideImage[] = chosen.map((item: ImageItem) => ({
          id: item.id,
          filename: item.filename,
          // 直链优先（P3-09）；Base64 留作 onError 兜底
          src: mediaUrl(`/image/raw/${item.id}`),
          fallback: `data:${item.fileType};base64,${item.fileData}`,
          ratio: null,
          fill: 'cover',
          fx: '',
          widthPct: 100,
        }));
        setImages(list);
        setIndex((prev) => (list.length ? Math.min(prev, list.length - 1) : 0));
        // 列表刷新即重置「取不到」标记（曾失败的地址会在恢复后重新尝试）
        setBrokenIds(new Set());
        // 通知父页照片地址列表（资源预取缓存用）
        onImagesChangeRef.current?.(list.map((item) => item.src));
      }
    } catch {
      // 大屏容错：拉取失败保持当前画面，等待 WS code=2 或下次重连
    }
  }, []);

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

  // 自动切换 + 循环（暂停 / 视频占屏让位时不推进；手动跳张不受限）
  useEffect(() => {
    if (paused || yielded) return undefined;
    if (images.length <= 1) return undefined;
    const timer = window.setInterval(
      () => setIndex((current) => (current + 1) % images.length),
      Math.max(2, intervalSec) * 1000,
    );
    return () => window.clearInterval(timer);
  }, [images.length, intervalSec, paused, yielded]);

  // 当前张 / 列表变化 → 上报父页（父页据此上行 code 9 照片墙进度）
  useEffect(() => {
    onIndexChangeRef.current?.(index);
  }, [index, images.length]);

  // code 14：照片墙 pause / resume / jump（jump 不受暂停限制）
  useEffect(() => {
    if (!command) return;
    if (command.action === 'pause') {
      setPaused(true);
    } else if (command.action === 'resume') {
      setPaused(false);
    } else if (command.action === 'jump' && typeof command.index === 'number') {
      setIndex((prev) => {
        if (images.length === 0) return prev;
        const wrapped = ((command.index as number) % images.length + images.length) % images.length;
        return wrapped;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [command?.seq]);

  // random：每次切换给当前项挑一个入场动画类（数据驱动绑定，不用克隆节点换类）
  useEffect(() => {
    if (effect !== 'random') return;
    setImages((prev) => {
      const current = prev[index];
      if (!current) return prev;
      let fx: string = RANDOM_FX[Math.floor(Math.random() * RANDOM_FX.length)];
      if (fx === lastFxRef.current) {
        fx = RANDOM_FX[(RANDOM_FX.indexOf(fx as (typeof RANDOM_FX)[number]) + 1) % RANDOM_FX.length];
      }
      lastFxRef.current = fx;
      const next = [...prev];
      next[index] = { ...current, fx };
      return next;
    });
    // 仅在切换 / 列表就绪时重算
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, effect, images.length]);

  const handleLoad = (id: number, event: SyntheticEvent<HTMLImageElement>) => {
    const el = event.currentTarget;
    const ratio = el.naturalHeight ? el.naturalWidth / el.naturalHeight : null;
    setImages((prev) =>
      prev.map((img) =>
        img.id === id
          ? {
              ...img,
              ratio,
              fill: decideFill(fit, ratio, viewRatio),
              widthPct: widthPctOf(ratio, viewRatio),
            }
          : img,
      ),
    );
  };

  const handleError = (id: number) => {
    const target = imagesRef.current.find((img) => img.id === id);
    if (!target) return;
    if (target.src !== target.fallback) {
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
  const currentBroken = activeImage != null && brokenIds.has(activeImage.id);
  // 离线且当前画面取不到（无照片列表 / 当前张直链与 Base64 都失败）时显示占位层
  const showOfflineLayer = offline && (images.length === 0 || currentBroken);

  return (
    <div
      ref={rootRef}
      className={`screen-carousel tpl-${template} effect-${effect}${yielded ? ' photo-yield' : ''}`}
      data-paused={paused ? 'true' : 'false'}
      data-yielded={yielded ? 'true' : 'false'}
      style={{ '--carousel-ms': `${transitionMs}ms` } as unknown as CSSProperties}
    >
      {images.map((image, i) => {
        const active = i === index;
        const classes = ['carousel-slide'];
        if (active) classes.push('active');
        if (active && effect === 'random' && image.fx) classes.push(image.fx);
        return (
          <div
            key={image.id}
            className={classes.join(' ')}
            style={{ transition: `opacity ${transitionMs}ms ease` }}
          >
            {image.fill === 'blur' ? (
              <div
                className="carousel-blur"
                style={
                  {
                    '--blur-img': `url("${image.src}")`,
                    '--img-w': `${image.widthPct}%`,
                  } as unknown as CSSProperties
                }
              />
            ) : null}
            {/* 统一使用原生 <img>（架构要求），关闭 Next 图片优化 */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              className={`carousel-img fill-${image.fill}`}
              src={image.src}
              alt={image.filename}
              draggable={false}
              decoding="async"
              onLoad={(event) => handleLoad(image.id, event)}
              onError={() => handleError(image.id)}
            />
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
