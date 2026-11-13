'use client';

/**
 * 视频子 Tab：网格 + 首帧预览，点击播放。
 *
 * <p>缩略用公共 {@link VideoThumb}：只画首帧、**任何设备都不播放**（以前这里是
 * `<video src={url}#t=0.5>` —— `#t=` 是「从 0.5 秒开始播」的媒体片段语义，手机上
 * 一进媒体库十几个格子就一起播起来，见 VideoThumb 的注释）。
 *
 * <p>点击卡片打开放大层播放（`/media/raw/{id}` 支持 Range，可拖动）。★ 放大层在
 * **手机上不自动播**：那是触屏，用户常常只是点开看一眼，自动播既耗流量又打断人；
 * 桌面照旧自动播（点开就是想看）。
 *
 * <p>本页只管文件（播放 / 下载 / 编辑 / 删除）。「哪段进大屏视频库」在「大屏控制」
 * 的视频控制台里选。
 */

import { useEffect, useRef, useState } from 'react';
import { mediaRawSrc } from '@/lib/adminApi';
import { isTouchDevice } from '@/lib/touchDevice';
import VideoThumb from '../VideoThumb';
import { ListEmpty } from '../ListStates';
import { useDragSelect } from './useDragSelect';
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
}: VideoLibraryPaneProps) {
  const [preview, setPreview] = useState<MediaRow | null>(null);
  const previewRef = useRef<HTMLVideoElement>(null);

  /** 拖拉多选（仅批量模式） */
  const drag = useDragSelect({
    enabled: batchMode,
    isSelected: (id) => selection.has(id),
    toggle: onToggleSelect,
  });

  /**
   * 关闭放大层：先把声音停掉再卸载。
   *
   * <p>不用「effect 清理里 removeAttribute('src')」那种写法——{@code reactStrictMode}
   * 会把 effect 跑两遍，而 src 这个 prop 前后没变，React 不会再写回去，
   * 元素就永久失去 src（预览打不开）。在关闭回调里 pause 覆盖所有关闭路径，且与双跑无关。
   */
  function closePreview() {
    previewRef.current?.pause();
    setPreview(null);
  }

  /**
   * 放大层「桌面自动播、手机不自动播」。
   *
   * <p>写成 effect 里 `play()` 而不是给 `<video autoPlay>`：属性在服务端渲染时就已经
   * 落地、水合前浏览器就开始播了 —— 手机端拦不住。这里 `isTouchDevice()` 只看客户端。
   */
  useEffect(() => {
    if (!preview) return;
    const el = previewRef.current;
    if (!el || isTouchDevice()) return;
    void el.play().catch(() => undefined);
  }, [preview]);

  if (rows.length === 0) {
    return <ListEmpty text="没有匹配的视频，试试重置筛选或点击「上传」添加视频。" />;
  }

  return (
    <div>
      {batchMode ? (
        <p className="mb-3 rounded-lg bg-gray-50 px-3 py-2 text-[11px] text-gray-500">
          按住鼠标拖过一片可批量勾选（起点未选中 = 整趟加选，起点已选中 = 整趟减选）。
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {rows.map((row) => {
          const src = mediaRawSrc(row.url, row.id);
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
              <div className="relative bg-black">
                <button
                  type="button"
                  onClick={() => {
                    if (batchMode) {
                      if (drag.consumeClick()) return;
                      onToggleSelect(row.id);
                      return;
                    }
                    setPreview(row);
                  }}
                  className="relative block aspect-video w-full"
                  title={batchMode ? '点击勾选' : '点击播放'}
                >
                  <VideoThumb src={src} alt={row.displayName} />
                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-sm text-white backdrop-blur-sm transition-transform group-hover:scale-110">
                      ▶
                    </span>
                  </span>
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
                  {formatDuration(row.meta) || '时长未知'} · #{row.id}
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

                {/* 按操作按钮不该起拖选：掐断冒泡 */}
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
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={closePreview}
          role="dialog"
          aria-modal="true"
          aria-label={preview.filename}
        >
          {/* eslint-disable-next-line jsx-a11y/media-has-caption */}
          <video
            ref={previewRef}
            src={mediaRawSrc(preview.url, preview.id)}
            controls
            playsInline
            onClick={(e) => e.stopPropagation()}
            className="max-h-[80vh] max-w-[80vw] rounded-lg bg-black shadow-2xl"
          />
          <button
            type="button"
            onClick={closePreview}
            className="absolute right-4 top-4 rounded-full bg-white/90 px-3 py-1 text-sm text-gray-700 transition-colors hover:bg-white"
          >
            关闭
          </button>
        </div>
      ) : null}
    </div>
  );
}
