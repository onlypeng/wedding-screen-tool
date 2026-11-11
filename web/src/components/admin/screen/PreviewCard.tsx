'use client';

/**
 * 大屏实时预览卡（docs/08 §1.1 ① / §7.4，SC1-FE-1）。
 *
 * 「所见即所得」：iframe 指向真正的大屏页 `/screen`——预览即真身，天然同步。
 *
 * 几条刻意的取舍：
 *   - **src 不写死在 JSX**：组件只在「已登录 + 停在大屏控制 Tab」时挂载，挂载后才 setSrc，
 *     切走即卸载 → 登录页 / 其它 Tab 里不会漏出预览声音；
 *   - **预览声音**：父页经 `postMessage` 通知 iframe 内媒体静音（只影响本机预览，
 *     现场大屏不受影响）；`localStorage` 记忆 `wedding-admin-pv-muted`；
 *   - **浮动 = 画中画**：浮窗经 `createPortal` 挂到 `document.body`，**不留在控制台网格里**
 *     （见下），可**拖动标题栏**移动、位置记忆到 `wedding-admin-pv-pos`；
 *   - **可关闭**：`✕ 关闭预览` 直接卸载 iframe（断开它那条 WS、不再占用本机 CPU/带宽），
 *     卡片收成一行占位 + 「开启预览」按钮；**状态带与大屏声音总开关始终保留**
 *     （关的是「看画面」，不是「控制台」——现场台数 / 弹幕 / 静音仍要看得见、点得动）；
 *   - **大屏声音总开关**：即时下发 `screen.masterMute`（切换不打断正在播放的内容）。
 *     它是**大屏所有声音**的总开关（音乐 / 视频 / 任何音源），不是「音乐专用」——
 *     全屏静音的唯一入口放在这里，音乐控制台不再重复放一个。
 *
 * <h3>★ 浮动为什么必须 portal 出去</h3>
 * 控制台网格原先被 `ConsoleFitScale` 用 `transform: scale(k)` 等比缩放，而
 * **transform 会成为 `position: fixed` 的包含块**——留在网格里的浮窗会以缩放容器为定位
 * 基准（不是视口），还会被再乘一次 k 而整体变小、拖动手感与落点全错。
 * 缩放在 2026-10-27 已下线（见 ScreenControlTab 文件头），但浮窗仍一律
 * `createPortal(card, document.body)`：DOM 挂到 body 下，`fixed` 才真的以视口定位、
 * 拖动坐标与 `clientX/Y` 一一对应，也不会被将来任何祖先的 transform/filter/contain 带偏。
 * （同一条规矩见各弹层：弹层也都不放进网格容器。）
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { ScreenStatusDto } from '@/types/models';
import StatusBand from './StatusBand';

/** 预览静音记忆键（docs/08 §7.4，与主仓库同键名） */
export const PREVIEW_MUTED_KEY = 'wedding-admin-pv-muted';

/** 浮窗位置记忆键（`{x,y}`，视口左上角为原点的 fixed 坐标） */
export const PREVIEW_POS_KEY = 'wedding-admin-pv-pos';

/** 预览声音控制的 postMessage 通道标识（大屏 page.tsx 监听同名 type） */
export const PREVIEW_MSG_TYPE = 'wedding-admin-pv';

interface PreviewCardProps {
  status: ScreenStatusDto | null;
  polling: boolean;
  masterMute: boolean;
  onToggleMasterMute: (next: boolean) => void;
  busy: boolean;
  /** 照片墙当前张（0 起；-1 = 未上报）—— 透传给状态带（IDLE 时显示「停在照片墙第 N 张」） */
  photoIndex?: number;
  /**
   * 预览开关变化（2026-10-27 新增）。
   *
   * <p>父级（网格槽位）据此决定这张卡占多大：关掉预览后卡片只剩一条「已关闭 +
   * ▶ 开启预览」的状态条，槽位改成通栏横条并把多余高度让出来——早先关了预览
   * 卡片还是被网格 stretch 成一整格高，留一大块空白（用户反馈「占用范围还在」）。
   */
  onOpenChange?: (open: boolean) => void;
}

/** 浮动尺寸档（像素宽） */
const SIZE_OPTIONS = [
  { key: 'sm', label: '小', width: 280 },
  { key: 'md', label: '中', width: 340 },
  { key: 'lg', label: '大', width: 430 },
] as const;

type SizeKey = (typeof SIZE_OPTIONS)[number]['key'];

/** 浮窗与视口边缘的最小留白（px）：拖到边上时不贴死，仍看得出是浮窗 */
const EDGE_GAP = 8;

function readMuted(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(PREVIEW_MUTED_KEY);
    // 默认静音：预览是「看一眼」，不该一进页面就出声
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/** 读上次的浮窗位置；不存在 / 坏数据 / 已超出当前视口 → null（回落到右下角默认位） */
function readPos(): { x: number; y: number } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(PREVIEW_POS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { x?: number; y?: number };
    if (typeof parsed?.x !== 'number' || typeof parsed?.y !== 'number') return null;
    if (!Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return null;
    // 换了个更小的窗口 / 拔了外接屏：旧坐标可能已在视口外（浮窗就「消失」了）
    if (parsed.x > window.innerWidth - 80 || parsed.y > window.innerHeight - 80) return null;
    return { x: Math.max(0, parsed.x), y: Math.max(0, parsed.y) };
  } catch {
    return null;
  }
}

function writePos(pos: { x: number; y: number }): void {
  try {
    window.localStorage.setItem(PREVIEW_POS_KEY, JSON.stringify(pos));
  } catch {
    // 隐私模式忽略：位置不记忆不影响功能
  }
}

export default function PreviewCard({
  status,
  polling,
  masterMute,
  onToggleMasterMute,
  busy,
  photoIndex = -1,
  onOpenChange,
}: PreviewCardProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  /** 拖动起点：指针相对卡片左上角的偏移（保证拖动时不「跳」到指针下） */
  const grabRef = useRef({ dx: 0, dy: 0 });
  /** 最新位置（供 pointerup / resize 读取，避免闭包拿旧值） */
  const posRef = useRef<{ x: number; y: number } | null>(null);

  const [src, setSrc] = useState('');
  const [floating, setFloating] = useState(false);
  const [size, setSize] = useState<SizeKey>('md');
  const [muted, setMuted] = useState(true);
  /** 预览是否已关闭（关 = 卸载 iframe，不再占本机资源） */
  const [open, setOpen] = useState(true);
  /**
   * 开关预览：同步通知父级（网格槽位据此把卡片收成横条 / 恢复整格）。
   * 只管「显示与否」——卸载 iframe 的既有语义不变（状态带 + 声音总开关保留）。
   */
  const changeOpen = useCallback(
    (next: boolean) => {
      setOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  /** portal 只能在客户端渲染（SSR 时没有 document） */
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    const saved = readPos();
    if (saved) {
      posRef.current = saved;
      setPos(saved);
    }
    const initial = readMuted();
    setMuted(initial);
    setSrc(`${window.location.origin}/screen?preview=1&pvMuted=${initial ? '1' : '0'}`);
  }, []);

  const sendMute = useCallback((next: boolean) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage({ type: PREVIEW_MSG_TYPE, muted: next }, '*');
    } catch {
      // 跨域/未就绪忽略：iframe 加载完成后会再同步一次
    }
  }, []);

  // iframe 每次加载完成：把当前静音状态同步进去
  const onFrameLoad = useCallback(() => {
    sendMute(muted);
  }, [muted, sendMute]);

  /**
   * 子页握手：大屏页在**监听器就绪后**会喊一声 `hello`，我们据此把当前静音态回给它。
   *
   * <p>与 URL 参数 `pvMuted` 是「双保险」，各治一种时序：
   * URL 负责「首屏还没连上」的确定性；握手负责「子页比父页晚就绪」——父页在 load 时发的那条
   * 可能早于子页注册监听而丢失，子页主动 hello 就不会错过。
   */
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; hello?: boolean } | null;
      if (!data || data.type !== PREVIEW_MSG_TYPE) return;
      // 只认自家 iframe 的消息（管理台页面上没有别的发这个 type 的窗口）
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
      if (data.hello) sendMute(muted);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [muted, sendMute]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(PREVIEW_MUTED_KEY, next ? '1' : '0');
      } catch {
        // 隐私模式忽略
      }
      sendMute(next);
      return next;
    });
  }, [sendMute]);

  // ------------------------------------------------------------------
  //  拖动（只在浮动态生效）
  // ------------------------------------------------------------------

  /** 把位置收敛进视口并写入 state + ref */
  const applyPos = useCallback((next: { x: number; y: number }) => {
    const el = cardRef.current;
    // 用 offsetWidth/Height（布局尺寸）：浮窗已 portal 到 body、无 transform，
    // 但 offset 仍比 rect 稳（不受任何祖先变换影响）
    const w = el?.offsetWidth ?? 0;
    const h = el?.offsetHeight ?? 0;
    const x = clamp(next.x, EDGE_GAP, Math.max(EDGE_GAP, window.innerWidth - w - EDGE_GAP));
    const y = clamp(next.y, EDGE_GAP, Math.max(EDGE_GAP, window.innerHeight - h - EDGE_GAP));
    posRef.current = { x, y };
    setPos({ x, y });
  }, []);

  const onDragStart = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!floating) return;
      const el = cardRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      grabRef.current = { dx: event.clientX - rect.left, dy: event.clientY - rect.top };
      setDragging(true);
      // 指针捕获：拖到卡片外（甚至窗口外）依然收得到 move/up，不会「拖丢」
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // 老浏览器无 Pointer Capture：退化为「指针一直在卡片内」也能拖
      }
    },
    [floating],
  );

  const onDragMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      applyPos({
        x: event.clientX - grabRef.current.dx,
        y: event.clientY - grabRef.current.dy,
      });
    },
    [dragging, applyPos],
  );

  const onDragEnd = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!dragging) return;
      setDragging(false);
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // 未捕获成功时无需释放
      }
      if (posRef.current) writePos(posRef.current);
    },
    [dragging],
  );

  /** 视口变化（缩放窗口 / 拔屏）：把浮窗夹回可视范围，避免「拖到外面找不回来」 */
  useEffect(() => {
    if (!floating) return;
    const onResize = () => {
      const current = posRef.current;
      if (!current) return;
      applyPos(current);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [floating, applyPos]);

  const width = SIZE_OPTIONS.find((o) => o.key === size)?.width ?? 340;

  /**
   * 浮动定位样式。
   * 有记忆坐标 → `left/top` 精确定位；没有 → 交回 CSS 的右下角默认位（`bottom-4 right-4`），
   * 这样「第一次点浮动」不会出现「坐标未初始化、卡片瞬间闪到左上角」。
   */
  const floatStyle: CSSProperties | undefined = floating
    ? { width: `${width + 32}px`, ...(pos ? { left: `${pos.x}px`, top: `${pos.y}px` } : {}) }
    : undefined;

  const card = (
    <div
      ref={cardRef}
      className={
        'card flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4 ' +
        // 关掉预览后 self-start：不再被网格 stretch 成一整格高（只剩状态条那么高）
        (open ? '' : 'self-start ') +
        // z-30 < 弹层 z-40 < toast z-50：浮窗要压住控制台，但**不能压住确认框 / 提示**
        (floating ? 'fixed z-30 shadow-2xl ' + (pos ? '' : 'bottom-4 right-4') : '')
      }
      style={floatStyle}
      data-card="preview"
      data-floating={floating ? '1' : '0'}
      data-open={open ? '1' : '0'}
    >
      <div
        className={
          'flex items-center gap-2 ' +
          // 只有浮动能拖：内联态拖动毫无意义，还会挡住按钮点击
          (floating ? 'cursor-move select-none' : '')
        }
        data-preview-drag={floating ? '1' : '0'}
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
        title={floating ? '按住此处拖动浮窗' : undefined}
      >
        <span aria-hidden="true">📺</span>
        <h3 className="text-sm font-semibold text-gray-800">大屏实时预览</h3>
        {open ? <span className="text-xs text-gray-400">所见即所得</span> : null}
        {!open ? <span className="text-xs text-amber-600">已关闭</span> : null}
        <span className="flex-1" />
        {/*
          按钮上的 pointerdown 一律 stopPropagation：否则点按钮也会开启拖动，
          在触屏上容易出现「点一下按钮顺手把窗拖走」。
        */}
        {!open ? (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => changeOpen(true)}
            className="rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs text-rose-700 transition-colors hover:bg-rose-100"
            data-testid="preview-open-btn"
            title="重新加载大屏预览（会重新连一条预览通道）"
          >
            ▶ 开启预览
          </button>
        ) : null}
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => setFloating((v) => !v)}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
          data-testid="preview-float-btn"
          title={floating ? '回到控制台网格中显示' : '浮动为画中画，可拖动、可置顶'}
        >
          {floating ? '⧉ 取消浮动' : '⧉ 浮动'}
        </button>
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => changeOpen(false)}
          className="rounded-md border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
          data-testid="preview-close-btn"
          title="关闭预览：卸载预览画面（断开预览通道、不再占用本机资源）；状态带与大屏声音开关仍保留"
        >
          ✕
        </button>
      </div>

      {open ? (
        <div
          className="relative w-full overflow-hidden rounded-md border border-gray-200 bg-black"
          // 16:9 —— 与现场大屏同比例。大屏页现在是「分辨率自适应」的（字号/尺寸都按
          // 设计单位 --u = min(1vw, 1.7778vh) 走），iframe 的视口就是它自己的尺寸，
          // 所以预览天然是现场画面的等比缩略；容器若用别的比例，预览就会变成「另一种
          // 宽高比的大屏」，失去所见即所得的意义（照片的留白、弹幕的疏密都会对不上）。
          style={{ aspectRatio: '16 / 9' }}
          data-preview-stage="1"
        >
          {/* 故意不在 JSX 写死 src：挂载后由 effect 设置 */}
          <iframe
            ref={iframeRef}
            title="大屏实时预览"
            data-preview-frame="1"
            src={src || undefined}
            scrolling="no"
            className="absolute inset-0 h-full w-full"
            onLoad={onFrameLoad}
            // `allow="autoplay"` 是「预览里大屏音乐真能出声」的关键：
            // Chrome 的自动播策略对 **iframe** 还有额外一道闸——父页面拿到过用户激活
            // 也不会自动授予子框架，必须在 iframe 上显式声明 autoplay 权限，
            // 否则预览窗里的 audio.play() 永远被拒（只剩一条静音的时间轴），
            // 表现就是「后台预览的大屏音乐没声音／重新打开大屏控制后设置不生效」。
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          />
        </div>
      ) : (
        // 关闭态占位：**高度固定**（与开启态差得多，但这一行刻意矮），让卡片收成一条。
        // 文案说清「关了什么、没关什么」，免得现场以为「预览关了 = 控制台也瞎了」。
        <div
          className="rounded-md border border-dashed border-gray-300 bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-500"
          data-testid="preview-closed-note"
        >
          预览画面已关闭（预览通道已断开，不再占用本机资源）。现场状态与大屏声音开关照常可用。
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {/* 静音 / 尺寸只对「正在预览」有意义：关掉后隐藏，避免按钮点了没反应 */}
        {open ? (
          <>
            <button
              type="button"
              onClick={toggleMute}
              className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
              title="只静音本机预览窗的声音，现场大屏不受影响（要与现场联动请用右侧「大屏声音」总开关）"
            >
              {muted ? '🔇 预览静音' : '🔊 预览声音'}
            </button>

            <span
              className="inline-flex overflow-hidden rounded-md border border-gray-300"
              title="浮动预览尺寸"
            >
              {SIZE_OPTIONS.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  onClick={() => setSize(o.key)}
                  className={
                    'px-2.5 py-1 text-xs transition-colors ' +
                    (size === o.key ? 'bg-rose-600 text-white' : 'text-gray-600 hover:bg-gray-100')
                  }
                >
                  {o.label}
                </button>
              ))}
            </span>
          </>
        ) : null}

        <span
          className="ml-auto flex items-center gap-2"
          title="大屏声音总开关：关掉后大屏彻底没声音（音乐 / 视频 / 所有声音），切换不打断播放。★ 只管背景音乐请用音乐控制台的喇叭按钮"
        >
          <span className="text-xs text-gray-500">大屏声音</span>
          <button
            type="button"
            role="switch"
            id="screenMasterMuteToggle"
            data-testid="screen-master-mute"
            aria-checked={!masterMute}
            disabled={busy}
            onClick={() => onToggleMasterMute(!masterMute)}
            className={
              'relative h-5 w-10 rounded-full transition-colors disabled:opacity-60 ' +
              (masterMute ? 'bg-gray-300' : 'bg-rose-500')
            }
          >
            <span
              className={
                'absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ' +
                (masterMute ? 'left-0.5' : 'left-[22px]')
              }
            />
          </button>
          <span className="text-xs text-gray-600">{masterMute ? '静音' : '出声'}</span>
        </span>
      </div>

      <StatusBand status={status} polling={polling} photoIndex={photoIndex} />
    </div>
  );

  // 浮动态 portal 到 body：脱离 ConsoleFitScale 的 transform（否则 fixed 以缩放容器为基准、
  // 且会被再缩放一次，拖动落点全错）。内联态原样渲染进网格。
  return floating && mounted ? createPortal(card, document.body) : card;
}
