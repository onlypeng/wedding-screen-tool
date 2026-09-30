'use client';

/** 列表三态复用组件：Loading 骨架屏 / Error（重试）/ Empty（暂无数据），PRD P1-F10 */

/** 加载骨架屏 */
export function ListLoading({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-label="加载中">
      {Array.from({ length: rows }, (_, i) => (
        <div
          key={i}
          className="flex items-center gap-3 rounded-md border border-gray-100 bg-white p-3"
        >
          <div className="h-10 w-10 shrink-0 animate-pulse rounded-full bg-gray-200" />
          <div className="flex-1 space-y-2">
            <div className="h-3.5 w-1/3 animate-pulse rounded bg-gray-200" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-gray-100" />
          </div>
          <div className="h-6 w-11 animate-pulse rounded-full bg-gray-200" />
        </div>
      ))}
    </div>
  );
}

/** 错误态：展示原因 + 重试按钮 */
export function ListError({
  message = '加载失败，请稍后重试',
  onRetry,
}: {
  message?: string;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-md border border-red-100 bg-red-50 p-8 text-center">
      <p className="text-sm text-red-600">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md border border-red-300 px-4 py-1.5 text-sm text-red-600 transition-colors hover:bg-red-100"
        >
          重试
        </button>
      )}
    </div>
  );
}

/** 空态 */
export function ListEmpty({ text = '暂无数据' }: { text?: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-dashed border-gray-200 bg-white p-10 text-center">
      <span aria-hidden="true" className="text-2xl">
        🎐
      </span>
      <p className="text-sm text-gray-500">{text}</p>
    </div>
  );
}

/**
 * 分页控件（P2-05/P2-08 等列表复用）。
 *
 * 由后端 `PageResultDto{total,pages}` 驱动：展示「第 X / Y 页 · 共 N 条」，
 * 并提供上一页/下一页；首页禁用「上一页」、末页禁用「下一页」，需要调用方在
 * 切换时重置为加载态即可。
 */
export function Pager({
  page,
  pages,
  total,
  unit = '条',
  loading = false,
  onChange,
}: {
  page: number;
  pages: number;
  total: number;
  /** 数量单位，如「条」「人」「张」 */
  unit?: string;
  loading?: boolean;
  onChange: (nextPage: number) => void;
}) {
  const totalPages = Math.max(1, pages);
  return (
    <div className="mt-5 flex items-center justify-center gap-3 text-sm text-gray-500">
      <button
        type="button"
        disabled={loading || page <= 1}
        onClick={() => onChange(page - 1)}
        className="rounded-md border border-gray-300 px-3 py-1.5 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50"
      >
        上一页
      </button>
      <span>
        第 {page} / {totalPages} 页 · 共 {total} {unit}
      </span>
      <button
        type="button"
        disabled={loading || page >= totalPages}
        onClick={() => onChange(page + 1)}
        className="rounded-md border border-gray-300 px-3 py-1.5 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50"
      >
        下一页
      </button>
    </div>
  );
}
