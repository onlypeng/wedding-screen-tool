'use client';

/**
 * 大屏控制台 · 等比自适应容器（fit-to-viewport）。
 *
 * 背景：控制台要在 768p 笔记本到 1080p 外接显示器上都尽量一屏放下。
 * 之前的做法是「按屏幕写死更小的 padding / 字号 / 列表高度」，这属于**非等比压缩**
 * ——字号没变而间距变窄、列表被压到 2 行，比例失衡，且每换一个尺寸就要重调一遍。
 *
 * 本组件改成**等比缩放**：内容始终按同一套设计密度布局（比例不变），
 * 只按「视口剩余高度 / 内容自然高度」算一个系数 k，整体 transform: scale(k)。
 * 于是任何屏幕都是同一版式，只是整体大一点 / 小一点。
 *
 * 实现要点：
 *   ① 测高用 `offsetHeight`（布局尺寸，**不受 transform 影响**），
 *      所以 k 变化 → 高度测量值不变 → 不会自激振荡；ResizeObserver 同理。
 *   ② **不做宽度补偿**（即不用 `width: 100/k %`）：补偿后 CSS 宽度会随 k 变大，
 *      而预览画面是固定宽高比，宽度一大它就更宽也更高 → 自然高变大 → k 更小 →
 *      宽度更大……负反馈螺旋（实测 1280×590 下 k 直接触底、内容反而更高）。
 *      不补偿则布局宽度与 k 完全无关，二者解耦，一次测量即收敛。
 *      代价是缩小时左右会留出空白，故整体**居中**缩放（origin: top center），
 *      视觉上就是「整块控制台等比缩小居中」，而不是往左上角缩。
 *   ③ 外层显式 `height = 自然高 × k`，消除缩放留下的底部空白。
 *   ④ 用「文档绝对坐标」算可用高度（rect.top + scrollY），
 *      页面滚动时不会导致 k 抖动。
 *   ⑤ k 有下限 MIN_SCALE：再小就看不清了，此时宁可让页面滚动。
 *
 * 注意：本容器**只包裹控制台本体**，不要把 fixed 定位的弹层放进来
 * （transform 会成为 fixed 的包含块，导致弹层定位错乱）。
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

/** 缩放下限：低于此值文字已难以辨认，改为让页面滚动 */
// 0.66：预览容器改成 16:9 后控制台自然高从 658 涨到 ~730，
// 720p 笔记本（真实可用约 590px）需要 0.7 以下才装得下，原来的下限会差几像素要滚动。
const MIN_SCALE = 0.66;
/** 缩放上限：只缩不放，避免大屏上把 UI 放得过于笨重、预览画面放大后发虚 */
const MAX_SCALE = 1;
/**
 * 底部预留：给滚动条 / 呼吸感留一点空间。
 * 16 而不是 12：控制台自然高会随内容（照片列表、歌单）在 700~760px 间波动，
 * 而高度取整 + 阻尼收敛会留下几像素误差，768p（真实可用 638px）实测会差 2px 要滚动。
 */
const BOTTOM_GAP = 16;
/** 阻尼阈值：变化小于此值视为已收敛，避免 ResizeObserver 反复触发 setState */
const DELTA_SCALE = 0.01;
const DELTA_PX = 4;

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

interface ConsoleFitScaleProps {
  children: ReactNode;
  /** 内层容器的布局类，默认竖向流式（与控制台原有 section 一致） */
  className?: string;
}

export default function ConsoleFitScale({
  children,
  className = 'flex flex-col gap-2',
}: ConsoleFitScaleProps) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [naturalH, setNaturalH] = useState(0);
  const lastRef = useRef({ scale: 1, natural: 0 });
  const rafRef = useRef(0);

  const recompute = useCallback(() => {
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;

    // 布局高度，不受当前 transform 影响
    const natural = inner.offsetHeight;
    if (natural <= 0) return;

    // 文档绝对坐标：页面滚动时保持不变，避免 k 跟着 scrollY 抖
    const topAbs = outer.getBoundingClientRect().top + window.scrollY;
    const avail = window.innerHeight - topAbs - BOTTOM_GAP;
    if (avail <= 0) return;

    const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, avail / natural));
    const prev = lastRef.current;
    if (
      Math.abs(next - prev.scale) < DELTA_SCALE &&
      Math.abs(natural - prev.natural) < DELTA_PX
    ) {
      return;
    }
    lastRef.current = { scale: next, natural };
    setScale(next);
    setNaturalH(natural);
  }, []);

  const schedule = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = 0;
      recompute();
    });
  }, [recompute]);

  // 首帧同步测量，避免「先大后小」的闪烁
  useIsoLayoutEffect(() => {
    recompute();
  }, [recompute]);

  useEffect(() => {
    const inner = innerRef.current;
    if (!inner) return;
    // 内容变化（歌单加载、状态带刷新、列数降级）都会改变自然高度
    const ro =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    ro?.observe(inner);
    window.addEventListener('resize', schedule);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', schedule);
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, [schedule]);

  return (
    <div
      ref={outerRef}
      data-testid="console-fit-outer"
      // items-start 必须显式给：flex 默认 stretch 会把内层拉到「上一轮算出的外层高度」，
      // 于是 offsetHeight 不再是内容自然高（而是被自己污染过的值），k 会被一路顶回 1
      className="flex items-start justify-center"
      // floor 而非 round：高度是「占位」而非「裁剪」（无 overflow:hidden），
      // 向下取整保证不会比可用高度多出 1px 而把页面顶出滚动条
      style={naturalH > 0 ? { height: Math.floor(naturalH * scale) } : undefined}
    >
      <div
        ref={innerRef}
        data-testid="console-fit-inner"
        className={className}
        style={{
          // 宽度始终是容器宽（不随 k 补偿，见文件头要点②），缩放以顶部中心为轴 → 居中缩小
          width: '100%',
          // flex item 默认会被压缩到外层高度，同样会污染 offsetHeight
          flexShrink: 0,
          transform: `scale(${scale})`,
          transformOrigin: 'top center',
        }}
      >
        {children}
      </div>
    </div>
  );
}
