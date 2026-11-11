'use client';

/**
 * 照片焦点裁切器（非破坏性）。
 *
 * <p><b>为什么不做服务端真裁切：</b>原图要留着（以后换模板、换横竖版还得用），
 * 裁一刀就回不来了；而且十几个槽位各裁一张，媒体库会迅速堆满重复文件。
 * 这里保存的是「显示哪一块」的焦点数据 {@code {x, y, s}}，与宾客端
 * <code>invite-photo.js</code> 用的是同一套语义 —— 见下方「CSS 契约」。
 *
 * <h3>CSS 契约（别在组件里另算一套坐标）</h3>
 * 舞台里的 {@code <img>} 用的就是宾客端 {@code InvitePhoto.applyFocal} 写下的三条样式：
 * <pre>
 *   object-fit: cover / contain   object-position: x% y%
 *   transform: scale(s)           transform-origin: x% y%
 * </pre>
 * 所以「这里看到的」就是「宾客看到的」。右边缩略图上的红框则是同一件事的
 * 另一种说法：把那三条 CSS 换算成「看到的是原图的哪一块」，见 {@link cropRectOf}。
 *
 * <h3>红框为什么曾经会歪</h3>
 * 红框的比例是相对「原图」的，缩略图却是 {@code object-contain} 放在一个正方形盒子里 ——
 * 原图不是正方形时四周有留白，图片矩形 ≠ 容器矩形。把图片比例直接当容器百分比贴上去，
 * 非正方形原图就会整体偏移。现在先算 {@link thumbImageBox} 求出留白后图片真正占的矩形，
 * 再把红框换算进容器坐标 —— 两侧就严丝合缝了（由 verify-invite-focal 端到端比对实测矩形）。
 *
 * <h3>拖动为什么是这个方向</h3>
 * {@code object-position} 与 {@code transform-origin} 的百分比语义不同，硬套会「反着走」。
 * 由 CSS 推出来：图片渲染后左边界 {@code left = x/100 · (W − s·Sw)}，
 * 于是 {@code d(left)/dx = (W − s·Sw)/100}。要让图跟手位移 dx，焦点该走
 * {@code dx · 100 / (W − s·Sw)} —— 放大后 {@code s·Sw > W}，分母为负，方向自然翻转，
 * 一个公式同时覆盖「放大后拖」和「缩小后拖」，不用写分支。
 * 缩略图侧同理（{@code d(cropLeft)/dx = (1 − cropW)/100}），只是拖的是框不是图，
 * 所以方向相反 —— 两边都是「指到的东西跟着手指走」，这才是同一个手感。
 *
 * <h3>为什么拖动要用 rAF 合并</h3>
 * 高刷鼠标一秒能报 120+ 次 pointermove。若每次都 setState，React 每秒要提交 120 次
 * 整棵弹窗树；更要命的是旧实现在 {@code useLayoutEffect} 里 {@code getBoundingClientRect}
 * 量选区 —— 每次提交都强制一次同步布局，于是「读布局 → 改样式 → 读布局」的抖动
 * 直接吃满主线程。现在：几何全走解析式（{@link cropRectOf}，零布局读取），
 * 手势开始时量一次尺寸存进 ref，pointermove 只记坐标 + 约一帧，一帧最多提交一次。
 *
 * <h3>缩小（s < 1）</h3>
 * 相框必须铺满，所以满幅裁切是 {@code cover}；想看整张图就得退出 cover ——
 * 约定 {@code s < 1} 时切 {@code contain}（整图完整、四周留奶油底色）。
 * {@code s = 1} 仍是老的「满幅裁切」语义，历史数据不会因为这次改动而变形。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { InviteFocal } from '@/types/models';

/** 缩放范围：1 = 满幅裁切（默认），>1 放大，<1 缩到整图可见（见文件头注释） */
export const MIN_SCALE = 0.6;
export const MAX_SCALE = 3;

/** 默认焦点：居中、满幅裁切（与 invite-photo.js 的 defaultFocal 一致，改一处要改两处） */
export function defaultFocal(): InviteFocal {
  return { x: 50, y: 50, s: 1 };
}

/** 夹取到合法区间（拖动/滚轮/外部回填都走它） */
export function clampFocal(focal: InviteFocal): InviteFocal {
  return {
    x: Math.min(100, Math.max(0, Number(focal.x) || 0)),
    y: Math.min(100, Math.max(0, Number(focal.y) || 0)),
    s: Math.min(MAX_SCALE, Math.max(MIN_SCALE, Number(focal.s) || 1)),
  };
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * 选区（相对原图的比例，0–1）：把「相框比例 + 原图比例 + 焦点」翻译成
 * 「宾客看到的是原图的哪一块」。
 *
 * 推导（归一化：相框高 1、宽 ratio；原图高 1、宽 nr）：
 * <pre>
 *   k    = cover ? max(ratio/nr, 1) : min(ratio/nr, 1)   // object-fit 的缩放系数
 *   sSw  = s · nr · k        sSh = s · k                 // transform 之后的图宽/图高
 *   left = x/100 · (1 − ratio/sSw)                       // 由 left = x/100·(W − sSw) 除回图宽
 * </pre>
 * cover/contain 只是 k 的取法不同，其余公式完全一致 —— 这也是它不会和舞台跑偏的原因。
 *
 * @param ratio 相框宽高比（宽/高）
 * @param nr    原图宽高比（宽/高）
 * @returns left/top/width/height 是夹进 [0,1] 后用来画的框；
 *          {@code w}/{@code h} 是**未夹取**的比例（拖动换算必须用未夹取值，
 *          夹过之后 contain 模式下会退化成 1，可平移余量就凭空消失了）；
 *          spanX/spanY 是该轴还能平移的比例（≤0 表示整图已可见，拖不动）
 */
export function cropRectOf(ratio: number, nr: number, focal: InviteFocal) {
  const f = clampFocal(focal);
  const cover = f.s >= 1;
  const k = cover ? Math.max(ratio / nr, 1) : Math.min(ratio / nr, 1);
  const sSw = f.s * nr * k;
  const sSh = f.s * k;
  const w = ratio / sSw;
  const h = 1 / sSh;
  const left = clamp01((f.x / 100) * (1 - w));
  const top = clamp01((f.y / 100) * (1 - h));
  return {
    left,
    top,
    width: Math.min(w, 1 - left),
    height: Math.min(h, 1 - top),
    w,
    h,
    spanX: 1 - w,
    spanY: 1 - h,
  };
}

/**
 * 缩略图里「原图真正占的矩形」（容器归一化，容器是正方形 + object-contain）。
 * 非正方形原图四周会留白，红框必须换算进这块矩形才不会歪。
 */
export function thumbImageBox(nr: number) {
  return nr >= 1
    ? { w: 1, h: 1 / nr, x: 0, y: (1 - 1 / nr) / 2 }
    : { w: nr, h: 1, x: (1 - nr) / 2, y: 0 };
}

interface PhotoCropperProps {
  /** 原图地址（绝对地址，见 imageRawSrc） */
  src: string;
  /** 图片名 / 槽位说明，显示在标题栏 */
  title: string;
  /** 目标相框宽高比（宽 / 高），取自模板里该槽位的真实尺寸 */
  ratio: number;
  /** 相框尺寸的说明文案（如「模板相框 300×400」），量不到时给「未量到」 */
  ratioLabel: string;
  /** 初始焦点 */
  focal: InviteFocal;
  /**
   * 焦点每次变化都回调一次（拖动中会逐帧触发），用于让预览实时跟手。
   *
   * ⚠️ 回调里**不要** setState 去触发编辑器重渲染 —— 拖动一帧一次重渲染整个
   * 邀请函页（五标签页 + 预览容器）会直接掉帧。预览是 iframe，走 postMessage 改样式，
   * 与 React 渲染无关，这才是它敢逐帧调的原因（见 InviteEditor.applyFocalToPreview）。
   */
  onPreview?: (focal: InviteFocal) => void;
  onCancel: () => void;
  onConfirm: (focal: InviteFocal) => void;
  /**
   * 确认按钮文案（默认「用这个范围」）。
   *
   * <p><b>为什么要能改</b>：本组件默认是「非破坏性焦点」语义（存「显示哪一块」，
   * 原图不动）；分享封面却是拿它算完选区后<b>真裁一张新图</b>。语义相反而交互完全一样，
   * 与其复制一份三百行的拖拽几何，不如把两处文案做成入参 —— 几何仍然只有一份。
   */
  confirmLabel?: string;
  /** 底部说明；不传则用默认的焦点语义文案 */
  hint?: React.ReactNode;
  /**
   * 确认动作进行中（如分享封面在等后端裁切压缩）：确认文案换成「处理中…」，
   * 并**临时锁死所有取消路径**（确认/取消按钮、Esc、点遮罩、右上角关闭）。
   *
   * <p><b>为什么需要</b>：封面裁切是<b>点完确认就开始跑网络请求</b>（真裁 + 压缩，
   * 一秒上下）。不禁用的话用户会以为没点上而连点，同一种图可能被裁出好几张；
   * 而取消路径不锁更糟 —— 裁切在飞时按一下 Esc，UI 全关、结果却照常落进草稿，
   * 改动静默发生，是这套链路里最难排查的一类故障。
   */
  busy?: boolean;
}

export default function PhotoCropper({
  src,
  title,
  ratio,
  ratioLabel,
  focal,
  onPreview,
  onCancel,
  onConfirm,
  confirmLabel,
  hint,
  busy,
}: PhotoCropperProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);

  const [current, setCurrent] = useState<InviteFocal>(() => clampFocal(focal));
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  /** 手势里要读焦点最新值，但不能让闭包拿到旧的 —— 渲染时同步一份 */
  const currentRef = useRef(current);
  currentRef.current = current;

  /**
   * 实时预览：焦点一变就通知外面（覆盖所有改动入口 —— 拖动、滚轮、滑块、重置、整图）。
   *
   * 用 ref 存回调：父组件传的箭头函数每次渲染都是新引用，进依赖会让这个 effect
   * 每次渲染都重跑一遍（等于每次都白发一条消息）。
   */
  const previewRef = useRef(onPreview);
  previewRef.current = onPreview;
  useEffect(() => {
    previewRef.current?.(current);
  }, [current]);

  const coverMode = current.s >= 1;
  const R = ratio > 0 ? ratio : 0.75;
  const nr = natural && natural.h ? natural.w / natural.h : 1;

  const rect = useMemo(() => cropRectOf(R, nr, current), [R, nr, current]);
  const box = useMemo(() => thumbImageBox(nr), [nr]);

  /** 红框换算进缩略图容器坐标（百分比）—— 关键一步，别直接拿 rect 当容器百分比 */
  const overlay = useMemo(() => {
    const left = (box.x + rect.left * box.w) * 100;
    const top = (box.y + rect.top * box.h) * 100;
    const width = rect.width * box.w * 100;
    const height = rect.height * box.h * 100;
    return { left, top, width, height };
  }, [box, rect]);

  const dragRef = useRef<{
    startX: number;
    startY: number;
    x0: number;
    y0: number;
    /** 每像素位移换算成多少焦点值；0 = 该轴没有可平移余量 */
    kx: number;
    ky: number;
  } | null>(null);
  const pendingRef = useRef<{ x: number; y: number } | null>(null);
  const rafRef = useRef<number | null>(null);

  /** 一帧最多提交一次；用「手势起点的焦点 + 总位移」算，避免逐帧累加漂移 */
  const flush = useCallback(() => {
    rafRef.current = null;
    const d = dragRef.current;
    const p = pendingRef.current;
    if (!d || !p) return;
    setCurrent((prev) =>
      clampFocal({
        ...prev,
        x: d.kx ? d.x0 + (p.x - d.startX) * d.kx : prev.x,
        y: d.ky ? d.y0 + (p.y - d.startY) * d.ky : prev.y,
      }),
    );
  }, []);

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (!dragRef.current) return;
      pendingRef.current = { x: e.clientX, y: e.clientY };
      if (rafRef.current == null) rafRef.current = requestAnimationFrame(flush);
    },
    [flush],
  );

  const endDrag = useCallback(() => {
    if (!dragRef.current) return;
    // 最后一帧可能还没刷，先补掉再收摊，否则会丢掉收尾的一小段位移
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    flush();
    dragRef.current = null;
    pendingRef.current = null;
  }, [flush]);

  /**
   * 开始拖动。尺寸只在**这一刻**量一次（整段手势里比例不变），
   * 之后每一帧都不再读布局 —— 这是「不卡顿」的关键。
   */
  const beginDrag = useCallback(
    (e: React.PointerEvent<HTMLElement>, from: 'stage' | 'thumb') => {
      if (!natural) return;
      const cur = currentRef.current;
      const r = cropRectOf(R, nr, cur);

      let kx = 0;
      let ky = 0;
      if (from === 'stage') {
        const frame = frameRef.current;
        if (!frame) return;
        /*
          内容尺寸只能**算**，不能量：
          getBoundingClientRect 给的是 <img> 的元素盒（= 相框），object-fit 之后真正画出来的
          那块内容它没有暴露；而相框有 1px 边框，用「元素盒 − 相框盒」当可平移余量，
          量出来的其实是边框宽度 —— 拖 40px 能把焦点直接顶到边界。
          clientWidth 才是相框内容盒，且不含 transform（不会被缩放二次放大）。
        */
        const cw = frame.clientWidth;
        const ch = frame.clientHeight;
        if (!cw || !ch) return;
        const contentW = cw / r.w; // 选区占原图宽的 w ⇒ 画出来的图宽是相框的 1/w
        const contentH = ch / r.h;
        const spanX = cw - contentW;
        const spanY = ch - contentH;
        // 图片刚好铺满（或比相框小到没有余量）时拖动没有意义，直接不接管手势
        if (Math.abs(spanX) < 1 && Math.abs(spanY) < 1) return;
        kx = Math.abs(spanX) < 1 ? 0 : 100 / spanX;
        ky = Math.abs(spanY) < 1 ? 0 : 100 / spanY;
      } else {
        const thumb = thumbRef.current;
        if (!thumb) return;
        const tr = thumb.getBoundingClientRect();
        // 缩略图里拖的是框：框要跟着手指走，方向由 d(cropLeft)/dx = (1 − cropW)/100 决定
        const imgW = box.w * tr.width;
        const imgH = box.h * tr.height;
        kx = r.spanX > 0.001 && imgW > 0 ? 100 / (r.spanX * imgW) : 0;
        ky = r.spanY > 0.001 && imgH > 0 ? 100 / (r.spanY * imgH) : 0;
        if (!kx && !ky) return;
      }

      dragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        x0: cur.x,
        y0: cur.y,
        kx,
        ky,
      };
      pendingRef.current = { x: e.clientX, y: e.clientY };
      try {
        // 指针捕获让手指/鼠标划出元素外也照样收得到 move/up；
        // 老内核或合成事件下没有活跃指针会抛，捕获不到就靠冒泡兜底，不该因此中断手势
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        /* ignore */
      }
      e.preventDefault();
    },
    [natural, R, nr, box],
  );

  // 卸载时别留一个悬空的 rAF
  useEffect(
    () => () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  /*
    Esc 取消：弹窗常态，键盘用户不必去找右上角那个 ✕。
    ⚠️ busy 时必须吃掉这个按键：裁切请求正在飞，此时取消会让 UI 全关、
    而结果照常落进草稿（静默发生，最难排查）。想中止只能等它跑完。
  */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel, busy]);

  /*
    滚轮缩放必须自己挂非 passive 监听：React 把 wheel 注册成 passive，
    处理器里的 preventDefault 会被忽略（控制台还会警告），滚轮就变成滚页面而不是缩放。
  */
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      // 只有已经缩放过、或按住 Ctrl（捏合手势）时才拦，否则别吃掉整页滚动
      if (!e.ctrlKey && Math.abs(currentRef.current.s - 1) < 0.001) return;
      e.preventDefault();
      setCurrent((prev) =>
        clampFocal({ ...prev, s: prev.s * (e.deltaY < 0 ? 1.08 : 0.925) }),
      );
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // 图片走缓存时 load 事件可能早于 onLoad 挂上，这里补一次
  useEffect(() => {
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth) {
      setNatural((prev) => prev ?? { w: img.naturalWidth, h: img.naturalHeight });
    }
  }, [src]);

  const setScale = useCallback((value: number) => {
    setCurrent((prev) => clampFocal({ ...prev, s: value }));
  }, []);

  const reset = useCallback(() => setCurrent(defaultFocal()), []);

  /** 整图可见：退出 cover（s < 1 → contain），照片完整、四周留底色 */
  const fitWhole = useCallback(
    () => setCurrent((prev) => clampFocal({ ...prev, s: 0.98, x: 50, y: 50 })),
    [],
  );

  const imgStyle: React.CSSProperties = {
    width: '100%',
    height: '100%',
    objectFit: coverMode ? 'cover' : 'contain',
    objectPosition: `${current.x}% ${current.y}%`,
    transform: `scale(${current.s})`,
    transformOrigin: `${current.x}% ${current.y}%`,
    // 拖动时每帧都在改这三条，单独提一层，别让它拉着重绘整块弹窗
    willChange: 'transform',
  };

  const pct = (v: number) => `${Math.max(0, Math.min(100, v))}%`;

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="调整照片显示范围"
      // busy 时点遮罩不算取消：请求在飞，关掉 UI 只会让结果静默落进草稿
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        data-testid="crop-dialog"
        className="max-h-[90vh] w-full max-w-3xl overflow-auto rounded-lg bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-gray-900">调整显示范围</h3>
            <p className="mt-0.5 text-xs text-gray-500">
              {title} · 相框 {ratioLabel}
              {natural ? ` · 原图 ${natural.w}×${natural.h}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:text-gray-400"
          >
            关闭
          </button>
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_200px]">
          {/* 左：相框舞台（所见即宾客所得） */}
          <div className="flex flex-col items-center gap-2">
            <div
              ref={frameRef}
              data-testid="crop-stage"
              data-ratio={R.toFixed(4)}
              onPointerDown={(e) => beginDrag(e, 'stage')}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              className="relative w-full cursor-grab touch-none select-none overflow-hidden rounded-md border border-gray-300 bg-[#FDF8F2] active:cursor-grabbing"
              style={{ aspectRatio: String(R), maxWidth: `calc(52vh * ${R})` }}
            >
              {loadFailed ? (
                <div className="flex h-full items-center justify-center text-xs text-red-500">
                  图片加载失败，换一张试试
                </div>
              ) : (
                /* eslint-disable-next-line @next/next/no-img-element -- 直连 /image/raw/{id} */
                <img
                  ref={imgRef}
                  src={src}
                  alt={title}
                  draggable={false}
                  style={imgStyle}
                  onLoad={(e) =>
                    setNatural({
                      w: e.currentTarget.naturalWidth,
                      h: e.currentTarget.naturalHeight,
                    })
                  }
                  onError={() => setLoadFailed(true)}
                />
              )}
              {/* 三分参考线：纯装饰，不吃事件（pointer-events-none） */}
              <div className="pointer-events-none absolute inset-0">
                <div className="absolute left-1/3 top-0 h-full w-px bg-white/35" />
                <div className="absolute left-2/3 top-0 h-full w-px bg-white/35" />
                <div className="absolute left-0 top-1/3 h-px w-full bg-white/35" />
                <div className="absolute left-0 top-2/3 h-px w-full bg-white/35" />
              </div>
            </div>
            <p className="text-xs text-gray-400">在框里拖动可挪动照片，滚轮或用右侧滑块缩放</p>
          </div>

          {/* 右：整图 + 选区框 + 缩放（整图同样可拖，手感与左侧一致） */}
          <div className="flex flex-col gap-3">
            <div>
              <p className="mb-1 text-xs text-gray-500">整图与选区（可直接拖）</p>
              <div
                ref={thumbRef}
                data-testid="crop-thumb"
                onPointerDown={(e) => beginDrag(e, 'thumb')}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                className="relative aspect-square w-full cursor-grab touch-none select-none overflow-hidden rounded border border-gray-200 bg-[#FDF8F2] active:cursor-grabbing"
              >
                {!loadFailed && (
                  /* eslint-disable-next-line @next/next/no-img-element -- 缩略图同样直连后端 */
                  <img
                    data-testid="crop-thumb-img"
                    src={src}
                    alt=""
                    draggable={false}
                    className="pointer-events-none h-full w-full object-contain"
                  />
                )}
                {natural && (
                  <>
                    {/*
                      选区外压暗：用四条实心矩形，不用 9999px 的 box-shadow ——
                      后者每帧要重绘一张巨大的阴影，拖动时是实打实的掉帧源。
                    */}
                    <div
                      className="pointer-events-none absolute left-0 top-0 w-full bg-black/30"
                      style={{ height: pct(overlay.top) }}
                    />
                    <div
                      className="pointer-events-none absolute left-0 w-full bg-black/30"
                      style={{ top: pct(overlay.top + overlay.height), height: pct(100 - overlay.top - overlay.height) }}
                    />
                    <div
                      className="pointer-events-none absolute bg-black/30"
                      style={{ left: 0, top: pct(overlay.top), width: pct(overlay.left), height: pct(overlay.height) }}
                    />
                    <div
                      className="pointer-events-none absolute bg-black/30"
                      style={{
                        left: pct(overlay.left + overlay.width),
                        top: pct(overlay.top),
                        width: pct(100 - overlay.left - overlay.width),
                        height: pct(overlay.height),
                      }}
                    />
                    <div
                      data-testid="crop-rect"
                      className="pointer-events-none absolute border-2 border-rose-500"
                      style={{
                        left: pct(overlay.left),
                        top: pct(overlay.top),
                        width: pct(overlay.width),
                        height: pct(overlay.height),
                      }}
                    />
                  </>
                )}
              </div>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-xs text-gray-500">
                缩放 <span className="text-gray-400">（{current.s.toFixed(2)}×）</span>
              </span>
              <input
                type="range"
                min={MIN_SCALE}
                max={MAX_SCALE}
                step={0.02}
                value={current.s}
                data-testid="crop-scale"
                onChange={(e) => setScale(Number(e.target.value))}
                className="w-full"
              />
              <span className="text-[11px] leading-tight text-gray-400">
                {coverMode ? '≥1 为满幅裁切，往上放大' : '<1 退成整图，四周留底色'}
              </span>
            </label>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={reset}
                className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
              >
                重置
              </button>
              <button
                type="button"
                onClick={fitWhole}
                className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
              >
                完整显示
              </button>
            </div>

            <p
              data-testid="crop-live-hint"
              className="rounded border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] leading-tight text-amber-700"
            >
              {hint ?? (
                <>
                  右边预览会跟着即时变化，不必保存；点「保存并刷新预览」之后，
                  宾客打开邀请函才是这个范围。存的是「显示哪一块」，原图不动 ——
                  以后换模板还能重新裁。
                </>
              )}
            </p>
          </div>
        </div>

        <div className="mt-4 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded border border-gray-300 px-3 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:text-gray-400"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="crop-confirm"
            onClick={() => onConfirm(clampFocal(current))}
            disabled={busy}
            className="rounded bg-rose-600 px-3 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-rose-300"
          >
            {busy ? '处理中…' : (confirmLabel ?? '用这个范围')}
          </button>
        </div>
      </div>
    </div>
  );
}
