'use client';

/**
 * 邀请函**手机预览画幅**（从 InviteEditor 里提出来，由 InviteTab 直接摆位）。
 *
 * <p>为什么要提出来：它此前是 `InviteEditor` 的右列，于是「右侧」只是编辑器那一段的高度 ——
 * 上面的模板选择、下面的分享卡片各占一条通栏，页面被切成三段，预览下面留一大块空白。
 * 提出来之后，右列是**整页**的右侧：预览 `sticky` 在滚动时始终跟着，
 * 这一列也只放它，不再塞别的卡片。
 *
 * <p><b>画幅按可用高度缩放，比例恒定 390×844</b>：写死 390×844 在 1080p 屏上要占掉
 * 整屏高度还带滚动条；而只写 `aspect-ratio` + `max-width` 的话，宽度被压时高度不回落，
 * 画幅会变成又窄又高的一条。这里高度取 `min(844px, 100vh - 余量)`、宽度由比例推出。
 *
 * <p><b>★ iframe 固定 390×844 再 scale（2026-11-04）</b>：以前 iframe 撑满画幅，
 * 于是画幅在 1080p 上只有 338×732 —— 模板按 390 宽写的字号挤进 338 里，
 * 相对比例比真机**大 15%**，编辑时看着刚好的字到了手机偏小。
 * 现在 iframe 恒定 390×844（真机基准），外层 `transform: scale(画幅宽/390)`，
 * 与管理台、`/invite/frame.html` 三处同一套算法，所见即所得才真正成立。
 */

import { useEffect, useRef, type RefObject } from 'react';

/** 画幅比例（真机 390×844 ≈ 9:19.5）；与管理台编辑器、桌面壳三处同一个值 */
export const FRAME_RATIO = '390 / 844';

/** 画幅高度：不超过真机高度，也不超过视口减去上下留白 */
export const FRAME_HEIGHT = 'min(844px, calc(100vh - 7rem))';

interface InvitePreviewPaneProps {
  /** 预览地址（含 __edit / __draft / 定位参数） */
  src: string;
  /**
   * iframe 引用：classic 的编辑桥（高亮 / 点选槽位 / 翻页）要直接操作它的文档。
   *
   * 类型与 `useRef<HTMLIFrameElement>(null)` 的返回值保持一致（`RefObject<HTMLIFrameElement>`）——
   * 写成 `RefObject<HTMLIFrameElement | null>` 会与 `<iframe ref>` 要求的类型对不上。
   */
  frameRef: RefObject<HTMLIFrameElement>;
  onLoad: () => void;
  /** 排版模式：照片全部可见可点（与宾客所见相对） */
  revealAll: boolean;
  onToggleReveal: () => void;
}

export default function InvitePreviewPane({
  src,
  frameRef,
  onLoad,
  revealAll,
  onToggleReveal,
}: InvitePreviewPaneProps) {
  const boxRef = useRef<HTMLDivElement>(null);

  /*
    把 390×844 的 iframe 等比缩到画幅大小。
    以前 iframe 是 `width:100%; height:100%` 撑满画幅的：1080p 下画幅只有 338×732，
    模板按 390 宽写的字号挤进 338 里 ⇒ 相对比例比真机大 15%，编辑时看着刚好的字
    到手机上偏小。固定基准再缩放，与管理台、`/invite/frame.html` 三处算法一致。
  */
  useEffect(() => {
    const box = boxRef.current;
    const frame = frameRef.current;
    if (!box || !frame) return;
    const fit = () => {
      const k = box.clientWidth / 390;
      if (isFinite(k) && k > 0) frame.style.transform = `scale(${k})`;
    };
    fit();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    ro?.observe(box);
    window.addEventListener('resize', fit);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [frameRef]);

  return (
    <aside data-testid="invite-preview" className="shrink-0 lg:sticky lg:top-4">
      {/* 画幅标题行：左「实时预览」+ 比例说明，右「排版/动画」切换（原来只有右侧一个按钮，看着像孤立的开关） */}
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-medium text-gray-600">实时预览</div>
          <div className="text-[11px] text-gray-400">390 × 844 · 与手机一致</div>
        </div>
        <button
          type="button"
          onClick={onToggleReveal}
          aria-pressed={revealAll}
          data-testid="invite-reveal-toggle"
          className={
            'rounded border px-2.5 py-1 text-xs transition-colors ' +
            (revealAll
              ? 'border-rose-400 bg-rose-50 text-rose-600'
              : 'border-gray-300 text-gray-600 hover:bg-gray-100')
          }
        >
          {revealAll ? '📐 排版模式' : '🎬 动画预览'}
        </button>
      </div>
      <div
        ref={boxRef}
        data-testid="invite-preview-frame"
        className="overflow-hidden rounded-[28px] border-4 border-gray-800 bg-black shadow-xl"
        style={{ height: FRAME_HEIGHT, aspectRatio: FRAME_RATIO, width: 'auto', maxWidth: '100%' }}
      >
        <iframe
          ref={frameRef}
          title="邀请函实时预览"
          src={src}
          onLoad={onLoad}
          style={{
            width: '390px',
            height: '844px',
            border: 'none',
            display: 'block',
            background: '#fff',
            transformOrigin: 'top left',
          }}
        />
      </div>
    </aside>
  );
}
