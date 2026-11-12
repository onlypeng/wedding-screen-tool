'use client';

/**
 * 视频控制台卡（docs/08 §1.1 ⑥ / §8.3 SC2-FE-1）。
 *
 *   - 走带 —— ⏮⏸⏭⏹ → `screenVideoCtrl`（→ code 13）；
 *   - 选片网格 —— 单击选中 / **双击按当前方式播放**（`screenVideo` → code 7）；
 *     每片可「按方式播放」「收起」；
 *   - `导入视频` —— 从视频库多选 → 加入「大屏专用库」（`media/screen-batch`）；
 *   - 循环 / 静音 / 音量 —— 循环与音量落 `screen.videoLoopMode`/`videoVolume`（→ code 2），
 *     静音是「下次推送的偏置」（落到 code 7 的 `muted`）；
 *   - 「播放选项」入口 —— 打开 {@link VideoCfgModal}（方式 + 5 联动开关）。
 *
 * 进度/暂停态来自大屏上报（code 17 的 `video` 段），6s 无更新即隐藏。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getMediaList,
  mediaRawSrc,
  screenMediaSeek,
  screenMusicCtrl,
  screenPhotoCtrl,
  screenVideo,
  screenVideoCtrl,
  setMediaScreenBatch,
} from '@/lib/adminApi';
import type { MediaMetaDto } from '@/types/models';
import { LIVE_STALE_MS } from './useScreenConsole';
import MediaPickerModal from './MediaPickerModal';
import type { MediaPickerResult } from './MediaPickerModal';
import MediaPreviewModal from './MediaPreviewModal';
import type { MediaPreviewItem } from './MediaPreviewModal';
import VideoCfgModal from './VideoCfgModal';
import VideoThumb from '../VideoThumb';
import { IMPORT_BTN_CLASS, IMPORT_LABEL } from './consoleTypes';
import type { ConsoleCtx } from './consoleTypes';

/**
 * 「静音推送」偏好的本地记忆键。
 *
 * 它是「下一次推送要不要带声」的偏置，本身不是配置（同一次推送里不同片子可以不同），
 * 所以不进 `screen` 配置段；但组件一卸载就丢会让「切走 Tab 再回来」的设置不生效，
 * 因此记忆在本机，重开即恢复上次的选择。
 */
const MUTE_PUSH_KEY = 'wedding-admin-video-mute-push';

function readMutePush(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(MUTE_PUSH_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * 「最后推送过的那段视频」的本机记忆键。
 *
 * 为什么需要：走带 stop 是**收起整层**（`visible=false`），后端 `video-ctrl/resume`
 * 只把 `playing` 置回 true、不会把整层放回来——所以停止后点 ▶ 服务端说在播、大屏却
 * 什么都不显示。要「按 ▶ 就播最后那段」，只能由控制台重新推一次（code 7），
 * 而重推需要 url；这份记忆就是给那一刻用的。
 *
 * 记在本机而非配置段：它是「这台管理台的现场便利」，不是全场共享的权威状态。
 */
const LAST_VIDEO_KEY = 'wedding-admin-last-video';

interface LastVideo {
  url: string;
  name: string;
}

function readLastVideo(): LastVideo | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LAST_VIDEO_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Partial<LastVideo>;
    return p && p.url ? { url: p.url, name: p.name || '' } : null;
  } catch {
    return null;
  }
}

function writeLastVideo(v: LastVideo): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAST_VIDEO_KEY, JSON.stringify(v));
  } catch {
    // 隐私模式忽略
  }
}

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
  /** 进度条拖动中的本地值（松手才下发，避免拖动期间刷屏） */
  const [dragSec, setDragSec] = useState<number | null>(null);
  const [mutePush, setMutePush] = useState(() => readMutePush());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [cfgOpen, setCfgOpen] = useState(false);
  const [preview, setPreview] = useState<MediaPreviewItem | null>(null);
  /** 推视频「之前」背景音乐是否在播 —— 供视频定格 / 收起时判断要不要把音乐填回来 */
  const musicWasPlayingRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // screenOnly=true：这里列的是「大屏视频列表」（手动加进来的那批），不是整个媒体库。
      // 上传进媒体库的资源默认不在此列，必须手动「导入」——与照片墙、歌单同一套语义。
      const res = await getMediaList('video', true);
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

  /** 进度条时长（权威快照给的值；未知为 0） */
  const duration = videoState?.duration && videoState.duration > 0 ? videoState.duration : 0;
  /**
   * 停止 / 收起后时长可能回落成 0 —— 但**进度条不能因此消失**（现场要看得见这段片子多长、
   * 停在哪）。记住最后一次拿到的有效时长，回落时继续用它画刻度。
   */
  const lastDurRef = useRef(0);
  useEffect(() => {
    if (duration > 0) lastDurRef.current = duration;
  }, [duration]);
  const shownDuration = duration > 0 ? duration : lastDurRef.current;
  /**
   * 播放头：拖动中看本地值，否则看快照插值（**不再依赖某块屏上报**）。
   *
   * ★ 停止态（整层收起 = 它的停止）**一律归 0**（2026-11-06「停止按钮进度条不归 0」）：
   * 服务端 `video-ctrl?action=stop` 已经把 `position` 清零，但盘上还留着最后一次上报的
   * `current`；拖动中的本地值 `dragSec` 只要没被清掉也会一直盖住权威值 —— 于是「已经停了」
   * 在界面上完全看不出来。这里两道都堵上：停止即归零 + 进入停止态清掉拖动值。
   */
  const playhead = dragSec ?? (videoState?.stopped ? 0 : videoState?.current ?? 0);
  /** 显示用的播放头：不得超过总时长（同音乐控制台，服务端已钳过一次，这里兜住旧后端/拖动竞态） */
  const shownPlayhead = shownDuration > 0 ? Math.min(playhead, shownDuration) : playhead;
  useEffect(() => {
    if (videoState?.stopped) setDragSec(null);
  }, [videoState?.stopped]);

  // 记住「正在放的是哪一段」：本机推的、别的终端推的（只要它还在大屏视频列表里）都记，
  // 供停止后点 ▶ 重播。
  useEffect(() => {
    const name = videoState?.name;
    if (!name) return;
    const v = videos.find((x) => (x.name || x.filename) === name);
    if (v) writeLastVideo({ url: v.url, name });
  }, [videoState?.name, videos]);

  /** 进度条跳转：松手 / 键盘结束时才下发，避免拖动期间刷屏 */
  const commitSeek = useCallback(async () => {
    if (dragSec == null) return;
    const target = dragSec;
    setDragSec(null);
    try {
      await run('videoSeek', async () => {
        const res = await screenMediaSeek('video', target);
        if (res.code !== 200) showToast(res.msg || '跳转失败', 'error');
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '跳转失败，请重试', 'error');
    }
  }, [dragSec, run, showToast]);

  /**
   * 照片墙让位 / 填回（只停「轮播节拍」，画面仍停在当前张）。
   *
   * 为什么得在管理台补：后端 `ScreenService` **完全没消费** `videoPhotoYield` /
   * `videoPhotoPauseRestore`（这两个字段只存在于配置 DTO），大屏端也只做了「视觉隐藏」
   * （`photo-yield` 类 = opacity 0），**轮播节拍照旧在推进** —— 视频播完照片已经翻走好几张了。
   * 这里显式发 `photo-ctrl`，服务端 `onPhotoCtrl` 会停节拍，恢复时还会把停留时长顺延。
   */
  const photoYield = useCallback(async (pause: boolean) => {
    try {
      await screenPhotoCtrl(pause ? 'pause' : 'resume');
    } catch {
      // 让位失败不阻断视频本身，静默
    }
  }, []);

  /** 视频定格（暂停）→ 按配置把音乐 / 照片墙填回来 */
  const restoreOnPause = useCallback(async () => {
    if (screenCfg?.videoPauseRestore && musicWasPlayingRef.current) {
      try {
        await screenMusicCtrl('resume');
      } catch {
        // 静默
      }
    }
    if (screenCfg?.videoPhotoPauseRestore) await photoYield(false);
  }, [screenCfg?.videoPauseRestore, screenCfg?.videoPhotoPauseRestore, photoYield]);

  /** 视频起播 / 继续播 → 按配置让音乐 / 照片墙再次让位 */
  const yieldOnResume = useCallback(async () => {
    if (screenCfg?.videoAutoPause) {
      try {
        await screenMusicCtrl('pause');
      } catch {
        // 静默
      }
    }
    if (screenCfg?.videoPhotoYield) await photoYield(true);
  }, [screenCfg?.videoAutoPause, screenCfg?.videoPhotoYield, photoYield]);

  /** 按当前「方式」播放某片（单击选中，双击调它） */
  const play = useCallback(
    async (v: MediaMetaDto) => {
      // 记下「推视频之前音乐在不在播」：视频定格 / 收起时要按它决定填不填回
      musicWasPlayingRef.current = Boolean(live?.music?.playing);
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
          if (res.code !== 200) {
            showToast(res.msg || '推送失败', 'error');
            return;
          }
          // 本机推的：立刻记下来（不等快照回流），停止后点 ▶ 就重播它
          writeLastVideo({ url: v.url, name: v.name || v.filename });
          // 音乐让位后端已做（videoAutoPause）；照片墙让位后端没做 → 这里补
          void yieldOnResume();
          showToast(res.msg || `已按「${modeLabel}」播放`);
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '推送失败，请重试', 'error');
      }
    },
    [run, live?.music?.playing, videoMode, loopOn, mutePush, screenCfg?.videoAutoPause, modeLabel, showToast, yieldOnResume],
  );

  /** 👁 本机预览：只是操作者自己看一眼，不下发任何指令、不影响大屏 */
  const openPreview = useCallback((v: MediaMetaDto) => {
    setPreview({
      kind: 'video',
      title: v.name || v.filename,
      src: mediaRawSrc(v.url, v.id),
    });
  }, []);

  /** 🗑 移出大屏视频列表：只取消「大屏专用库」标记，媒体库里的资源原样保留 */
  const removeFromScreen = useCallback(
    async (v: MediaMetaDto) => {
      try {
        await run(`remove:${v.id}`, async () => {
          const res = await setMediaScreenBatch([v.id], false);
          if (res.code !== 200) {
            showToast(res.msg || '移出失败', 'error');
            return;
          }
          showToast(`已将「${v.name || v.filename}」移出大屏视频列表（媒体库仍保留）`);
          await load();
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '移出失败，请重试', 'error');
      }
    },
    [run, showToast, load],
  );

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

  /**
   * 停止态（整层已收起）点 ▶ —— **重播最后那段**。
   *
   * 后端 `video-ctrl?action=resume` 只把 `playing` 置回 true、不恢复 `visible`，
   * 所以停止后必须走一次真正的推送（code 7）画面才会回来。
   */
  const replayLast = useCallback(async () => {
    const last = readLastVideo();
    if (last?.url) {
      try {
        await run('video:replay', async () => {
          const res = await screenVideo({
            url: last.url,
            mode: videoMode,
            name: last.name,
            loop: loopOn,
            muted: mutePush,
            pauseMusic: screenCfg?.videoAutoPause ?? true,
          });
          if (res.code !== 200) showToast(res.msg || '播放失败', 'error');
          else showToast(res.msg || `已重播「${last.name || '上一段视频'}」`);
        });
        return;
      } catch (err) {
        showToast(err instanceof Error ? err.message : '播放失败，请重试', 'error');
        return;
      }
    }
    if (selected) {
      await play(selected);
      return;
    }
    showToast('还没有播放过的视频 · 先在下方选一段', 'error');
  }, [run, videoMode, loopOn, mutePush, screenCfg?.videoAutoPause, selected, play, showToast]);

  /** ▶ / ⏸ 合一键：播放中→暂停；暂停→续播；**已停止→重播最后那段** */
  const onPlayToggle = useCallback(() => {
    if (!videoState) {
      if (selected) void play(selected);
      else showToast('先在下方选一段视频', 'error');
      return;
    }
    if (videoState.playing) {
      // 定格：按配置把音乐 / 照片墙填回来（后端 pause 只停视频画面）
      void (async () => {
        await ctrl('pause');
        await restoreOnPause();
      })();
      return;
    }
    if (videoState.stopped) {
      void replayLast();
      return;
    }
    void (async () => {
      await ctrl('resume');
      await yieldOnResume();
    })();
  }, [videoState, selected, play, ctrl, replayLast, showToast, restoreOnPause, yieldOnResume]);

  /** ⏹ 收起整层：后端 stop 只收视频层，音乐 / 照片墙要按配置填回 */
  const onStop = useCallback(() => {
    void (async () => {
      await ctrl('stop');
      await restoreOnPause();
    })();
  }, [ctrl, restoreOnPause]);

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

  /** 切换「静音推送 / 带声推送」：只改本机偏置 + 落记忆，不下发配置 */
  const toggleMutePush = useCallback(() => {
    setMutePush((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(MUTE_PUSH_KEY, next ? '1' : '0');
      } catch {
        // 隐私模式忽略
      }
      return next;
    });
  }, []);

  const onPicked = useCallback(
    async (result: MediaPickerResult) => {
      setPickerOpen(false);
      if (result.kind !== 'video' || result.items.length === 0) return;
      // 已在视频列表里的片子不再重复加（弹窗已禁选，这里是第二道闸）
      const exist = new Set(videos.map((v) => v.id));
      const fresh = result.items.filter((m) => !exist.has(m.id));
      if (fresh.length === 0) {
        showToast('选中的视频都已在视频列表里，无需重复导入');
        return;
      }
      try {
        await run('video:import', async () => {
          const res = await setMediaScreenBatch(
            fresh.map((m) => m.id),
            true,
          );
          if (res.code !== 200) {
            showToast(res.msg || '导入大屏失败', 'error');
            return;
          }
          const skipped = result.items.length - fresh.length;
          showToast(
            skipped > 0
              ? `已将 ${fresh.length} 段视频加入大屏视频库（${skipped} 段已存在，已跳过）`
              : `已将 ${fresh.length} 段视频加入大屏视频库`,
          );
          await load();
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '导入失败，请重试', 'error');
      }
    },
    [videos, run, showToast, load],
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
          className={IMPORT_BTN_CLASS}
        >
          {IMPORT_LABEL.video}
        </button>
      </div>

      {/* 正在播放 */}
      <div className="rounded-md bg-gray-50 px-3 py-2">
        <div className="truncate text-xs text-gray-500" data-testid="video-now">
          {videoState?.name
            ? `${videoState.playing ? '播放中' : videoState.stopped ? '已停止' : '已暂停'} · ${videoState.name}`
            : selected
              ? `待播放 · ${selected.name || selected.filename}`
              : '暂无视频'}
        </div>
        {/* 停止后照样画进度条（时长用「最后一次有效值」兜底）—— 现场要看得见停在哪 */}
        {shownDuration > 0 ? (
          <>
            <input
              type="range"
              min={0}
              max={Math.floor(shownDuration)}
              step={1}
              value={Math.floor(shownPlayhead)}
              data-testid="video-progress"
              aria-label="播放进度"
              onChange={(e) => setDragSec(Number(e.target.value))}
              onPointerUp={() => void commitSeek()}
              // 手机上按住拖到格子外松手 / 系统手势打断时不会有 pointerup，
              // 本地拖动值就会永远压住权威播放头（「停止后进度条不归 0」的另一半）
              onPointerCancel={() => void commitSeek()}
              onBlur={() => void commitSeek()}
              onKeyUp={() => void commitSeek()}
              disabled={busy === 'videoSeek'}
              className="mt-1 w-full"
            />
            <div className="flex justify-between text-[10px] text-gray-400">
              <span>{fmt(shownPlayhead)}</span>
              <span>{fmt(shownDuration)}</span>
            </div>
          </>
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
          disabled={empty || busy === 'video:pause' || busy === 'video:resume' || busy === 'video:replay'}
          onClick={() => void onPlayToggle()}
          title={videoState?.playing ? '暂停' : videoState?.stopped ? '重播最后一段' : '继续'}
          data-testid="video-play-toggle"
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
          onClick={onStop}
          title="停止"
          className="rounded-md border border-gray-300 px-2.5 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          ⏹
        </button>

        {/* 循环开关：只放图标，状态名进 title / aria-label（2026-10-28 用户要求） */}
        <button
          type="button"
          onClick={() => void toggleLoop()}
          title={loopOn ? '循环播放：已开启（点击改为播完即停）' : '循环播放：已关闭（点击改为循环）'}
          aria-label={loopOn ? '循环播放已开启' : '循环播放已关闭'}
          aria-pressed={loopOn}
          className={
            'rounded-md border px-2 py-1 text-xs leading-none transition-colors ' +
            (loopOn
              ? 'border-rose-200 text-rose-600 hover:bg-rose-50'
              : 'border-gray-300 text-gray-600 hover:bg-gray-100')
          }
          data-testid="video-loop"
        >
          {loopOn ? '🔁' : '➡️'}
        </button>

        {/* 音量：喇叭图标就是「静音推送 / 带声推送」开关，滑杆紧跟循环按钮右侧 ——
            不再独占一行（与音乐控制台保持一致）。 */}
        <button
          type="button"
          onClick={toggleMutePush}
          title={mutePush ? '推送时静音 · 点击改为带声推送' : '推送时带声 · 点击改为静音推送'}
          aria-label={mutePush ? '改为带声推送' : '改为静音推送'}
          aria-pressed={mutePush}
          data-testid="video-mute-btn"
          className={
            'shrink-0 rounded-md border px-1.5 py-0.5 text-sm leading-none transition-colors ' +
            (mutePush
              ? 'border-gray-300 bg-gray-100 text-gray-500'
              : 'border-emerald-200 text-emerald-600 hover:bg-emerald-50')
          }
        >
          {mutePush ? '🔇' : '🔊'}
        </button>
        <input
          type="range"
          min={0}
          max={100}
          value={screenCfg?.videoVolume ?? 80}
          onChange={(e) => changeVolume(Number(e.target.value))}
          aria-label="音量"
          data-testid="video-volume"
          className="w-24"
        />
        <span className="w-8 shrink-0 text-right text-xs text-gray-500">{screenCfg?.videoVolume ?? 80}</span>
      </div>

      {/* 选片网格：单击选中 / 双击播放；每项 ▶ 在大屏播放 / 👁 本机预览 / 🗑 移出大屏视频列表 */}
      {/* flex-1 min-h-0：列表区吃满卡片剩余高度（行占位给的），超高内部滚动；
          min-h-[320px]：卡片再矮也至少看得见 3 列 × 2 排以上的视频格子 */}
      <div className="flex min-h-0 flex-1 flex-col gap-1">
        <span className="text-xs text-gray-400">
          大屏视频列表（{videos.length}）· 双击按「{modeLabel}」播放
        </span>
        {empty ? (
          <p className="rounded-md bg-gray-50 px-3 py-2 text-[11px] text-gray-400">
            {loading ? '加载中…' : '大屏视频列表为空 · 点右上「导入视频」'}
          </p>
        ) : (
          <div
            className="grid min-h-0 flex-1 grid-cols-3 gap-2 overflow-y-auto"
            data-list-fit="1"
            // 同图片控制台：列是 1fr，`aspect-video` 的高度无法在行定尺时从宽度换算，
            // 行只能按格子内容算高 → 多段视频时格子会上下重叠。显式给 max-content 定尺。
            style={{ gridAutoRows: 'max-content' }}
            data-testid="video-grid"
          >
            {videos.map((v) => {
              const on = v.id === selectedId;
              // 停止（整层收起）后角标要撤掉 —— 快照里还留着片名，光看名字会误判成在播
              const playing = Boolean(videoState?.playing) && videoState?.name === (v.name || v.filename);
              return (
                <div
                  key={v.id}
                  className={
                    'relative aspect-video overflow-hidden rounded-md border-2 transition-colors ' +
                    (on ? 'border-rose-500' : 'border-transparent bg-gray-100')
                  }
                  data-video-item={v.id}
                  data-selected={on ? 'true' : 'false'}
                >
                  {/* 单击选中 / 双击按当前方式播放：整格都是热区 */}
                  <button
                    type="button"
                    onClick={() => setSelectedId(v.id)}
                    onDoubleClick={() => void play(v)}
                    disabled={busy === `video:play:${v.id}`}
                    title={`${v.name || v.filename} · 双击按「${modeLabel}」播放`}
                    aria-label={`选择 ${v.name || v.filename}`}
                    className="absolute inset-0 block w-full disabled:opacity-50"
                  >
                    {/* 首帧：让 <video> 定位到 0.1s 取画。preload=metadata 只取文件头，
                        /media/raw 支持 Range，因此不会把整段视频拖进列表。 */}
                    <VideoThumb src={mediaRawSrc(v.url, v.id)} alt={v.name || v.filename} />
                  </button>
                  {playing ? (
                    <span className="pointer-events-none absolute left-1 top-1 rounded bg-emerald-600 px-1 text-[9px] text-white">
                      播放中
                    </span>
                  ) : null}
                  {/* 底部：片名（点透给上面的选片按钮）+ 三个操作按钮 */}
                  <div className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-black/45 px-1 py-1">
                    <span className="pointer-events-none min-w-0 flex-1 truncate text-[10px] text-white">
                      {v.name || v.filename}
                    </span>
                    <button
                      type="button"
                      onClick={() => void play(v)}
                      disabled={busy === `video:play:${v.id}`}
                      title="在大屏播放这一段"
                      aria-label="在大屏播放"
                      className="shrink-0 rounded bg-white/90 px-1.5 py-0.5 text-[11px] leading-none text-gray-700 transition-colors hover:bg-white disabled:opacity-60"
                    >
                      ▶
                    </button>
                    <button
                      type="button"
                      onClick={() => openPreview(v)}
                      title="本机预览（与大屏无关）"
                      aria-label="预览"
                      className="shrink-0 rounded bg-white/90 px-1.5 py-0.5 text-[11px] leading-none text-gray-700 transition-colors hover:bg-white"
                    >
                      👁
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeFromScreen(v)}
                      disabled={busy === `remove:${v.id}`}
                      title="从大屏视频列表移出（不会删除媒体库里的资源）"
                      aria-label="移出大屏视频列表"
                      className="shrink-0 rounded bg-white/90 px-1.5 py-0.5 text-[11px] leading-none text-red-600 transition-colors hover:bg-white disabled:opacity-60"
                    >
                      🗑
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <p className="text-right text-[10px] text-gray-300">
        控制器 {status?.lifecycle || 'ACTIVE'} · 大屏 {status?.online ?? 0} 台在线
      </p>

      {pickerOpen ? (
        <MediaPickerModal
          kind="video"
          // 已在视频列表里的片子：弹窗显示「已导入」且不可再选
          importedIds={videos.map((v) => v.id)}
          onClose={() => setPickerOpen(false)}
          onConfirm={(r) => void onPicked(r)}
        />
      ) : null}

      {preview ? <MediaPreviewModal item={preview} onClose={() => setPreview(null)} /> : null}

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
