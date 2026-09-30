'use client';

/**
 * 媒体库工具栏（docs/11 §3.3）。
 *
 * 上传（可多选，串行）/ 新建分组 / 新建标签 / 批量管理入口 +
 * 搜索框（关键词）/ 分组下拉（单选）/ 标签 chips（多选，需同时命中）。
 *
 * 「新建分组 / 新建标签」就地展开输入并**创建并应用**于当前选中项（Q3）；
 * 未勾选任何项时给出提示（创建必须有落点，池由数据派生）。
 */

import { useRef, useState } from 'react';
import MediaGroupInput from './MediaGroupInput';
import MediaTagInput from './MediaTagInput';
import { hasActiveFilters } from './mediaLibraryFilter';
import { joinTags } from './mediaLibraryTypes';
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
  onUpload: (files: File[]) => void;
  onToggleBatchMode: () => void;
  onCreateGroupApply: (name: string) => Promise<void>;
  onCreateTagApply: (tagsStr: string) => Promise<void>;
}

const ACCEPT: Record<MediaKind, string> = {
  audio: 'audio/*',
  image: 'image/*',
  video: 'video/*',
};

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
  onUpload,
  onToggleBatchMode,
  onCreateGroupApply,
  onCreateTagApply,
}: MediaLibraryToolbarProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [createMode, setCreateMode] = useState<'group' | 'tag' | null>(null);
  const [groupDraft, setGroupDraft] = useState('');
  const [tagDraft, setTagDraft] = useState<string[]>([]);
  const [applying, setApplying] = useState(false);

  function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    onUpload(files);
    e.target.value = '';
  }

  function toggleTagFilter(tag: string) {
    const set = new Set(filters.tags);
    if (set.has(tag)) set.delete(tag);
    else set.add(tag);
    onFiltersChange({ tags: Array.from(set) });
  }

  async function applyGroup() {
    const name = groupDraft.trim();
    if (!name) return;
    setApplying(true);
    await onCreateGroupApply(name);
    setApplying(false);
    setCreateMode(null);
    setGroupDraft('');
  }

  async function applyTag() {
    const tagsStr = joinTags(tagDraft);
    if (!tagsStr) return;
    setApplying(true);
    await onCreateTagApply(tagsStr);
    setApplying(false);
    setCreateMode(null);
    setTagDraft([]);
  }

  return (
    <div className="mb-3 flex flex-col gap-3">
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
          disabled={busy}
          className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
        >
          上传
        </button>
        <button
          type="button"
          onClick={() => {
            setCreateMode((m) => (m === 'group' ? null : 'group'));
            setGroupDraft('');
          }}
          className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100"
        >
          新建分组
        </button>
        <button
          type="button"
          onClick={() => {
            setCreateMode((m) => (m === 'tag' ? null : 'tag'));
            setTagDraft([]);
          }}
          className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100"
        >
          新建标签
        </button>
        <button
          type="button"
          onClick={onToggleBatchMode}
          className={
            'rounded-md border px-3 py-1.5 text-sm transition-colors ' +
            (batchMode
              ? 'border-rose-300 bg-rose-50 text-rose-700'
              : 'border-gray-300 text-gray-600 hover:bg-gray-100')
          }
        >
          {batchMode ? '退出批量' : '批量管理'}
        </button>
        <span className="ml-auto text-sm text-gray-500">
          {totalCount > 0 ? `共 ${totalCount} 项` : ''}
          {hasActiveFilters(filters) && totalCount > 0 ? ` · 筛出 ${visibleCount} 项` : ''}
          {batchMode ? ` · 已选 ${selectionCount} 项` : ''}
        </span>
      </div>

      {createMode === 'group' ? (
        <div className="rounded-md border border-gray-200 bg-gray-50 p-3">
          <p className="mb-2 text-xs text-gray-500">
            新建分组并应用到已选 {selectionCount} 项（未勾选将无法创建）
          </p>
          <div className="flex items-start gap-2">
            <div className="flex-1">
              <MediaGroupInput value={groupDraft} onChange={setGroupDraft} options={pool.groups} />
            </div>
            <button
              type="button"
              onClick={() => void applyGroup()}
              disabled={applying || !groupDraft.trim() || selectionCount === 0}
              className="rounded bg-rose-600 px-3 py-1.5 text-sm text-white disabled:opacity-60"
            >
              创建并应用
            </button>
          </div>
        </div>
      ) : null}

      {createMode === 'tag' ? (
        <div className="rounded-md border border-gray-200 bg-gray-50 p-3">
          <p className="mb-2 text-xs text-gray-500">
            新建标签（追加）到已选 {selectionCount} 项（未勾选将无法创建）
          </p>
          <div className="flex items-start gap-2">
            <div className="flex-1">
              <MediaTagInput value={tagDraft} onChange={setTagDraft} options={pool.tags} />
            </div>
            <button
              type="button"
              onClick={() => void applyTag()}
              disabled={applying || tagDraft.length === 0 || selectionCount === 0}
              className="rounded bg-rose-600 px-3 py-1.5 text-sm text-white disabled:opacity-60"
            >
              创建并应用
            </button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <input
          value={filters.keyword}
          onChange={(e) => onFiltersChange({ keyword: e.target.value })}
          placeholder="搜索名称 / 文件名 / 分组 / 标签"
          className="min-w-[12rem] flex-1 rounded border border-gray-300 px-2.5 py-1.5 text-sm"
        />
        <select
          value={filters.group}
          onChange={(e) => onFiltersChange({ group: e.target.value })}
          className="rounded border border-gray-300 px-2 py-1.5 text-sm text-gray-700"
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
            className="rounded border border-gray-300 px-2 py-1.5 text-xs text-gray-500 transition-colors hover:bg-gray-100"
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
                    : 'border-gray-300 text-gray-600 hover:bg-gray-100')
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
