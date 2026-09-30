'use client';

/**
 * 视频控制台卡（docs/08 §1.1 ⑥ / §8.3 SC2-FE-1）。
 *
 *   - 走带 —— ⏮⏸⏭⏹ → `screenVideoCtrl`（→ code 13）；
 *   - 选片网格 —— 单击选中 / **双击按当前方式播放**（`screenVideo` → code 7）；
 *     每片可「按方式播放」「收起」；
 *   - `＋ 从媒体库导入视频` —— 从视频库多选 → 加入「大屏专用库」（`media/screen-batch`）；
 *   - 循环 / 静音 / 音量 —— 循环与音量落 `screen.videoLoopMode`/`videoVolume`（→ code 2），
 *     静音是「下次推送的偏置」（落到 code 7 的 `muted`）；
 *   - 「播放选项」入口 —— 打开 {@link VideoCfgModal}（方式 + 5 联动开关）。
 *
 * 进度/暂停态来自大屏上报（code 17 的 `video` 段），6s 无更新即隐藏。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getMediaList,
  screenVideo,
  screenVideoCtrl,
  setMediaScreenBatch,
} from '@/lib/adminApi';
import type { MediaMetaDto } from '@/types/models';
import { LIVE_STALE_MS } from './useScreenConsole';
import MediaPickerModal from './MediaPickerModal';
import type { MediaPickerResult } from './MediaPickerModal';
import VideoCfgModal from './VideoCfgModal';
import type { ConsoleCtx } from './consoleTypes';

interface VideoConsoleCardProps {
  ctx: ConsoleCtx;
}

function fmt(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function VideoConsoleCard({ ctx }: VideoConsoleCardProps) {
  const { status, live, liveAt, screenCfg, busy, run, applyPatch, showToast } = ctx;

  const [videos, setVideos] = useState<MediaMetaDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [mutePush, setMutePush] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [cfgOpen, setCfgOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getMediaList('video');
      if (res.code === 200) {
        const list = res.data ?? [];
        setVideos(list);
        setSelectedId((prev) => (list.length ? (prev ?? list[0].id) : null));
      }
    } catch {
      // 静默：视频库拉取失败不影响其余控制
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const videoMode: 'full' | 'window' = screenCfg?.videoMode === 'window' ? 'window' : 'full';
  const loopOn = (screenCfg?.videoLoopMode ?? 'one') === 'loop';
  const modeLabel = videoMode === 'window' ? '窗口' : '整屏';

  const liveFresh = liveAt > 0 && Date.now() - liveAt <= LIVE_STALE_MS;
  const videoState = liveFresh ? live?.video ?? null : null;
  const selected = useMemo(
    () => videos.find((v) => v.id === selectedId) ?? null,
    [videos, selectedId],
  );

  const empty = videos.length === 0;

  /** 按当前「方式」播放某片（单击选中，双击调它） */
  const play = useCallback(
    async (v: MediaMetaDto) => {
      try {
        await run(`video:play:${v.id}`, async () => {
          const res = await screenVideo({
            url: v.url,
            mode: videoMode,
            name: v.name || v.filename,
            loop: loopOn,
            muted: mutePush,
            pauseMusic: screenCfg?.videoAutoPause ?? true,
          });
          if (res.code !== 200) showToast(res.msg || '推送失败', 'error');
          else showToast(res.msg || `已按「${modeLabel}」播放`);
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '推送失败，请重试', 'error');
      }
    },
    [run, videoMode, loopOn, mutePush, screenCfg?.videoAutoPause, modeLabel, showToast],
  );

  const stop = useCallback(async () => {
    try {
      await run('video:stop', async () => {
        const res = await screenVideo({ url: '', mode: videoMode });
        if (res.code !== 200) showToast(res.msg || '收起失败', 'error');
        else showToast(res.msg || '已收起视频');
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '收起失败，请重试', 'error');
    }
  }, [run, videoMode, showToast]);

  const ctrl = useCallback(
    async (action: 'prev' | 'next' | 'pause' | 'resume' | 'stop') => {
      try {
        await run(`video:${action}`, async () => {
          const res = await screenVideoCtrl(action);
          if (res.code !== 200) showToast(res.msg || '操作失败', 'error');
          else showToast(res.msg || '已发令');
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
      }
    },
    [run, showToast],
  );

  const toggleLoop = useCallback(async () => {
    try {
      await applyPatch({ videoLoopMode: loopOn ? 'one' : 'loop' }, true);
      showToast(loopOn ? '视频循环已关闭' : '视频循环已开启');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '切换失败，请重试', 'error');
    }
  }, [loopOn, applyPatch, showToast]);

  const changeVolume = useCallback(
    (value: number) => {
      void applyPatch({ videoVolume: Math.min(Math.max(Math.round(value), 0), 100) }, false);
    },
    [applyPatch],
  );

  const onPicked = useCallback(
    async (result: MediaPickerResult) => {
      setPickerOpen(false);
      if (result.kind !== 'video' || result.items.length === 0) return;
      try {
        await run('video:import', async () => {
          const res = await setMediaScreenBatch(
            result.items.map((m) => m.id),
            true,
          );
          if (res.code !== 200) {
            showToast(res.msg || '导入大屏失败', 'error');
            return;
          }
          showToast(`已将 ${result.items.length} 段视频加入大屏视频库`);
          await load();
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '导入失败，请重试', 'error');
      }
    },
    [run, showToast, load],
  );

  return (
    <div className="card flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4" data-card="video">
      <div className="flex items-center gap-2">
        <span aria-hidden="true">📹</span>
        <h3 className="text-sm font-semibold text-gray-800">视频控制台</h3>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setCfgOpen(true)}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
        >
          播放选项
        </button>
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          disabled={busy === 'video:import'}
          className="rounded-md bg-rose-600 px-2.5 py-1 text-xs text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
        >
          ＋ 从媒体库导入视频
        </button>
      </div>

      {/* 正在播放 */}
      <div className="rounded-md bg-gray-50 px-3 py-2">
        <div className="truncate text-xs text-gray-500" data-testid="video-now">
          {videoState?.name ? `播放中 · ${videoState.name}` : selected ? `待播放 · ${selected.name || selected.filename}` : '暂无视频'}
        </div>
        {videoState && videoState.duration > 0 ? (
          <div className="mt-1 flex justify-between text-[10px] text-gray-400">
            <span>{fmt(videoState.current)}</span>
            <span>{fmt(videoState.duration)}</span>
          </div>
        ) : (
          <p className="mt-1 text-[11px] text-gray-400">切到「{modeLabel}」· 双击选片即可播放</p>
        )}
      </div>

      {/* 走带 + 循环 + 静音 */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={empty || busy === 'video:prev'}
          onClick={() => void ctrl('prev')}
          title="上一片"
          className="rounded-md border border-gray-300 px-2.5 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          ⏮
        </button>
        <button
          type="button"
          disabled={empty || busy === 'video:pause' || busy === 'video:resume'}
          onClick={() => void ctrl(videoState?.playing ? 'pause' : 'resume')}
          title={videoState?.playing ? '暂停' : '继续'}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          {videoState?.playing ? '⏸' : '▶'}
        </button>
        <button
          type="button"
          disabled={empty || busy === 'video:next'}
          onClick={() => void ctrl('next')}
          title="下一片"
          className="rounded-md border border-gray-300 px-2.5 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          ⏭
        </button>
        <button
          type="button"
          disabled={busy === 'video:stop'}
          onClick={() => void ctrl('stop')}
          title="停止"
          className="rounded-md border border-gray-300 px-2.5 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          ⏹
        </button>

        <button
          type="button"
          onClick={() => void toggleLoop()}
          title="循环播放开关"
          className={
            'rounded-md border px-2.5 py-1 text-xs transition-colors ' +
            (loopOn
              ? 'border-rose-200 text-rose-600 hover:bg-rose-50'
              : 'border-gray-300 text-gray-600 hover:bg-gray-100')
          }
          data-testid="video-loop"
        >
          {loopOn ? '🔁 循环' : '➡️ 不循环'}
        </button>
        <button
          type="button"
          onClick={() => setMutePush((v) => !v)}
          title="推送时是否静音（不打断背景音乐总开关）"
          className={
            'rounded-md border px-2.5 py-1 text-xs transition-colors ' +
            (mutePush
              ? 'border-gray-300 bg-gray-100 text-gray-600'
              : 'border-emerald-200 text-emerald-600 hover:bg-emerald-50')
          }
        >
          {mutePush ? '🔇 静音推送' : '🔊 带声推送'}
        </button>
      </div>

      {/* 音量 */}
      <label className="flex items-center gap-2">
        <span className="w-8 shrink-0 text-xs text-gray-400">音量</span>
        <input
          type="range"
          min={0}
          max={100}
          value={screenCfg?.videoVolume ?? 80}
          onChange={(e) => changeVolume(Number(e.target.value))}
          className="w-full"
        />
        <span className="w-8 shrink-0 text-right text-xs text-gray-500">{screenCfg?.videoVolume ?? 80}</span>
      </label>

      {/* 选片网格：单击选中 / 双击播放 */}
      <div className="flex flex-col gap-1">
        <span className="text-xs text-gray-400">视频库（{videos.length}）· 单击选中，双击按「{modeLabel}」播放</span>
        {empty ? (
          <p className="rounded-md bg-gray-50 px-3 py-2 text-[11px] text-gray-400">
            {loading ? '加载中…' : '视频库为空 · 点右上「＋ 从媒体库导入视频」'}
          </p>
        ) : (
          <div
            className="grid max-h-40 grid-cols-3 gap-2 overflow-y-auto"
            data-testid="video-grid"
          >
            {videos.map((v) => {
              const on = v.id === selectedId;
              const playing = videoState?.name === (v.name || v.filename);
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => setSelectedId(v.id)}
                  onDoubleClick={() => void play(v)}
                  disabled={busy === `video:play:${v.id}`}
                  title={`${v.name || v.filename} · 双击按「${modeLabel}」播放`}
                  data-video-item={v.id}
                  data-selected={on ? 'true' : 'false'}
                  className={
                    'relative flex aspect-video flex-col items-center justify-center gap-1 overflow-hidden rounded-md border-2 px-1 text-center transition-colors disabled:opacity-50 ' +
                    (on ? 'border-rose-500 bg-rose-50' : 'border-transparent bg-gray-100 hover:border-gray-300')
                  }
                >
                  <span className="text-lg" aria-hidden="true">
                    🎬
                  </span>
                  <span className="w-full truncate text-[10px] text-gray-600">{v.name || v.filename}</span>
                  {playing ? (
                    <span className="absolute left-1 top-1 rounded bg-emerald-600 px-1 text-[9px] text-white">播放中</span>
                  ) : v.screenEnabled ? (
                    <span className="absolute left-1 top-1 rounded bg-rose-600 px-1 text-[9px] text-white">大屏库</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 选中片操作 */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={!selected || busy === `video:play:${selected?.id}`}
          onClick={() => selected && void play(selected)}
          className="rounded-md bg-rose-600 px-2.5 py-1 text-xs text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
        >
          ▶ 按「{modeLabel}」播放
        </button>
        <button
          type="button"
          disabled={busy === 'video:stop'}
          onClick={() => void stop()}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
        >
          ⏹ 收起视频
        </button>
        <span className="ml-auto text-[10px] text-gray-300">
          控制器 {status?.lifecycle || 'ACTIVE'} · 大屏 {status?.online ?? 0} 台在线
        </span>
      </div>

      {pickerOpen ? (
        <MediaPickerModal kind="video" onClose={() => setPickerOpen(false)} onConfirm={(r) => void onPicked(r)} />
      ) : null}

      {cfgOpen ? (
        <VideoCfgModal
          screenCfg={screenCfg}
          busy={Boolean(busy)}
          onClose={() => setCfgOpen(false)}
          onPatch={(patch) => applyPatch(patch, true)}
        />
      ) : null}
    </div>
  );
}
