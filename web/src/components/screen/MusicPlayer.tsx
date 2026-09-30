'use client';

/**
 * 大屏背景音乐（PORT-SC-2 / P3-05 + 一期 SC1-FE-4，等价升级 screen/components/Music.vue）。
 *
 * 配置驱动（`screen.*` 经 `/config/public` 下发）+ 遥控驱动（WS code 10/11/12）：
 *   - `musicMode` **四态**：`single` 单曲循环 / `sequence` 顺序播放 / `random` 随机 / `once` 单次播放；
 *   - 歌单 `musicPlaylist`（空则单曲 `musicUrl` 兜底；再空则不出声）；
 *   - code 10 `media-seek` 拨播放头（**暂停态只拨头、不自动续播**）；
 *   - code 11 `music` 推送切歌（url 空 = 停止推送、歌单接回）；
 *   - code 12 `music-ctrl` prev/next/pause/resume/stop；
 *   - 每 2s 由父页经 WS 上行 code 17 上报（本组件把实时态回报给父页）。
 *
 * 现场铁律（复刻主仓库）：默认关闭；首次交互被浏览器自动播策略拦下 → 「点击开启」；
 * M 键本地静音（不影响配置）。`masterMute`（大屏音乐总开关）与 `previewMuted`（管理台预览）
 * 都只改 `audio.muted`，**保留 currentTime、不重载媒体**。
 *
 * 三条边界（docs/08 §6.3）：空歌单兜底/禁用；单曲 + sequence 的 next/prev 退化为从头重播；
 * 播到末尾 `once` 停住、`single` 重头；暂停态 seek 不续播；stop 归零不续播。
 */

import { useEffect, useRef, useState } from 'react';
import { mediaUrl } from '@/lib/publicConfig';
import type { PublicTrack, ScreenLiveMedia } from '@/types/models';
import type { MusicCommand } from '@/app/screen/page';

interface MusicPlayerProps {
  /** 单曲地址（站内相对路径，如 /media/raw/3）——歌单为空时的兜底 */
  musicUrl: string;
  /** 单曲名（角标 / 上报用） */
  musicName: string;
  /** 是否启用背景音乐（默认关闭） */
  musicEnabled: boolean;
  /** 音量 0–100 */
  musicVolume: number;
  /** 播放模式：single/sequence/random/once */
  musicMode: string;
  /** 歌单（空则用单曲兜底） */
  musicPlaylist: PublicTrack[];
  /** 大屏音乐总开关（关=全场静默，不打断播放） */
  masterMute: boolean;
  /** 管理台预览静音（postMessage 通知，仅本机预览） */
  previewMuted: boolean;
  /** 是否允许播放（密码门放行且配置就绪后为 true） */
  active: boolean;
  /** 父页分发的即时命令（code 10/11/12） */
  command: MusicCommand | null;
  /** 实时态回报给父页（父页 2s 一次经 WS 上行 code 17） */
  onMediaState: (state: ScreenLiveMedia | null) => void;
}

/** 音量兜底：后端值可能越界，统一夹到 0–100 */
function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 60;
  return Math.min(Math.max(Math.round(value), 0), 100);
}

export default function MusicPlayer({
  musicUrl,
  musicName,
  musicEnabled,
  musicVolume,
  musicMode,
  musicPlaylist,
  masterMute,
  previewMuted,
  active,
  command,
  onMediaState,
}: MusicPlayerProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [needsGesture, setNeedsGesture] = useState(false);

  /** 当前歌单下标（用 ref：不需要重渲染，命令处理时读最新） */
  const indexRef = useRef(0);
  /** 推送覆盖（null = 歌单；非空 = 立即切歌、歌单让位） */
  const pushedRef = useRef<{ url: string; name: string } | null>(null);
  /** 是否处于「已停止」（区别于暂停）：stop / once 播完为 true */
  const stoppedRef = useRef(false);
  /** 是否已进入过播放（避免 goback 误报） */
  const onMediaStateRef = useRef(onMediaState);
  onMediaStateRef.current = onMediaState;

  // 歌单（空则单曲兜底）+ 稳定指纹（音量/静默变更不改变它 → 不重载源，R3）
  const playlist: PublicTrack[] =
    musicPlaylist && musicPlaylist.length
      ? musicPlaylist
      : musicUrl
        ? [{ id: 0, url: musicUrl, name: musicName || '背景音乐' }]
        : [];
  const playlistKey = playlist.map((t) => `${t.id}#${t.url}`).join('|');
  const ready = active && musicEnabled && playlist.length > 0;

  /** 当前应播放的曲目（推送优先，其次歌单当前项） */
  const currentTrack = (): PublicTrack | null => {
    if (pushedRef.current) return { id: -1, url: pushedRef.current.url, name: pushedRef.current.name };
    return playlist[indexRef.current] ?? null;
  };

  /** 把实时态回报给父页（父页负责 2s 上行） */
  const report = () => {
    const audio = audioRef.current;
    const track = currentTrack();
    if (!audio || !track) {
      onMediaStateRef.current(null);
      return;
    }
    onMediaStateRef.current({
      name: track.name || '',
      current: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
      duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      playing: !audio.paused && !audio.ended && !stoppedRef.current,
      stopped: stoppedRef.current,
      ts: Date.now(),
    });
  };

  const tryPlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    try {
      await audio.play();
      stoppedRef.current = false;
      setPlaying(true);
      setNeedsGesture(false);
    } catch {
      // 失败几乎总是「浏览器要求先有用户交互」：切到等一次点击的状态
      setPlaying(false);
      setNeedsGesture(true);
    }
    report();
  };

  /** 对齐 <audio> 源并按需起播（曲源 / 放行状态变化时调用） */
  const applySource = (autoplay: boolean) => {
    const audio = audioRef.current;
    if (!audio) return;
    const track = currentTrack();
    if (!ready || !track) {
      audio.pause();
      audio.removeAttribute('src');
      try {
        audio.load();
      } catch {
        // 空源 load() 的浏览器差异，忽略
      }
      setPlaying(false);
      setNeedsGesture(false);
      report();
      return;
    }
    const abs = mediaUrl(track.url);
    // 用 getAttribute 比较而不是 audio.src：后者会被浏览器补成绝对地址，比不准
    if (audio.getAttribute('src') !== abs) {
      audio.src = abs;
      try {
        audio.load();
      } catch {
        // 忽略
      }
    }
    if (autoplay) void tryPlay();
    else report();
  };

  // 音量即时生效（不重载、不重启播放）
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.volume = clampVolume(musicVolume) / 100;
  }, [musicVolume]);

  // 静音落到元素上：本地 M 键 ∪ 总开关 ∪ 预览静音（都保留 currentTime）
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.muted = muted || masterMute || previewMuted;
  }, [muted, masterMute, previewMuted]);

  // 曲源 / 放行状态变化：重置到第一首并对齐源（不因音量/静默变更而重载 → R3）
  useEffect(() => {
    indexRef.current = 0;
    applySource(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlistKey, ready]);

  // 即时命令（code 10/11/12）：未放行时不响应（R5）
  useEffect(() => {
    if (!command || !active) return;
    const audio = audioRef.current;
    if (!audio) return;

    if (command.type === 'seek') {
      const target = command.current ?? 0;
      if (Number.isFinite(target)) {
        const max = Number.isFinite(audio.duration) ? audio.duration : target;
        audio.currentTime = Math.max(0, Math.min(target, max));
      }
      // 暂停态 seek：只拨播放头，不自动续播
      report();
      return;
    }

    if (command.type === 'push') {
      if (!command.url) {
        pushedRef.current = null;
        applySource(true); // 歌单接回
      } else {
        pushedRef.current = { url: command.url, name: command.name || '' };
        // 环节绑定（code 8）可携带 action：pause=对齐后停在暂停态 / stop=归零停住；
        // 空 = 立即切歌并起播（普通推送 / code 11 语义）。
        const act = command.action;
        if (act === 'pause' || act === 'stop') {
          applySource(false);
          stoppedRef.current = act === 'stop';
          setPlaying(false);
          report();
        } else {
          applySource(true); // 立刻切歌
        }
      }
      return;
    }

    if (command.type === 'ctrl') {
      const action = command.action;
      if (action === 'pause') {
        audio.pause();
        setPlaying(false);
        report();
      } else if (action === 'resume') {
        void tryPlay();
      } else if (action === 'stop') {
        audio.pause();
        try {
          audio.currentTime = 0;
        } catch {
          // 未加载完时可能抛，忽略
        }
        stoppedRef.current = true;
        setPlaying(false);
        report();
      } else if (action === 'next' || action === 'prev') {
        // next/prev 由大屏自行结束推送、回歌单再切片
        pushedRef.current = null;
        const n = playlist.length;
        if (n <= 1) {
          indexRef.current = 0; // 单曲 / 空：退化为从头重播
        } else if (action === 'next') {
          indexRef.current = (indexRef.current + 1) % n;
        } else {
          indexRef.current = (indexRef.current - 1 + n) % n;
        }
        applySource(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [command?.seq, active]);

  // 播到末尾：按 musicMode 处置（single 重头 / once 停 / sequence·random 切片）
  const onEnded = () => {
    const audio = audioRef.current;
    if (!audio) return;
    const mode = musicMode || 'sequence';
    if (pushedRef.current) {
      if (mode === 'once') {
        stoppedRef.current = true;
        setPlaying(false);
        report();
      } else {
        try {
          audio.currentTime = 0;
        } catch {
          /* ignore */
        }
        void tryPlay();
      }
      return;
    }
    if (mode === 'single') {
      try {
        audio.currentTime = 0;
      } catch {
        /* ignore */
      }
      void tryPlay();
      return;
    }
    if (mode === 'once') {
      stoppedRef.current = true;
      setPlaying(false);
      report();
      return;
    }
    if (playlist.length <= 1) {
      try {
        audio.currentTime = 0;
      } catch {
        /* ignore */
      }
      void tryPlay();
      return;
    }
    if (mode === 'random') {
      indexRef.current = Math.floor(Math.random() * playlist.length);
    } else {
      indexRef.current = (indexRef.current + 1) % playlist.length;
    }
    applySource(true);
  };

  // 全局首次交互解锁 + M 键静音
  useEffect(() => {
    const onGesture = () => {
      if (needsGesture) void tryPlay();
    };
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'm' || event.key === 'M') setMuted((prev) => !prev);
    };
    window.addEventListener('pointerdown', onGesture, true);
    window.addEventListener('keydown', onKeydown);
    return () => {
      window.removeEventListener('pointerdown', onGesture, true);
      window.removeEventListener('keydown', onKeydown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsGesture]);

  return (
    <>
      <audio
        ref={audioRef}
        preload="auto"
        onEnded={onEnded}
        onLoadedMetadata={report}
        onTimeUpdate={report}
        onPlay={report}
        onPause={report}
      />
      {ready && needsGesture ? (
        <div className="music-gate">
          <span className="music-gate-card">
            <span className="music-gate-icon" aria-hidden="true">
              🎵
            </span>
            <span className="music-gate-text">点击屏幕任意位置开启背景音乐</span>
          </span>
        </div>
      ) : null}
      {ready && !needsGesture ? (
        <button
          type="button"
          className="screen-music-btn"
          onClick={() => setMuted((prev) => !prev)}
          aria-label="背景音乐开关"
          title={muted ? '取消静音（快捷键 M）' : '静音（快捷键 M）'}
        >
          {muted || masterMute ? '🔇' : '🎵'}
        </button>
      ) : null}
    </>
  );
}
