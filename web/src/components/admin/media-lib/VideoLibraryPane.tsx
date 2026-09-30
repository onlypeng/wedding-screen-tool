'use client';

/**
 * 视频子 Tab（docs/11 §3.3）：网格 + 首帧预览，点击播放。
 *
 * 缩略用 `<video src={url}#t=0.5 preload="metadata" muted>` 取首帧（零依赖）；
 * 点击卡片打开预览弹层播放（`/media/raw/{id}` 支持 Range，可拖动）。
 * 卡片展示时长、分组/标签、大屏可用角标与 下载/编辑/删除 操作。
 */

import { useState } from 'react';
import { mediaRawSrc } from '@/lib/adminApi';
import { ListEmpty } from '../ListStates';
import type { MediaRow } from './mediaLibraryTypes';

interface VideoLibraryPaneProps {
  rows: MediaRow[];
  selection: Set<number>;
  batchMode: boolean;
  busy: boolean;
  onToggleSelect: (id: number) => void;
  onEdit: (row: MediaRow) => void;
  onDelete: (row: MediaRow) => void;
  onDownload: (row: MediaRow) => void;
  onToggleScreen: (row: MediaRow) => void;
}

/** 毫秒 → `m:ss`（未知返回空串） */
function formatDuration(ms: number | null): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '';
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export default function VideoLibraryPane({
  rows,
  selection,
  batchMode,
  busy,
  onToggleSelect,
  onEdit,
  onDelete,
  onDownload,
  onToggleScreen,
}: VideoLibraryPaneProps) {
  const [preview, setPreview] = useState<MediaRow | null>(null);

  if (rows.length === 0) {
    return <ListEmpty text="没有匹配的视频，试试重置筛选或点击「上传」添加视频。" />;
  }

  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {rows.map((row) => {
          const src = mediaRawSrc(row.url, row.id);
          return (
            <div
              key={row.id}
              className={
                'group overflow-hidden rounded-md border bg-white ' +
                (selection.has(row.id) ? 'border-rose-500' : 'border-gray-200')
              }
            >
              <div className="relative">
                <button
                  type="button"
                  onClick={() => (batchMode ? onToggleSelect(row.id) : setPreview(row))}
                  className="block aspect-video w-full bg-black"
                  title={batchMode ? '点击勾选' : '点击播放'}
                >
                  {/* eslint-disable-next-line jsx-a11y/media-has-caption -- 首帧静音预览 */}
                  <video
                    src={`${src}#t=0.5`}
                    preload="metadata"
                    muted
                    className="h-full w-full object-cover"
                  />
                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-black/50 text-white">
                      ▶
                    </span>
                  </span>
                </button>
                {batchMode ? (
                  <span
                    aria-hidden="true"
                    className={
                      'absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full text-xs ' +
                      (selection.has(row.id) ? 'bg-rose-600 text-white' : 'bg-black/40 text-white')
                    }
                  >
                    {selection.has(row.id) ? '✓' : ''}
                  </span>
                ) : null}
                {row.screenEnabled ? (
                  <span className="absolute left-1 top-1 rounded bg-rose-600 px-1 text-[10px] text-white">
                    大屏库
                  </span>
                ) : null}
              </div>
              <div className="p-2">
                <p className="truncate text-xs text-gray-700" title={row.filename}>
                  {row.displayName}
                </p>
                <p className="text-[11px] text-gray-400">
                  {formatDuration(row.meta) || '时长未知'} · #{row.id}
                </p>
                {row.groupName || row.tags.length > 0 ? (
                  <div className="mt-1 flex flex-wrap items-center gap-1 text-[11px]">
                    {row.groupName ? (
                      <span className="rounded bg-gray-100 px-1.5 py-0.5 text-gray-600">
                        {row.groupName}
                      </span>
                    ) : null}
                    {row.tags.map((tag) => (
                      <span key={tag} className="rounded bg-blue-50 px-1.5 py-0.5 text-blue-600">
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className="mt-2 flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onToggleScreen(row)}
                    disabled={busy}
                    className={
                      'rounded border px-1.5 py-0.5 text-[11px] transition-colors disabled:opacity-60 ' +
                      (row.screenEnabled
                        ? 'border-rose-300 bg-rose-50 text-rose-700'
                        : 'border-gray-300 text-gray-600 hover:bg-gray-100')
                    }
                  >
                    {row.screenEnabled ? '移出大屏' : '加入大屏'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDownload(row)}
                    className="rounded border border-gray-300 px-1.5 py-0.5 text-[11px] text-gray-600 transition-colors hover:bg-gray-100"
                  >
                    下载
                  </button>
                  <button
                    type="button"
                    onClick={() => onEdit(row)}
                    className="rounded border border-gray-300 px-1.5 py-0.5 text-[11px] text-gray-600 transition-colors hover:bg-gray-100"
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(row)}
                    className="rounded border border-red-200 px-1.5 py-0.5 text-[11px] text-red-600 transition-colors hover:bg-red-50"
                  >
                    删除
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {preview ? (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setPreview(null)}
          role="dialog"
          aria-modal="true"
          aria-label={preview.filename}
        >
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <video
            src={mediaRawSrc(preview.url, preview.id)}
            controls
            autoPlay
            onClick={(e) => e.stopPropagation()}
            className="max-h-[80vh] max-w-[80vw] rounded-md bg-black"
          />
          <button
            type="button"
            onClick={() => setPreview(null)}
            className="absolute right-4 top-4 rounded-full bg-white/90 px-3 py-1 text-sm text-gray-700 hover:bg-white"
          >
            关闭
          </button>
        </div>
      ) : null}
    </div>
  );
}
