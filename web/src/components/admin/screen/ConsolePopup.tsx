'use client';

/**
 * 大屏控制 · 单张控制台弹出窗口（2026-10-26）。
 *
 * 场景：网格里一张卡永远只有那么大（1~3 列 × 1~3 行）。挑照片、翻长歌单、
 * 排环节这些「要空间」的活，临时放大到独立窗口更顺手——用完关掉就回网格。
 *
 * 实现要点：
 *   · **必须 `createPortal(document.body)`**：2026-10-27 之前控制台网格被
 *     `ConsoleFitScale` 的 `transform: scale()` 包着，而 transform 会成为
 *     `position:fixed` 的包含块 ⇒ 不 portal 的话弹窗会被缩放到网格坐标系里、位置全乱
 *     （本项目踩过的老坑）。缩放在 2026-10-27 已下线（见 ScreenControlTab 文件头），
 *     但这条 portal 规矩**保留**：将来任何祖先加了 transform/filter/contain 都会复发。
 *   · 标题栏可拖（pointer capture + 位置夹回视口），位置不持久化——临时窗口，
 *     关掉就忘，下次回到居中。
 *   · Esc / 点遮罩 / ✕ 三种关法：临时窗口的关闭必须零思考成本。
 *   · 内容区包 `.console-popup-body`：卡片根 `.card` 靠 globals.css 那条
 *     `height:100%` 吃满窗口，列表 flex-1 才有意义（与网格里同一套规则）。
 *
 * ⚠️ 弹窗里的卡片是**同一组件的第二个实例**（React 元素可以渲染多处，DOM 只能
 * 在一处）。业务数据来自父级 `ConsoleCtx`（WS/轮询在父级，只有一份）所以两边
 * 显示是一致的；各卡内部的局部态（选中项、滚动位置）各一份，互不干扰。
 * 唯一要注意的是预览卡：两个 iframe 会各拉一遍大屏页面，弹窗期间流量翻倍。
 */

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface ConsolePopupProps {
  /** 弹窗标题（卡片名） */
  title: string;
  onClose: () => void;
  children: ReactNode;
}

/** 窗口与视口边缘的最小间距 */
const EDGE_GAP = 16;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(Math.max(v, lo), Math.max(lo, hi));
}

export default function ConsolePopup({ title, onClose, children }: ConsolePopupProps) {
  const winRef = useRef<HTMLDivElement>(null);
  /** null = 未拖动过（用 CSS 居中）；有值 = 绝对定位到该位置 */
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const posRef = useRef<{ x: number; y: number } | null>(null);
  const grabRef = useRef<{ pointerId: number; dx: number; dy: number } | null>(null);
  const rafRef = useRef(0);
  const latestRef = useRef<{ x: number; y: number } | null>(null);

  const applyPos = useCallback((next: { x: number; y: number }) => {
    const el = winRef.current;
    const w = el?.offsetWidth ?? 0;
    const h = el?.offsetHeight ?? 0;
    const x = clamp(next.x, EDGE_GAP, Math.max(EDGE_GAP, window.innerWidth - w - EDGE_GAP));
    const y = clamp(next.y, EDGE_GAP, Math.max(EDGE_GAP, window.innerHeight - h - EDGE_GAP));
    posRef.current = { x, y };
    setPos({ x, y });
  }, []);

  const onDragStart = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const el = winRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    grabRef.current = { pointerId: event.pointerId, dx: event.clientX - rect.left, dy: event.clientY - rect.top };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // 无 Pointer Capture：指针不离开标题栏也能拖
    }
  }, []);

  const onDragMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const g = grabRef.current;
      if (!g || g.pointerId !== event.pointerId) return;
      latestRef.current = { x: event.clientX - g.dx, y: event.clientY - g.dy };
      if (!rafRef.current) {
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = 0;
          if (latestRef.current) applyPos(latestRef.current);
        });
      }
    },
    [applyPos],
  );

  const onDragEnd = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const g = grabRef.current;
    if (!g || g.pointerId !== event.pointerId) return;
    grabRef.current = null;
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (latestRef.current) applyPos(latestRef.current);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // 未捕获成功时无需释放
    }
  }, [applyPos]);

  // Esc 关闭
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // 视口变化：把窗口夹回可视范围，避免「拖到外面找不回来」
  useEffect(() => {
    const onResize = () => {
      if (posRef.current) applyPos(posRef.current);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [applyPos]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div className="fixed inset-0 z-40" data-testid="console-popup-layer">
      {/* 遮罩：点一下关掉（临时窗口不该拦路） */}
      <div
        className="absolute inset-0 bg-gray-900/30 backdrop-blur-[1px]"
        data-testid="console-popup-mask"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={winRef}
        className="absolute flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-2xl"
        style={{
          // 未拖动过 ⇒ 居中（left/top 50% + translate）；拖动后 ⇒ 绝对定位
          ...(pos
            ? { left: `${pos.x}px`, top: `${pos.y}px` }
            : { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' }),
          width: 'min(1320px, 94vw)',
          height: 'min(88vh, 980px)',
        }}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="console-popup"
        data-title={title}
      >
        {/*
          窗口 chrome 只留最低限度：⠿ + 卡片名 + ✕，高 28px。
          早先还有一行「独立窗口 · 拖标题栏移动」的说明文案，紧贴卡片自己的标题行
          （那行右侧是「导入歌曲 / 刷新」等原功能按钮），两条标题叠在一起显得吵，
          也让人分不清哪个能点（2026-10-27 用户反馈后精简）。
        */}
        <div
          className="flex h-7 shrink-0 cursor-move touch-none items-center gap-1.5 border-b border-gray-100 bg-gray-50 px-2.5"
          data-testid="console-popup-bar"
          title="拖标题栏移动窗口"
          onPointerDown={onDragStart}
          onPointerMove={onDragMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
        >
          <span aria-hidden="true" className="text-[11px] text-gray-300">
            ⠿
          </span>
          <span className="truncate text-[11px] font-medium text-gray-500">{title}</span>
          <button
            type="button"
            className="ml-auto flex h-5 w-5 items-center justify-center rounded text-[11px] leading-none text-gray-500 hover:bg-gray-200 hover:text-gray-800"
            data-testid="console-popup-close"
            onClick={onClose}
            title="关闭（Esc）"
            aria-label="关闭"
          >
            ✕
          </button>
        </div>
        {/* console-popup-body：卡片吃满窗口、列表可拉伸（规则见 globals.css） */}
        <div className="console-popup-body min-h-0 flex-1 overflow-hidden p-2">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
