'use client';

/**
 * 控制台网格容器（docs/08 §1.1 / §7.1，SC1-FE-1）。
 *
 * 「所有卡片同排一个网格」——本工程按视觉顺序直接渲染 DOM（无需 CSS `order` hack），
 * 无障碍阅读顺序也更合理。
 *
 * <h3>列数（2026-11-03 收回 3 列）</h3>
 * 断点按**视口**算，但要扣掉左侧导航 208px + 内容区 padding：可用宽 ≈ 视口 − 232。
 *   < 880px 1 列 / ≥880 2 列 / **≥1240 3 列**。
 *
 * 为什么从 4 列退回 3 列：卡片总数 7 → 6（环节编排+互动已合并），而用户要求
 * 「不要单独变宽，要与其他控制台宽度一致」——合并卡不能再跨 2 格。6 张卡放进 4 列
 * 必然每行空 1 格（两行共空 2 格），放进 3 列正好 2 × 3 填满。1920 下每列 448px，
 * 比 4 列时的 418px 还宽一点，卡片头不会被挤坏。
 *
 * 早期那条「≥1760 上 4 列」是为 7 张卡服务的，卡片变 6 张后它就是「空两格」的同义词。
 *
 * 卡片顺序（由调用方按 DOM 顺序传入）= 视觉顺序：
 *   预览 → 现场快捷 → 环节编排·互动（合并卡）→ 图片 → 音乐 → 视频。
 */

import type { ReactNode } from 'react';

interface ScreenConsoleGridProps {
  children: ReactNode;
}

export default function ScreenConsoleGrid({ children }: ScreenConsoleGridProps) {
  return (
    <div
      className="grid grid-cols-1 items-stretch gap-2 min-[880px]:grid-cols-2 min-[1240px]:grid-cols-3"
      data-testid="screen-console-grid"
    >
      {children}
    </div>
  );
}
