'use client';

/**
 * 图片子 Tab：网格 + 放大预览。
 *
 * <p>格子用**缩略图**（`/image/thumb/{id}`）而不是原图：现场一张 PNG 就有 21 MB，
 * 直连原图会让整面墙迟迟出不来、个别格子一直空着；点开放大的那张才是原图。
 *
 * <p>本页只管文件（预览 / 下载 / 编辑 / 删除）。「哪张进大屏照片墙」在「大屏控制」
 * 的图片控制台里选——同一个开关有两个入口时，现场最容易点错还没人知道以哪边为准。
 */

import { useState } from 'react';
import { formatFileSize, imageRawSrc, imageThumbSrc } from '@/lib/adminApi';
import { ListEmpty } from '../ListStates';
import { useDragSelect } from './useDragSelect';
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
}: ImageLibraryPaneProps) {
  const [preview, setPreview] = useState<MediaRow | null>(null);

  /** 拖拉多选（仅批量模式）：一次上传几十张时，按住起点划过一片即可整批勾选 */
  const drag = useDragSelect({
    enabled: batchMode,
    isSelected: (id) => selection.has(id),
    toggle: onToggleSelect,
  });

  if (rows.length === 0) {
    return <ListEmpty text="没有匹配的图片，试试重置筛选或点击「上传」添加图片。" />;
  }

  return (
    <div>
      {batchMode ? (
        <p className="mb-3 rounded-lg bg-gray-50 px-3 py-2 text-[11px] text-gray-500">
          按住鼠标拖过一片可批量勾选（起点未选中 = 整趟加选，起点已选中 = 整趟减选）。
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {rows.map((row) => {
          const selected = selection.has(row.id);
          return (
            <div
              key={row.id}
              onPointerDown={drag.onItemPointerDown(row.id)}
              onPointerEnter={drag.onItemPointerEnter(row.id)}
              className={
                'group flex flex-col overflow-hidden rounded-xl border bg-white transition-all ' +
                (selected
                  ? 'border-rose-400 ring-2 ring-rose-100'
                  : 'border-gray-200 hover:-translate-y-0.5 hover:border-rose-200 hover:shadow-md')
              }
            >
              <div className="relative bg-gray-50">
                <button
                  type="button"
                  onClick={() => {
                    if (batchMode) {
                      // 拖选已在 pointerdown 里处理过这一下，别再切一次
                      if (drag.consumeClick()) return;
                      onToggleSelect(row.id);
                      return;
                    }
                    setPreview(row);
                  }}
                  className="block aspect-square w-full cursor-zoom-in"
                  title={batchMode ? '点击勾选' : '点击放大预览'}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- 列表位专用缩略图，原图可能 20MB+ */}
                  <img
                    src={imageThumbSrc(row.id, 480)}
                    alt={row.filename}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                  />
                </button>

                {batchMode ? (
                  <span
                    aria-hidden="true"
                    className={
                      'absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full text-[11px] shadow ' +
                      (selected ? 'bg-rose-600 text-white' : 'bg-black/35 text-white')
                    }
                  >
                    {selected ? '✓' : ''}
                  </span>
                ) : null}
              </div>

              <div className="flex flex-1 flex-col gap-1.5 p-2.5">
                <p className="truncate text-[13px] font-medium text-gray-800" title={row.filename}>
                  {row.displayName}
                </p>
                <p className="text-[11px] text-gray-400">
                  {formatFileSize(row.meta ?? 0)} · #{row.id}
                </p>

                {row.groupName || row.tags.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1">
                    {row.groupName ? (
                      <span className="rounded-md bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-600">
                        {row.groupName}
                      </span>
                    ) : null}
                    {row.tags.map((tag) => (
                      <span key={tag} className="rounded-md bg-sky-50 px-1.5 py-0.5 text-[11px] text-sky-600">
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : null}

                {/* 按操作按钮不该起拖选：掐断冒泡，否则「点一下删除」会顺手把这张也勾上 */}
                <div
                  className="mt-auto flex flex-wrap items-center gap-1 pt-1"
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => onDownload(row)}
                    className="rounded-md border border-gray-200 px-1.5 py-0.5 text-[11px] text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50"
                  >
                    下载
                  </button>
                  <button
                    type="button"
                    onClick={() => onEdit(row)}
                    data-testid="media-edit-btn"
                    className="rounded-md border border-gray-200 px-1.5 py-0.5 text-[11px] text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50"
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(row)}
                    disabled={busy}
                    className="rounded-md border border-red-200 px-1.5 py-0.5 text-[11px] text-red-600 transition-colors hover:bg-red-50 disabled:opacity-60"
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
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setPreview(null)}
          role="dialog"
          aria-modal="true"
          aria-label={preview.filename}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- 放大看原图 */}
          <img
            src={imageRawSrc(preview.url, preview.id)}
            alt={preview.filename}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[80vh] max-w-[80vw] rounded-lg object-contain shadow-2xl"
          />
          <button
            type="button"
            onClick={() => setPreview(null)}
            className="absolute right-4 top-4 rounded-full bg-white/90 px-3 py-1 text-sm text-gray-700 transition-colors hover:bg-white"
          >
            关闭
          </button>
        </div>
      ) : null}
    </div>
  );
}
