'use client';

/**
 * 批量操作条（docs/11 §3.3 / §4.3，batchMode 时显示）。
 *
 * 已选 N 项 [全选本筛选 / 清空] | 下载 · 批量设置（分组/标签） · 批量删除 · 退出批量。
 * 批量删除由父级弹二次确认（列出数量）；下载不打包 zip（逐个触发）。
 *
 * <p>「大屏可用」已从批量设置里移除：进不进大屏属于「大屏控制」的职责，媒体库只管文件。
 */

interface MediaBatchBarProps {
  selectedCount: number;
  allVisibleSelected: boolean;
  busy: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  onDownload: () => void;
  onBatchEdit: () => void;
  onDelete: () => void;
  onExit: () => void;
}

export default function MediaBatchBar({
  selectedCount,
  allVisibleSelected,
  busy,
  onSelectAll,
  onClear,
  onDownload,
  onBatchEdit,
  onDelete,
  onExit,
}: MediaBatchBarProps) {
  const disabled = selectedCount === 0 || busy;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2">
      <span className="text-sm font-medium text-rose-700">已选 {selectedCount} 项</span>
      <button
        type="button"
        onClick={onSelectAll}
        disabled={allVisibleSelected || busy}
        className="rounded border border-rose-300 px-2 py-0.5 text-xs text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-60"
      >
        全选本筛选
      </button>
      <button
        type="button"
        onClick={onClear}
        disabled={selectedCount === 0 || busy}
        className="rounded border border-rose-300 px-2 py-0.5 text-xs text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-60"
      >
        清空
      </button>

      <span className="mx-1 h-4 w-px bg-rose-200" aria-hidden="true" />

      <button
        type="button"
        onClick={onDownload}
        disabled={disabled}
        className="rounded border border-gray-300 bg-white px-2 py-0.5 text-xs text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-60"
      >
        下载
      </button>
      <button
        type="button"
        onClick={onBatchEdit}
        disabled={disabled}
        className="rounded border border-gray-300 bg-white px-2 py-0.5 text-xs text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-60"
      >
        批量设置
      </button>
      <button
        type="button"
        onClick={onDelete}
        disabled={disabled}
        className="rounded border border-red-300 bg-white px-2 py-0.5 text-xs text-red-600 transition-colors hover:bg-red-50 disabled:opacity-60"
      >
        批量删除
      </button>

      <button
        type="button"
        onClick={onExit}
        className="ml-auto rounded border border-gray-300 bg-white px-2 py-0.5 text-xs text-gray-500 transition-colors hover:bg-gray-50"
      >
        退出批量
      </button>
    </div>
  );
}
