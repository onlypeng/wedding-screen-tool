'use client';

/**
 * 控制台卡槽（固定网格下每张卡的外壳）。
 *
 * 只做一件事：`selfStart` —— 不被网格 stretch 拉高。预览关掉后这张卡只占状态条那么高，
 * 行高交给同行另外两张，网格不变高。
 *
 * 已下线：拖拽换位 / 列档行档（用户要固定布局）；卡片右上角 ⤢「弹出为独立窗口」
 * （2026-11-11 移除：现场 1080p 一屏要能看完，弹窗反而多一步）。
 *
 * 右下角空 1 格是结构性的：6 张卡在 3 列下正好 2×3 填满，4 列下必然剩 1 格。
 */

import type { ReactNode } from 'react';

interface CardSlotProps {
  /** 与卡片 data-card 一致（验收脚本按它找槽位） */
  id: string;
  selfStart?: boolean;
  children: ReactNode;
}

export default function CardSlot({ id, selfStart = false, children }: CardSlotProps) {
  return (
    <div
      // console-panel-body：卡片吃满槽位高度（同行等高靠 grid stretch + height:100% 传导）
      className={'console-panel-body relative overflow-hidden rounded-lg ' + (selfStart ? 'self-start ' : '')}
      data-card-slot={id}
    >
      {children}
    </div>
  );
}
