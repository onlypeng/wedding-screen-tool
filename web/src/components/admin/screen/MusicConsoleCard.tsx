'use client';

/**
 * 音乐控制台卡（docs/08 §1.1 ⑤ / §8.1 SC1-FE-4）。
 *
 *   - 走带 —— ⏮⏸⏭⏹ → `screenMusicCtrl`（→ code 12）；
 *   - 进度条 —— 点/拖跳转 → `screenMediaSeek('music', 秒)`（→ code 10）；进度来自大屏上报
 *     （code 17），**6s 无更新即隐藏**（§6.2）；
 *   - 循环四态 —— 单曲/顺序/随机/单次 轮换 → `patchScreenCfg({musicMode})`（→ code 2）；
 *   - 音量 —— 滑杆 **300ms 防抖**下发（拖动合并成一次）；
 *   - **音乐静音** —— 本卡自己的喇叭按钮，下发 `screen.musicMute`（→ code 2）。
 *     **只静音背景音乐**，视频照常出声；与预览卡上的「大屏声音」总开关是**两个东西**
 *     （那个一关，音乐 + 视频 + 任何音源全都没声）。
 *   - 歌单 —— 读 `screen.musicPlaylist`；「导入歌曲」从曲库多选追加；每首可「推送」（code 11）。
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
import { IMPORT_BTN_CLASS, IMPORT_LABEL } from './consoleTypes';
import MediaPickerModal from './MediaPickerModal';
import type { MediaPickerResult } from './MediaPickerModal';
import MediaPreviewModal from './MediaPreviewModal';
import type { MediaPreviewItem } from './MediaPreviewModal';
import type { ConsoleCtx } from './consoleTypes';

/** 循环四态（顺序与参考实现一致：单击依次切换） */
const MODE_CYCLE = ['single', 'sequence', 'random', 'once'] as const;
const MODE_LABEL: Record<string, string> = {
  single: '🔂 单曲循环',
  sequence: '🔁 顺序播放',
  random: '🔀 随机播放',
  once: '➡️ 单次播放',
};

/**
 * 「最后播放过的那首」的本机记忆键。
 *
 * 后端 `music-ctrl?action=resume` 在停止态（stopped）下会从头重播**当前曲目**——
 * 曲目还在时这就够了。但曲目没了（歌单被清空又导回、控制台刚打开还没上报过）时
 * 点 ▶ 会「发了令却没声音」，这时由控制台直接把最后那首推上去（code 11）。
 */
const LAST_MUSIC_KEY = 'wedding-admin-last-music';

function readLastMusic(): { url: string; name: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LAST_MUSIC_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as { url?: string; name?: string };
    return p && p.url ? { url: p.url, name: p.name || '' } : null;
  } catch {
    return null;
  }
}

function writeLastMusic(t: { url: string; name: string }): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAST_MUSIC_KEY, JSON.stringify(t));
  } catch {
    // 隐私模式忽略
  }
}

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
  const { status, live, liveAt, screenCfg, musicPushed, busy, run, applyPatch, showToast } = ctx;

  const [pickerOpen, setPickerOpen] = useState(false);
  const [dragSec, setDragSec] = useState<number | null>(null);
  const [preview, setPreview] = useState<MediaPreviewItem | null>(null);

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
  /**
   * 停止后时长可能回落成 0 —— 但**进度条不能因此消失**。
   * 记住最后一次拿到的有效时长，回落时继续用它画刻度。
   */
  const lastDurRef = useRef(0);
  useEffect(() => {
    if (duration > 0) lastDurRef.current = duration;
  }, [duration]);
  const shownDuration = duration > 0 ? duration : lastDurRef.current;
  const playhead = dragSec ?? music?.current ?? 0;

  // 记住「正在放的是哪一首」：本机推的、别的终端推的（只要它还在歌单里）都记，
  // 供「曲目丢了以后点 ▶」兜底重推。
  useEffect(() => {
    const name = music?.name;
    if (!name) return;
    const t = playlist.find((x) => x.name === name);
    if (t) writeLastMusic({ url: t.url, name });
  }, [music?.name, playlist]);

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

  // ---------------------------------------------------------------- 音量
  const changeVolume = useCallback(
    (value: number) => {
      // 300ms 防抖：拖动期间只更新本地，停下后合并成一次下发
      void applyPatch({ musicVolume: Math.min(Math.max(Math.round(value), 0), 100) }, false);
    },
    [applyPatch],
  );

  // ---------------------------------------------------------------- 音乐静音
  /**
   * 只静音**背景音乐**（`screen.musicMute`），视频照常出声。
   *
   * <p>与预览卡上的「大屏声音」总开关（`masterMute`）是**两个东西**：
   * 总开关一关，音乐 + 视频 + 任何音源全没声；这个只掐音乐。
   * 现场场景：要放一段带声的视频、又不想让背景音乐叠在上面时用它。
   *
   * <p>两者都只改 `muted`、**不打断播放**（保留 currentTime）—— 所以
   * 静音再恢复时音乐是接着放的，不是从头再来。
   */
  const musicMuted = Boolean(screenCfg?.musicMute);
  const toggleMusicMute = useCallback(async () => {
    const next = !musicMuted;
    try {
      await applyPatch({ musicMute: next }, true);
      showToast(next ? '背景音乐已静音（视频不受影响）' : '背景音乐已恢复出声');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
    }
  }, [musicMuted, applyPatch, showToast]);

  // ---------------------------------------------------------------- 歌单
  const pushTrack = useCallback(
    async (track: PublicTrack) => {
      try {
        await run(`push:${track.id}`, async () => {
          const res = await screenMusicPush(track.url, track.name);
          if (res.code !== 200) {
            showToast(res.msg || '推送失败', 'error');
            return;
          }
          // 本机推的：立刻记下来（不等快照回流）
          writeLastMusic({ url: track.url, name: track.name });
          showToast(res.msg || `已在大屏播放「${track.name || '音乐'}」`);
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '推送失败，请重试', 'error');
      }
    },
    [run, showToast],
  );

  /**
   * ▶ / ⏸ 合一键：
   *   - 播放中 → 暂停；
   *   - 暂停 / **停止** → 继续（停止态后端会把 position 归零后重播当前曲目，不用重推）；
   *   - 连曲目都没有（歌单刚导回、控制台刚打开还没上报过） → 把最后那首推上去。
   */
  const onPlayToggle = useCallback(() => {
    if (music) {
      void ctrl(music.playing ? 'pause' : 'resume');
      return;
    }
    const last = readLastMusic();
    const target = (last && playlist.find((t) => t.url === last.url)) || playlist[0];
    if (!target) {
      showToast('歌单为空，请先导入音乐', 'error');
      return;
    }
    void pushTrack(target);
  }, [music, playlist, ctrl, pushTrack, showToast]);

  const stopPush = useCallback(async () => {
    try {
      await run('stopPush', async () => {
        const res = await screenMusicPush('', '');
        if (res.code !== 200) showToast(res.msg || '停止推送失败', 'error');
        else showToast(res.msg || '已停止推送，歌单继续');
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '停止推送失败，请重试', 'error');
    }
  }, [run, showToast]);

  /** 🗑 从歌单移除：只改歌单（配置），媒体库里的曲目原样保留 */
  const removeFromPlaylist = useCallback(
    async (track: PublicTrack) => {
      const next = playlist.filter((t) => !(t.id === track.id && t.url === track.url));
      try {
        await run(`remove:${track.id}`, async () => {
          await applyPatch({ musicPlaylist: next }, true);
          showToast(`已从歌单移除「${track.name || '音乐'}」（媒体库仍保留）`);
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '移除失败，请重试', 'error');
      }
    },
    [playlist, applyPatch, run, showToast],
  );

  const openPreview = useCallback((track: PublicTrack) => {
    setPreview({
      kind: 'audio',
      title: track.name || '音乐',
      src: mediaRawSrc(track.url, track.id),
    });
  }, []);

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
          className={IMPORT_BTN_CLASS}
        >
          {IMPORT_LABEL.audio}
        </button>
      </div>

      {/* 正在播放 */}
      <div className="rounded-md bg-gray-50 px-3 py-2">
        <div className="truncate text-xs text-gray-500" data-testid="music-now">
          {musicPushed ? '推送中 · ' : ''}
          {music && !music.playing ? (music.stopped ? '已停止 · ' : '已暂停 · ') : ''}
          {music?.name || (hasSource ? playlist[0]?.name || '待播放' : '暂无音乐')}
        </div>
        {/* 停止后照样画进度条（时长用「最后一次有效值」兜底）—— 现场要看得见停在哪 */}
        {shownDuration > 0 ? (
          <>
            <input
              type="range"
              min={0}
              max={Math.floor(shownDuration)}
              step={1}
              value={Math.min(Math.floor(playhead), Math.floor(shownDuration))}
              data-testid="music-progress"
              onChange={(e) => setDragSec(Number(e.target.value))}
              onPointerUp={() => void commitSeek()}
              onKeyUp={() => void commitSeek()}
              disabled={busy === 'mediaSeek'}
              className="mt-1 w-full"
            />
            <div className="flex justify-between text-[10px] text-gray-400">
              <span>{fmt(playhead)}</span>
              <span>{fmt(shownDuration)}</span>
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
          onClick={() => void onPlayToggle()}
          title={music?.playing ? '暂停' : music?.stopped ? '重播当前曲目' : '继续'}
          data-testid="music-play-toggle"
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

        {/* 音乐静音喇叭 —— **只静音背景音乐**，视频照常出声。
            它与预览卡上的「大屏声音」总开关是两个东西：总开关管全场
            （音乐 + 视频 + 任何音源），这枚只管背景音乐。 */}
        <button
          type="button"
          onClick={() => void toggleMusicMute()}
          title={
            musicMuted
              ? '背景音乐已静音（视频不受影响）· 点击恢复'
              : '只静音背景音乐（视频照常出声）—— 与预览卡的「大屏声音」总开关不同'
          }
          aria-pressed={musicMuted}
          aria-label={musicMuted ? '背景音乐已静音' : '背景音乐正常'}
          data-testid="music-mute-btn"
          className={
            'rounded-md border px-2.5 py-1 text-sm leading-none transition-colors disabled:opacity-40 ' +
            (musicMuted
              ? 'border-rose-300 bg-rose-50 text-rose-600 hover:bg-rose-100'
              : 'border-gray-300 text-gray-600 hover:bg-gray-100')
          }
        >
          {musicMuted ? '🔇' : '🔊'}
        </button>

        {/* 音量滑杆 */}
        <input
          type="range"
          min={0}
          max={100}
          value={screenCfg?.musicVolume ?? 60}
          onChange={(e) => changeVolume(Number(e.target.value))}
          aria-label="音量"
          data-testid="music-volume"
          className="w-24"
        />
        <span className="w-8 shrink-0 text-right text-xs text-gray-500">{screenCfg?.musicVolume ?? 60}</span>
      </div>

      {/* 歌单 */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between">
          <span className="text-xs text-gray-400">歌单（{playlist.length}）· ▶ 在大屏播放 / 👁 本机预览 / 🗑 移出歌单</span>
          {musicPushed ? (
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
            歌单为空 · 点右上「导入歌曲」从曲库添加
          </p>
        ) : (
          <ul className="max-h-32 overflow-y-auto rounded-md border border-gray-100">
            {playlist.map((t, i) => (
              <li
                key={`${t.id}-${t.url}`}
                className={
                  'flex items-center gap-2 px-2 py-1 text-xs ' +
                  (musicPushed && music?.name === t.name ? 'bg-rose-50' : 'hover:bg-gray-50')
                }
              >
                <span className="w-4 shrink-0 text-gray-400">{i + 1}</span>
                <span className="truncate text-gray-700">{t.name || mediaRawSrc(t.url, t.id)}</span>
                <span className="ml-auto flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void pushTrack(t)}
                    disabled={busy === `push:${t.id}`}
                    title="在大屏播放这一首"
                    aria-label="在大屏播放"
                    className="rounded border border-gray-300 px-1.5 py-0.5 text-[11px] leading-none text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-60"
                  >
                    ▶
                  </button>
                  <button
                    type="button"
                    onClick={() => openPreview(t)}
                    title="本机预览（与大屏无关）"
                    aria-label="预览"
                    className="rounded border border-gray-300 px-1.5 py-0.5 text-[11px] leading-none text-gray-700 transition-colors hover:bg-gray-100"
                  >
                    👁
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeFromPlaylist(t)}
                    disabled={busy === `remove:${t.id}`}
                    title="从歌单移除（不会删除媒体库里的曲目）"
                    aria-label="移出歌单"
                    className="rounded border border-red-200 px-1.5 py-0.5 text-[11px] leading-none text-red-600 transition-colors hover:bg-red-50 disabled:opacity-60"
                  >
                    🗑
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className="text-right text-[10px] text-gray-300">
        控制器 {status?.lifecycle || 'ACTIVE'} · 大屏 {status?.online ?? 0} 台在线
      </p>

      {pickerOpen ? (
        <MediaPickerModal
          kind="audio"
          // 「已在歌单」角标由本卡提供（媒体库不再承载大屏状态）
          onScreenIds={playlist.map((t) => t.id)}
          onClose={() => setPickerOpen(false)}
          onConfirm={(r) => void onPicked(r)}
        />
      ) : null}

      {preview ? <MediaPreviewModal item={preview} onClose={() => setPreview(null)} /> : null}
    </div>
  );
}
