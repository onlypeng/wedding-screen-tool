'use client';

/**
 * 音乐控制台卡（docs/08 §1.1 ⑤ / §8.1 SC1-FE-4）。
 *
 *   - 走带 —— ⏮⏸⏭⏹ → `screenMusicCtrl`（→ code 12）；
 *   - 进度条 —— 点/拖跳转 → `screenMediaSeek('music', 秒)`（→ code 10）；进度来自大屏上报
 *     （code 17），**6s 无更新即隐藏**（§6.2）；
 *   - 循环四态 —— 单曲/顺序/随机/单次 轮换 → `patchScreenCfg({musicMode})`（→ code 2）；
 *   - 静音 + 音量 —— 静音改 `masterMute`；音量滑杆 **300ms 防抖**下发（拖动合并成一次）；
 *   - 歌单 —— 读 `screen.musicPlaylist`；「导入到歌单」从曲库多选追加；每首可「推送」（code 11）。
 *
 * 边界（§6.3）：空歌单且无单曲 `musicUrl` → 进度条隐藏、走带禁用。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  mediaRawSrc,
  screenMediaSeek,
  screenMusicCtrl,
  screenMusicPush,
  setMediaScreenBatch,
} from '@/lib/adminApi';
import type { ScreenMusicAction } from '@/lib/adminApi';
import type { PublicTrack } from '@/types/models';
import { LIVE_STALE_MS } from './useScreenConsole';
import MediaPickerModal from './MediaPickerModal';
import type { MediaPickerResult } from './MediaPickerModal';
import type { ConsoleCtx } from './consoleTypes';

/** 循环四态（顺序与参考实现一致：单击依次切换） */
const MODE_CYCLE = ['single', 'sequence', 'random', 'once'] as const;
const MODE_LABEL: Record<string, string> = {
  single: '🔂 单曲循环',
  sequence: '🔁 顺序播放',
  random: '🔀 随机播放',
  once: '➡️ 单次播放',
};

/** 管理台侧静音偏好的记忆键（供操作者下次回来对齐） */
const MUSIC_MUTED_KEY = 'wedding-admin-music-muted';

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

interface MusicConsoleCardProps {
  ctx: ConsoleCtx;
}

export default function MusicConsoleCard({ ctx }: MusicConsoleCardProps) {
  const { status, live, liveAt, screenCfg, busy, run, applyPatch, showToast } = ctx;

  const [pickerOpen, setPickerOpen] = useState(false);
  const [dragSec, setDragSec] = useState<number | null>(null);
  const [pushed, setPushed] = useState<string | null>(null);

  const playlist = useMemo<PublicTrack[]>(() => {
    const list = screenCfg?.musicPlaylist ?? [];
    if (list.length) return list;
    if (screenCfg?.musicUrl) {
      return [{ id: 0, url: screenCfg.musicUrl, name: screenCfg.musicName || '背景音乐' }];
    }
    return [];
  }, [screenCfg?.musicPlaylist, screenCfg?.musicUrl, screenCfg?.musicName]);

  const hasSource = playlist.length > 0;

  // 进度条数据（6s 无更新隐藏）
  const liveFresh = liveAt > 0 && Date.now() - liveAt <= LIVE_STALE_MS;
  const music = liveFresh ? live?.music ?? null : null;
  const duration = music?.duration && music.duration > 0 ? music.duration : 0;
  const playhead = dragSec ?? music?.current ?? 0;

  // 静音偏好：本地记忆 + 配置为事实源
  const masterMute = Boolean(screenCfg?.masterMute);
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(MUSIC_MUTED_KEY);
      if (raw === null) window.localStorage.setItem(MUSIC_MUTED_KEY, masterMute ? '1' : '0');
    } catch {
      // 隐私模式忽略
    }
  }, [masterMute]);

  // ---------------------------------------------------------------- 走带
  const ctrl = useCallback(
    async (action: ScreenMusicAction) => {
      if (!hasSource && action !== 'pause' && action !== 'resume') {
        showToast('歌单为空，请先导入音乐', 'error');
        return;
      }
      try {
        await run(`music:${action}`, async () => {
          const res = await screenMusicCtrl(action);
          if (res.code !== 200) showToast(res.msg || '操作失败', 'error');
          else showToast(res.msg || '已发令');
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
      }
    },
    [hasSource, run, showToast],
  );

  // 进度条跳转（松手 / 键盘结束时才下发，避免拖动期间刷屏）
  const commitSeek = useCallback(async () => {
    if (dragSec == null) return;
    const target = dragSec;
    setDragSec(null);
    try {
      await run('mediaSeek', async () => {
        const res = await screenMediaSeek('music', target);
        if (res.code !== 200) showToast(res.msg || '跳转失败', 'error');
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '跳转失败，请重试', 'error');
    }
  }, [dragSec, run, showToast]);

  // ---------------------------------------------------------------- 四态
  const cycleMode = useCallback(async () => {
    const current = screenCfg?.musicMode || 'sequence';
    const idx = MODE_CYCLE.indexOf(current as (typeof MODE_CYCLE)[number]);
    const nextMode = MODE_CYCLE[(idx + 1) % MODE_CYCLE.length];
    try {
      await applyPatch({ musicMode: nextMode }, true);
      showToast(`播放模式：${MODE_LABEL[nextMode] ?? nextMode}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '切换失败，请重试', 'error');
    }
  }, [screenCfg?.musicMode, applyPatch, showToast]);

  // ---------------------------------------------------------------- 静音 / 音量
  const toggleMute = useCallback(async () => {
    try {
      const next = !masterMute;
      await applyPatch({ masterMute: next }, true);
      try {
        window.localStorage.setItem(MUSIC_MUTED_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      showToast(next ? '大屏音乐已静默' : '大屏音乐已恢复出声');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
    }
  }, [masterMute, applyPatch, showToast]);

  const changeVolume = useCallback(
    (value: number) => {
      // 300ms 防抖：拖动期间只更新本地，停下后合并成一次下发
      void applyPatch({ musicVolume: Math.min(Math.max(Math.round(value), 0), 100) }, false);
    },
    [applyPatch],
  );

  // ---------------------------------------------------------------- 歌单
  const pushTrack = useCallback(
    async (track: PublicTrack) => {
      try {
        await run(`push:${track.id}`, async () => {
          const res = await screenMusicPush(track.url, track.name);
          if (res.code !== 200) showToast(res.msg || '推送失败', 'error');
          else {
            setPushed(track.url);
            showToast(res.msg || `已推送「${track.name || '音乐'}」`);
          }
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '推送失败，请重试', 'error');
      }
    },
    [run, showToast],
  );

  const stopPush = useCallback(async () => {
    try {
      await run('stopPush', async () => {
        const res = await screenMusicPush('', '');
        if (res.code !== 200) showToast(res.msg || '停止推送失败', 'error');
        else {
          setPushed(null);
          showToast(res.msg || '已停止推送，歌单继续');
        }
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '停止推送失败，请重试', 'error');
    }
  }, [run, showToast]);

  const onPicked = useCallback(
    async (result: MediaPickerResult) => {
      setPickerOpen(false);
      if (result.kind !== 'audio' || result.items.length === 0) return;
      const additions: PublicTrack[] = result.items.map((m) => ({
        id: m.id,
        url: m.url,
        name: m.name || m.filename,
      }));
      const merged = [...playlist.filter((p) => p.id > 0), ...additions];
      try {
        await applyPatch({ musicPlaylist: merged }, true);
        // 顺手把这些曲子标记进「大屏专用库」，与曲库一致
        void setMediaScreenBatch(additions.map((a) => a.id), true).catch(() => undefined);
        showToast(`已导入 ${additions.length} 首到歌单`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '导入失败，请重试', 'error');
      }
    },
    [playlist, applyPatch, showToast],
  );

  const modeLabel = MODE_LABEL[screenCfg?.musicMode || 'sequence'] ?? '🔁 顺序播放';

  return (
    <div className="card flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4" data-card="music">
      <div className="flex items-center gap-2">
        <span aria-hidden="true">🎵</span>
        <h3 className="text-sm font-semibold text-gray-800">音乐控制台</h3>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
        >
          导入到歌单
        </button>
      </div>

      {/* 正在播放 */}
      <div className="rounded-md bg-gray-50 px-3 py-2">
        <div className="truncate text-xs text-gray-500" data-testid="music-now">
          {pushed ? '推送中 · ' : ''}
          {music?.name || pushed || (hasSource ? playlist[0]?.name || '待播放' : '暂无音乐')}
        </div>
        {duration > 0 ? (
          <>
            <input
              type="range"
              min={0}
              max={Math.floor(duration)}
              step={1}
              value={Math.min(Math.floor(playhead), Math.floor(duration))}
              data-testid="music-progress"
              onChange={(e) => setDragSec(Number(e.target.value))}
              onPointerUp={() => void commitSeek()}
              onKeyUp={() => void commitSeek()}
              disabled={busy === 'mediaSeek'}
              className="mt-1 w-full"
            />
            <div className="flex justify-between text-[10px] text-gray-400">
              <span>{fmt(playhead)}</span>
              <span>{fmt(duration)}</span>
            </div>
          </>
        ) : (
          <p className="mt-1 text-[11px] text-gray-400">进度以大屏上报为准（大屏播放后显示）</p>
        )}
      </div>

      {/* 走带 + 循环 + 静音 */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!hasSource || busy === 'music:prev'}
          onClick={() => void ctrl('prev')}
          title="上一曲"
          className="rounded-md border border-gray-300 px-2.5 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          ⏮
        </button>
        <button
          type="button"
          disabled={!hasSource || busy === 'music:pause' || busy === 'music:resume'}
          onClick={() => void ctrl(music?.playing ? 'pause' : 'resume')}
          title={music?.playing ? '暂停' : '继续'}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          {music?.playing ? '⏸' : '▶'}
        </button>
        <button
          type="button"
          disabled={!hasSource || busy === 'music:next'}
          onClick={() => void ctrl('next')}
          title="下一曲"
          className="rounded-md border border-gray-300 px-2.5 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          ⏭
        </button>
        <button
          type="button"
          disabled={busy === 'music:stop'}
          onClick={() => void ctrl('stop')}
          title="停止"
          className="rounded-md border border-gray-300 px-2.5 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          ⏹
        </button>

        <button
          type="button"
          onClick={() => void cycleMode()}
          title="点击切换播放模式"
          className="rounded-md border border-rose-200 px-2.5 py-1 text-xs text-rose-600 transition-colors hover:bg-rose-50"
          data-testid="music-mode"
        >
          {modeLabel}
        </button>

        <button
          type="button"
          onClick={() => void toggleMute()}
          title="大屏音乐总开关：静默 / 出声"
          className={
            'rounded-md border px-2.5 py-1 text-xs transition-colors ' +
            (masterMute
              ? 'border-gray-300 bg-gray-100 text-gray-600'
              : 'border-emerald-200 text-emerald-600 hover:bg-emerald-50')
          }
        >
          {masterMute ? '🔇 已静默' : '🔊 出声'}
        </button>
      </div>

      {/* 音量 */}
      <label className="flex items-center gap-2">
        <span className="w-8 shrink-0 text-xs text-gray-400">音量</span>
        <input
          type="range"
          min={0}
          max={100}
          value={screenCfg?.musicVolume ?? 60}
          onChange={(e) => changeVolume(Number(e.target.value))}
          className="w-full"
        />
        <span className="w-8 shrink-0 text-right text-xs text-gray-500">{screenCfg?.musicVolume ?? 60}</span>
      </label>

      {/* 歌单 */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <span className="text-xs text-gray-400">歌单（{playlist.length}）</span>
          {pushed ? (
            <button
              type="button"
              onClick={() => void stopPush()}
              disabled={busy === 'stopPush'}
              className="text-[11px] text-rose-600 underline-offset-2 hover:underline disabled:opacity-60"
            >
              停止推送 · 回歌单
            </button>
          ) : null}
        </div>
        {playlist.length === 0 ? (
          <p className="rounded-md bg-gray-50 px-3 py-2 text-[11px] text-gray-400">
            歌单为空 · 点右上「导入到歌单」从曲库添加
          </p>
        ) : (
          <ul className="max-h-32 overflow-y-auto rounded-md border border-gray-100">
            {playlist.map((t, i) => (
              <li
                key={`${t.id}-${t.url}`}
                className={
                  'flex items-center gap-2 px-2 py-1 text-xs ' +
                  (pushed === t.url ? 'bg-rose-50' : 'hover:bg-gray-50')
                }
              >
                <span className="w-4 shrink-0 text-gray-400">{i + 1}</span>
                <span className="truncate text-gray-700">{t.name || mediaRawSrc(t.url, t.id)}</span>
                <button
                  type="button"
                  onClick={() => void pushTrack(t)}
                  disabled={busy === `push:${t.id}`}
                  className="ml-auto shrink-0 rounded border border-gray-300 px-1.5 py-0.5 text-[11px] text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
                >
                  推送
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="text-right text-[10px] text-gray-300">
        控制器 {status?.lifecycle || 'ACTIVE'} · 大屏 {status?.online ?? 0} 台在线
      </p>

      {pickerOpen ? (
        <MediaPickerModal kind="audio" onClose={() => setPickerOpen(false)} onConfirm={(r) => void onPicked(r)} />
      ) : null}
    </div>
  );
}
