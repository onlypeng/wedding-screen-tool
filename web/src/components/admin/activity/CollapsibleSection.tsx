'use client';

/**
 * 可折叠区块外壳（用于「抽奖活动」三合一页）。
 *
 * 职责：
 * - 渲染折叠标题（序号 + 标题 + 可选摘要）与展开箭头；
 * - 维护展开态（组件内 state，不持久化）；
 * - **内容懒挂载**：折叠期不渲染 children —— 子 Section 的 `useEffect` 因此不会触发，
 *   从而避免折叠段发出多余请求（参与合并的核心约束）。
 *
 * 注意：`summary` 只能由调用方用「手头已有数据」计算（如活动列表里的计数），
 * 不得为了显示摘要而额外发起请求。
 */
import { useState, type ReactNode } from 'react';

interface CollapsibleSectionProps {
  /** 序号前缀，如「①」；省略则不渲染 */
  index?: string;
  /** 区块标题 */
  title: string;
  /** 标题右侧摘要（可为空；仅用已有数据渲染） */
  summary?: ReactNode;
  /** 是否默认展开；默认折叠（false） */
  defaultOpen?: boolean;
  children: ReactNode;
}

export default function CollapsibleSection({
  index,
  title,
  summary,
  defaultOpen = false,
  children,
}: CollapsibleSectionProps) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-gray-50"
      >
        <span className="min-w-0 text-base font-semibold text-gray-900">
          {index && <span className="mr-1.5 text-gray-400">{index}</span>}
          {title}
          {summary !== undefined && summary !== null && (
            <span className="ml-2 text-sm font-normal text-gray-500">{summary}</span>
          )}
        </span>
        <svg
          className={
            'h-4 w-4 shrink-0 text-gray-400 transition-transform ' + (open ? 'rotate-180' : '')
          }
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 11.17l3.71-3.94a.75.75 0 1 1 1.08 1.04l-4.25 4.5a.75.75 0 0 1-1.08 0l-4.25-4.5a.75.75 0 0 1 .02-1.06Z"
            clipRule="evenodd"
          />
        </svg>
      </button>

      {open && <div className="border-t border-gray-100 px-4 py-4">{children}</div>}
    </div>
  );
}
