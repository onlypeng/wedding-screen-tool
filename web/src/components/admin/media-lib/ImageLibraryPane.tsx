'use client';

/**
 * 图片子 Tab（docs/11 §3.3）：网格 + 放大预览。
 *
 * 缩略图直连 `/image/raw/{id}`（不复用 Base64）；批量模式显示勾选角标；
 * 卡片展示分组/标签角标、大屏可用角标；悬浮操作：预览 / 下载 / 编辑 / 删除。
 */

import { useState } from 'react';
import { formatFileSize, imageRawSrc } from '@/lib/adminApi';
import { ListEmpty } from '../ListStates';
import type { MediaRow } from './mediaLibraryTypes';

interface ImageLibraryPaneProps {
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

export default function ImageLibraryPane({
  rows,
  selection,
  batchMode,
  busy,
  onToggleSelect,
  onEdit,
  onDelete,
  onDownload,
  onToggleScreen,
}: ImageLibraryPaneProps) {
  const [preview, setPreview] = useState<MediaRow | null>(null);

  if (rows.length === 0) {
    return <ListEmpty text="没有匹配的图片，试试重置筛选或点击「上传」添加图片。" />;
  }

  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {rows.map((row) => (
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
                className="block aspect-square w-full cursor-zoom-in"
                title={batchMode ? '点击勾选' : '点击放大预览'}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- 直连 /image/raw/{id} 原始字节 */}
                <img
                  src={imageRawSrc(row.url, row.id)}
                  alt={row.filename}
                  loading="lazy"
                  decoding="async"
                  className="h-full w-full object-cover transition-transform group-hover:scale-105"
                />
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
                {formatFileSize(row.meta ?? 0)} · #{row.id}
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
        ))}
      </div>

      {preview ? (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/70 p-4"
          onClick={() => setPreview(null)}
          role="dialog"
          aria-modal="true"
          aria-label={preview.filename}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- 直连原始字节 */}
          <img
            src={imageRawSrc(preview.url, preview.id)}
            alt={preview.filename}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[80vh] max-w-[80vw] rounded-md object-contain"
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
