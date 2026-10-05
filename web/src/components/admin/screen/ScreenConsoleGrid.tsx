'use client';

/**
 * 控制台 3 列网格容器（docs/08 §1.1 / §7.1，SC1-FE-1）。
 *
 * 「所有卡片同排一个网格」——本工程按视觉顺序直接渲染 DOM（无需 CSS `order` hack），
 * 无障碍阅读顺序也更合理。
 *
 * 响应式断点（**按视口**，但要扣掉左侧导航占的宽度）：
 *   导航改成左侧后，内容区实际可用宽度 = 视口 − 导航 208px − 容器内边距，
 *   比原来（顶部 Tab 条）少了约 208px。若沿用旧的 `lg=1024` 临界点，
 *   1024 屏上会算出 3 × 250px 的窄卡——按钮挤成一团。
 *   故临界点整体上移一档：<880px 1 列 / ≥880px 2 列 / ≥1240px 3 列。
 *   （880 时 2 列各约 346px，1240 时 3 列各约 317px，均不低于卡片可用下限。）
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
      className="grid grid-cols-1 gap-2 min-[880px]:grid-cols-2 min-[1240px]:grid-cols-3"
      data-testid="screen-console-grid"
    >
      {children}
    </div>
  );
}
