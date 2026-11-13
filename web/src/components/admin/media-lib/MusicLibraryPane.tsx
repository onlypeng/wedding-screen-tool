'use client';

/**
 * 音乐子 Tab：行列表 + 单实例试听。
 *
 * <p>只管文件：试听（后端 `/media/raw` 支持 Range，可拖进度）、改名、下载、删除，
 * 加上分组/标签展示与勾选批量。
 *
 * <p><b>这里没有「设为邀请函音乐 / 大屏音乐」</b>：那是配置项（`invite.musicUrl` /
 * `screen.musicUrl`）的写入口，属于「大屏控制」与邀请函设置页的职责。
 * 放在媒体库里当快捷方式，等于同一件事有两个入口，现场最容易点错。
 */

import { useEffect, useRef, useState } from 'react';
import { mediaRawSrc } from '@/lib/adminApi';
import { ListEmpty } from '../ListStates';
import { useDragSelect } from './useDragSelect';
import type { ShowToast } from '../useToast';
import type { MediaRow } from './mediaLibraryTypes';

interface MusicLibraryPaneProps {
  rows: MediaRow[];
  selection: Set<number>;
  batchMode: boolean;
  busy: boolean;
  onToggleSelect: (id: number) => void;
  onEdit: (row: MediaRow) => void;
  onDelete: (row: MediaRow) => void;
  onDownload: (row: MediaRow) => void;
  showToast: ShowToast;
}

/** 毫秒 → `m:ss`（未知返回空串） */
function formatDuration(ms: number | null): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '';
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export default function MusicLibraryPane({
  rows,
  selection,
  batchMode,
  busy,
  onToggleSelect,
  onEdit,
  onDelete,
  onDownload,
  showToast,
}: MusicLibraryPaneProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playingId, setPlayingId] = useState<number | null>(null);
  const [playingName, setPlayingName] = useState('');

  /** 拖拉多选（仅批量模式） */
  const drag = useDragSelect({
    enabled: batchMode,
    isSelected: (id) => selection.has(id),
    toggle: onToggleSelect,
  });

  // 离开本子 Tab 时停掉试听：试听是「看一眼这个文件」，不该留尾巴
  useEffect(
    () => () => {
      audioRef.current?.pause();
    },
    [],
  );

  function togglePlay(row: MediaRow) {
    const audio = audioRef.current;
    if (!audio) return;
    if (playingId === row.id && !audio.paused) {
      audio.pause();
      setPlayingId(null);
      return;
    }
    audio.src = mediaRawSrc(row.url, row.id);
    setPlayingId(row.id);
    setPlayingName(row.displayName);
    audio.play().catch(() => {
      showToast('无法试听：音频文件可能不在磁盘上', 'error');
      setPlayingId(null);
    });
  }

  if (rows.length === 0) {
    return <ListEmpty text="没有匹配的音乐，试试重置筛选或点击「上传」添加音频。" />;
  }

  return (
    <div>
      {batchMode ? (
        <p className="mb-3 rounded-lg bg-gray-50 px-3 py-2 text-[11px] text-gray-500">
          按住鼠标拖过一片可批量勾选（起点未选中 = 整趟加选，起点已选中 = 整趟减选）。
        </p>
      ) : null}

      <ul className="flex flex-col gap-2">
        {rows.map((row) => {
          const isPlaying = playingId === row.id;
          const selected = selection.has(row.id);
          return (
            <li
              key={row.id}
              onPointerDown={drag.onItemPointerDown(row.id)}
              onPointerEnter={drag.onItemPointerEnter(row.id)}
              className={
                'flex flex-wrap items-center gap-3 rounded-xl border bg-white p-3 transition-all ' +
                (selected
                  ? 'border-rose-400 ring-2 ring-rose-100'
                  : 'border-gray-200 hover:border-rose-200 hover:shadow-sm')
              }
            >
              {batchMode ? (
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={() => onToggleSelect(row.id)}
                  // 勾选框自己会切一次，别让拖动逻辑再切一次（掐断冒泡）
                  onPointerDown={(event) => event.stopPropagation()}
                  aria-label={`选择 ${row.displayName}`}
                  className="h-4 w-4 shrink-0 accent-rose-600"
                />
              ) : null}

              <button
                type="button"
                onClick={() => togglePlay(row)}
                onPointerDown={(event) => event.stopPropagation()}
                className={
                  'flex h-10 w-10 shrink-0 items-center justify-center rounded-full border text-sm transition-colors ' +
                  (isPlaying
                    ? 'border-rose-300 bg-rose-50 text-rose-600'
                    : 'border-gray-200 text-gray-600 hover:border-gray-300 hover:bg-gray-50')
                }
                title={isPlaying ? '暂停试听' : '试听'}
                aria-label={isPlaying ? '暂停试听' : '试听'}
              >
                {isPlaying ? '❚❚' : '▶'}
              </button>

              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-gray-800" title={row.filename}>
                  {row.displayName}
                </p>
                <p className="truncate text-xs text-gray-400">
                  {formatDuration(row.meta) ? `${formatDuration(row.meta)} · ` : ''}
                  {row.filename} · #{row.id}
                </p>
                {row.groupName || row.tags.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap items-center gap-1">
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
              </div>

              <div
                className="flex shrink-0 items-center gap-1.5"
                // 按操作按钮不该起拖选：掐断冒泡
                onPointerDown={(event) => event.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => onEdit(row)}
                  data-testid="media-edit-btn"
                  className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50"
                >
                  编辑
                </button>
                <button
                  type="button"
                  onClick={() => onDownload(row)}
                  className="rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-600 transition-colors hover:border-gray-300 hover:bg-gray-50"
                >
                  下载
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(row)}
                  disabled={busy}
                  className="rounded-md border border-red-200 px-2 py-1 text-xs text-red-600 transition-colors hover:bg-red-50 disabled:opacity-60"
                >
                  删除
                </button>
              </div>
            </li>
          );
        })}
      </ul>

      <audio
        ref={audioRef}
        controls={playingId !== null}
        preload="none"
        onEnded={() => setPlayingId(null)}
        className={playingId !== null ? 'mt-3 w-full' : 'hidden'}
      />
      {playingId !== null ? <p className="mt-1 text-xs text-gray-400">正在试听：{playingName}</p> : null}
    </div>
  );
}
