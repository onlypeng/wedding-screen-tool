'use client';

/**
 * 控制台 3 列网格容器（docs/08 §1.1 / §7.1，SC1-FE-1）。
 *
 * 「所有卡片同排一个网格」——本工程按视觉顺序直接渲染 DOM（无需 CSS `order` hack），
 * 无障碍阅读顺序也更合理。响应式：3 列 → ≤1024px 2 列 → ≤768px 1 列。
 *
 * 卡片顺序（由调用方按 DOM 顺序传入）= 视觉顺序：
 *   预览 → 现场快捷 → 环节编排 → 图片控制台 → 音乐控制台 → 视频控制台。
 */

import type { ReactNode } from 'react';

interface ScreenConsoleGridProps {
  children: ReactNode;
}

export default function ScreenConsoleGrid({ children }: ScreenConsoleGridProps) {
  return (
    <div
      className="grid grid-cols-3 gap-4 max-lg:grid-cols-2 max-md:grid-cols-1"
      data-testid="screen-console-grid"
    >
      {children}
    </div>
  );
}
