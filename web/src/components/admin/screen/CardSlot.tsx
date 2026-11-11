'use client';

/**
 * 控制台卡槽（2026-10-27，固定网格下每张卡的外壳）。
 *
 * 只做两件事，卡片本体零改动：
 *   ① **右侧 24px 让位条**：⤢ 弹出钮住在里面，与卡片本体零重叠
 *      （2026-10-27 用户反馈：早先压住了「导入图片 / 导入歌曲 / 刷新」等原按钮）；
 *   ② **self-start**（`selfStart`）：不被网格 stretch 拉高——预览关掉后这张卡
 *      只占状态条那么高，行高交给同行另外两张。
 *
 * 为什么不再有「拖拽换位 / 列档 / 行档」：用户 2026-10-27 要求**恢复固定布局**，
 * 可调网格（GridLayoutGrid）整套下线，卡片顺序与占位回到固定网格。
 *
 * <h3>为什么这里没有 `wide`（跨 2 格）了</h3>
 * 4 列 + 7 张卡必然剩 1 格空位（现在合并成 6 个槽位后第一行仍会空 1 格），一度用「音乐卡跨 2 格」把它补上。
 * 2026-10-28 用户要求「音乐视频图片控制台宽度一致」⇒ 撤回跨格，三张各占 1 格。
 * 三种跨法都试过，没有一种能同时满足「三张媒体卡等宽同行」和「末行填满」：
 *   · 音乐跨 2 格 → 三者不等宽（用户否了）；
 *   · 图片跨 2 格 → 卡片头（上传区 + 分组标签 + 提示）多高 79px，整行抬到 679px，1080p 装不下；
 *   · 视频跨 2 格 → 内部固定 3 列缩略图每格涨到 270px，一屏只看得下一行半。
 * 所以右下角空 1 格是**结构性的**，不是漏排。
 */

import type { ReactNode } from 'react';

interface CardSlotProps {
  /** 与卡片 data-card 一致（⤢ 的 testid 与弹窗标题都按它取） */
  id: string;
  selfStart?: boolean;
  /** 传了才显示 ⤢（弹窗入口）；弹窗内渲染卡片本体时不传，避免递归弹出 */
  onPopup?: (id: string) => void;
  popupTitle?: string;
  children: ReactNode;
}

export default function CardSlot({
  id,
  selfStart = false,
  onPopup,
  popupTitle,
  children,
}: CardSlotProps) {
  return (
    <div
      className={
        // console-panel-body：卡片吃满槽位高度（同行等高靠 grid stretch + height:100% 传导）
        // 右侧 24px 让位条（pr-6）给 ⤢，卡片本体零遮挡
        'console-panel-body group relative overflow-hidden rounded-lg pr-6 ' +
        // 所有卡一律 1 格。**没有通栏档了**（2026-11-03）：3 列下预览一跨满就独占一行，
        // 剩下 5 张卡排 2 行 ⇒ 整页从 1045 涨到 1341px（实测）。关闭预览时只让这张卡
        // `self-start` 收成一条矮条待在自己格里，行高由同行另外两张决定，网格不变高。
        (selfStart ? 'self-start ' : '')
      }
      data-card-slot={id}
    >
      {onPopup ? (
        <button
          type="button"
          className="absolute right-0.5 top-1 z-10 flex h-6 w-5 items-center justify-center rounded border border-gray-200 bg-white/90 text-[11px] leading-none text-gray-500 opacity-0 shadow-sm transition-opacity hover:bg-white hover:text-gray-800 group-hover:opacity-100 focus-visible:opacity-100"
          data-grid-popup={id}
          title={popupTitle ? `把「${popupTitle}」弹出为独立窗口` : '弹出为独立窗口'}
          aria-label="弹出为独立窗口"
          onClick={() => onPopup(id)}
        >
          ⤢
        </button>
      ) : null}
      {children}
    </div>
  );
}
