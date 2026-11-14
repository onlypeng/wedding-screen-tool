'use client';

/**
 * 媒体库工具栏（docs/11 §3.3）。
 *
 * 上传（可多选，串行）/ 标签 · 分组管理 / 批量管理 + 搜索框 + 分组下拉 + 标签 chips。
 *
 * <p>★ 这里**没有任何会展开/收起的面板**：早先「新建分组 / 新建标签」是在工具栏里就地展开
 * 输入框再「创建并应用」，既把工具栏撑成两块，又与「批量设置」窗口做同一件事（两个入口）。
 * 现在创建/改名/删除全在「标签 · 分组」窗口里（新增走独立表单），给资源批量设分组/加标签
 * 走「批量管理 → 批量设置」（也是窗口）。
 */

import { useRef } from 'react';
import { hasActiveFilters } from './mediaLibraryFilter';
import type { MediaFilters, MediaKind, MediaPools } from './mediaLibraryTypes';

interface MediaLibraryToolbarProps {
  kind: MediaKind;
  filters: MediaFilters;
  onFiltersChange: (patch: Partial<MediaFilters>) => void;
  onResetFilters: () => void;
  pool: MediaPools;
  totalCount: number;
  visibleCount: number;
  selectionCount: number;
  batchMode: boolean;
  busy: boolean;
  /** 是否有上传批次正在跑（上传期间禁用「上传」按钮） */
  uploading: boolean;
  onUpload: (files: File[]) => void;
  onToggleBatchMode: () => void;
  /**
   * 存量一键治理（P0-2 收尾）：仅图片类传入。把库里超限的图按上传同一套规则
   * 原地重编码（id 不变、引用不断、幂等）。治理期间按钮禁用。
   */
  onClampExisting?: () => void;
  clampBusy?: boolean;
  /** 打开「标签管理」弹窗（汇总本库标签，支持重命名 / 删除） */
  onOpenTagManager: () => void;
}

const ACCEPT: Record<MediaKind, string> = {
  audio: 'audio/*',
  image: 'image/*',
  video: 'video/*',
};

const BTN_GHOST =
  'rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50';
const INPUT =
  'rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm transition-colors focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-100';

export default function MediaLibraryToolbar({
  kind,
  filters,
  onFiltersChange,
  onResetFilters,
  pool,
  totalCount,
  visibleCount,
  selectionCount,
  batchMode,
  busy,
  uploading,
  onUpload,
  onToggleBatchMode,
  onClampExisting,
  clampBusy,
  onOpenTagManager,
}: MediaLibraryToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    // 先取文件再清空 value：让同一个文件能被再次选择（否则 input 认为值没变，onChange 不再触发）
    e.target.value = '';
    // 上传进行中忽略新选择：连点「上传」不会把文件传两遍
    if (files.length === 0 || uploading) return;
    onUpload(files);
  }

  function toggleTagFilter(tag: string) {
    const set = new Set(filters.tags);
    if (set.has(tag)) set.delete(tag);
    else set.add(tag);
    onFiltersChange({ tags: Array.from(set) });
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-gray-200 bg-white p-3">
      {/* 主操作行 */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPT[kind]}
          multiple
          onChange={onPickFiles}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={busy || uploading}
          /* min-w 固定宽度：文案在「上传 / 上传中…」之间切换时按钮不跳宽，避免点击抖动 */
          className="min-w-[5.5rem] rounded-lg bg-rose-600 px-4 py-1.5 text-center text-sm font-medium text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {uploading ? '上传中…' : '＋ 上传'}
        </button>
        <button
          type="button"
          onClick={onOpenTagManager}
          title="汇总本库的标签与分组：新建 / 重命名 / 删除 / 搜索"
          data-testid="tag-manager-open"
          className={BTN_GHOST}
        >
          标签 · 分组
        </button>
        <button
          type="button"
          onClick={onToggleBatchMode}
          className={
            'rounded-lg border px-3 py-1.5 text-sm transition-colors ' +
            (batchMode
              ? 'border-rose-300 bg-rose-50 text-rose-700'
              : 'border-gray-200 text-gray-600 hover:border-gray-300 hover:bg-gray-50')
          }
        >
          {batchMode ? '退出批量' : '批量管理'}
        </button>
        {kind === 'image' && onClampExisting ? (
          <button
            type="button"
            data-testid="clamp-existing"
            onClick={onClampExisting}
            disabled={busy || clampBusy}
            title="把库里超过 1920 边的图按上传同一套规则原地压缩（id 不变，引用不会断；已合规的图不会动）"
            className="rounded-lg border border-amber-200 px-3 py-1.5 text-sm text-amber-700 transition-colors hover:border-amber-300 hover:bg-amber-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {clampBusy ? '治理中…' : '治理存量超大图'}
          </button>
        ) : null}
        <span className="ml-auto text-xs text-gray-400">
          {totalCount > 0 ? `共 ${totalCount} 项` : ''}
          {hasActiveFilters(filters) && totalCount > 0 ? ` · 筛出 ${visibleCount} 项` : ''}
          {batchMode ? ` · 已选 ${selectionCount} 项` : ''}
        </span>
      </div>

      {/* 筛选行 */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={filters.keyword}
          onChange={(e) => onFiltersChange({ keyword: e.target.value })}
          placeholder="搜索名称 / 文件名 / 分组 / 标签"
          className={`min-w-[12rem] flex-1 ${INPUT}`}
        />
        <select
          value={filters.group}
          onChange={(e) => onFiltersChange({ group: e.target.value })}
          className={`${INPUT} text-gray-700`}
        >
          <option value="">全部分组</option>
          {pool.groups.map((group) => (
            <option key={group} value={group}>
              {group}
            </option>
          ))}
        </select>
        {hasActiveFilters(filters) ? (
          <button
            type="button"
            onClick={onResetFilters}
            className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs text-gray-500 transition-colors hover:border-gray-300 hover:bg-gray-50"
          >
            重置筛选
          </button>
        ) : null}
      </div>

      {pool.tags.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {pool.tags.map((tag) => {
            const on = filters.tags.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                onClick={() => toggleTagFilter(tag)}
                className={
                  'rounded-full border px-2.5 py-0.5 text-xs transition-colors ' +
                  (on
                    ? 'border-rose-500 bg-rose-500 text-white'
                    : 'border-gray-200 text-gray-600 hover:border-gray-300 hover:bg-gray-50')
                }
              >
                {tag}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
