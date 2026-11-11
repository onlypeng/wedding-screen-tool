'use client';

/**
 * 「抽奖活动」区块外壳 —— **常显卡片，不是折叠面板**。
 *
 * <p>2026-11-09 用户明确要求：布局里**不要再出现「展开 / 折叠」**。原来的
 * `CollapsibleSection` 把②开奖、③中奖名单收在标题后面，代价是：
 * 页面看着只有一行「② 开奖」、其余全是空白，现场要先点开才知道里面有什么，
 * 而且「开奖了没有 / 中奖几个人」这类关键状态被藏进了需要交互才能看到的区域。
 *
 * <p>现在的做法：三块内容全部常显，只保留一条**不可点击**的区块标题
 * （序号 + 标题 + 摘要）。序号与摘要让「这是什么、现在什么状态」一眼看完，
 * 内容不用点、不用等挂载。整页高度也在可控范围（实测三块合计约 520px）。
 */
import type { ReactNode } from 'react';

interface SectionPanelProps {
  /** 稳定锚点（端到端脚本用 `[data-activity-section="draw"]` 找区块） */
  id: string;
  /** 序号，如「①」 */
  index?: string;
  title: string;
  /** 标题右侧的摘要（只用调用方手头已有的数据渲染，不为摘要额外发请求） */
  summary?: ReactNode;
  /** 标题右侧靠边的动作区（可选） */
  action?: ReactNode;
  children: ReactNode;
}

export default function SectionPanel({
  id,
  index,
  title,
  summary,
  action,
  children,
}: SectionPanelProps) {
  return (
    <section
      data-activity-section={id}
      className="rounded-xl border border-gray-200 bg-white"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-gray-100 px-4 py-3">
        {index && (
          <span
            aria-hidden="true"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-rose-50 text-xs font-semibold text-rose-600"
          >
            {index}
          </span>
        )}
        <h3 className="text-sm font-semibold text-gray-900">
          {index ? <span className="sr-only">{index} </span> : null}
          {title}
        </h3>
        {summary !== undefined && summary !== null && (
          <span className="text-xs text-gray-500">{summary}</span>
        )}
        {action ? <div className="ml-auto flex items-center gap-2">{action}</div> : null}
      </div>
      <div className="px-4 py-4">{children}</div>
    </section>
  );
}
