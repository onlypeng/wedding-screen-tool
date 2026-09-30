'use client';

/**
 * 音乐子 Tab（docs/11 §3.3）：行列表 + 单实例试听。
 *
 * 保留旧「曲库」全部能力：试听（后端 `/media/raw` 支持 Range，可拖进度）、
 * 改名（编辑弹窗）、删除（二次确认，父级弹）、一键设为邀请函/大屏背景音乐、
 * 大屏专用库标记；并新增分组/标签展示、下载、勾选批量。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getSiteSetting, mediaRawSrc, saveSiteSetting } from '@/lib/adminApi';
import { ListEmpty } from '../ListStates';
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
  onToggleScreen: (row: MediaRow) => void;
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
  onToggleScreen,
  showToast,
}: MusicLibraryPaneProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playingId, setPlayingId] = useState<number | null>(null);
  const [playingName, setPlayingName] = useState('');
  const [inviteMusicUrl, setInviteMusicUrl] = useState('');
  const [screenMusicUrl, setScreenMusicUrl] = useState('');
  const [busyId, setBusyId] = useState<number | null>(null);

  const loadConfig = useCallback(async () => {
    try {
      const res = await getSiteSetting();
      if (res.code === 200 && res.data?.config) {
        setInviteMusicUrl(res.data.config.invite?.musicUrl ?? '');
        setScreenMusicUrl(res.data.config.screen?.musicUrl ?? '');
      }
    } catch {
      // 标注失败不阻断列表
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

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

  async function applyMusic(row: MediaRow, where: 'invite' | 'screen') {
    setBusyId(row.id);
    try {
      const patch =
        where === 'invite'
          ? { invite: { musicUrl: row.url, musicName: row.displayName, musicEnabled: true } }
          : { screen: { musicUrl: row.url, musicName: row.displayName } };
      const res = await saveSiteSetting(patch);
      if (res.code !== 200) {
        showToast(res.msg || '设置失败', 'error');
        return;
      }
      showToast(where === 'invite' ? '已设为邀请函背景音乐' : '已设为大屏背景音乐');
      await loadConfig();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '设置失败，请重试', 'error');
    } finally {
      setBusyId(null);
    }
  }

  function usageOf(row: MediaRow): string[] {
    const tags: string[] = [];
    if (row.url && row.url === inviteMusicUrl) tags.push('邀请函使用中');
    if (row.url && row.url === screenMusicUrl) tags.push('大屏使用中');
    return tags;
  }

  if (rows.length === 0) {
    return <ListEmpty text="没有匹配的音乐，试试重置筛选或点击「上传」添加音频。" />;
  }

  return (
    <div>
      <ul className="flex flex-col gap-2">
        {rows.map((row) => {
          const usage = usageOf(row);
          const isPlaying = playingId === row.id;
          return (
            <li
              key={row.id}
              className="flex flex-wrap items-center gap-3 rounded-md border border-gray-200 bg-white p-3"
            >
              {batchMode ? (
                <input
                  type="checkbox"
                  checked={selection.has(row.id)}
                  onChange={() => onToggleSelect(row.id)}
                  aria-label={`选择 ${row.displayName}`}
                />
              ) : null}

              <button
                type="button"
                onClick={() => togglePlay(row)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gray-300 text-gray-700 transition-colors hover:bg-gray-100"
                title={isPlaying ? '暂停' : '试听'}
                aria-label={isPlaying ? '暂停' : '试听'}
              >
                {isPlaying ? '❚❚' : '▶'}
              </button>

              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-gray-800" title={row.filename}>
                  {row.displayName}
                  {row.screenEnabled ? (
                    <span className="ml-2 rounded bg-rose-600 px-1 text-[10px] text-white">大屏库</span>
                  ) : null}
                </p>
                <p className="truncate text-xs text-gray-400">
                  {formatDuration(row.meta) || '时长未知'} · {row.filename} · #{row.id}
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
                {usage.length > 0 ? (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {usage.map((u) => (
                      <span
                        key={u}
                        className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-700"
                      >
                        {u}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onToggleScreen(row)}
                  disabled={busy}
                  className={
                    'rounded border px-2 py-1 text-xs transition-colors disabled:opacity-60 ' +
                    (row.screenEnabled
                      ? 'border-rose-300 bg-rose-50 text-rose-700'
                      : 'border-gray-300 text-gray-600 hover:bg-gray-100')
                  }
                >
                  {row.screenEnabled ? '移出大屏' : '加入大屏'}
                </button>
                <button
                  type="button"
                  onClick={() => void applyMusic(row, 'invite')}
                  disabled={busyId === row.id}
                  className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
                >
                  设为邀请函音乐
                </button>
                <button
                  type="button"
                  onClick={() => void applyMusic(row, 'screen')}
                  disabled={busyId === row.id}
                  className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
                >
                  设为大屏音乐
                </button>
                <button
                  type="button"
                  onClick={() => onEdit(row)}
                  className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
                >
                  编辑
                </button>
                <button
                  type="button"
                  onClick={() => onDownload(row)}
                  className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
                >
                  下载
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(row)}
                  className="rounded border border-red-200 px-2 py-1 text-xs text-red-600 transition-colors hover:bg-red-50"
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
      {playingId !== null ? (
        <p className="mt-1 text-xs text-gray-400">正在试听：{playingName}</p>
      ) : null}
    </div>
  );
}
