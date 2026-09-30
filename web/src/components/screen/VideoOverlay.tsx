'use client';

/**
 * 大屏视频层（docs/08 §6.1 / §8.3 SC2-FE-1，等价升级参考实现的 `VideoOverlay.vue`）。
 *
 * 消费管理台推送视频的实时指令：
 *   - **code 7**（播放/停止）：`{url,mode,name,loop,muted,pauseMusic}`——
 *     `url` 空 = 收起视频；`mode=full` 整屏铺满（z30）/ `mode=window` 居中窗口（z20）；
 *   - **code 13**（走带）：`{action}` prev/next/pause/resume/stop；
 *   - 把视频实时态回报给父页，由父页每 2s 经 WS 上行 code 17 的 `video` 段。
 *
 * 现场铁律（复刻参考实现）：
 *   - 自动播被浏览器策略拦下 → **转静音**并浮出「点击开启声音」提示层；
 *   - 密码门未放行（`active=false`）时不加载、不播放（R5）；
 *   - `masterMute` / `previewMuted` 只改 `muted`，保留 `currentTime`（不打断）。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { mediaUrl } from '@/lib/publicConfig';
import type { ScreenLiveMedia } from '@/types/models';
import type { VideoCommand } from '@/app/screen/page';

interface VideoOverlayProps {
  /** 视频音量 0–100（`screen.videoVolume`） */
  volume: number;
  /** 大屏音乐/视频总开关（关=全场静默，不打断） */
  masterMute: boolean;
  /** 管理台预览静音（postMessage 通知，仅本机预览） */
  previewMuted: boolean;
  /** 是否允许播放（密码门放行后为 true） */
  active: boolean;
  /** 父页分发的视频命令（code 7/13） */
  command: VideoCommand | null;
  /** 视频实时态回报给父页（父页 2s 一次上行 code 17 的 video 段） */
  onMediaState: (state: ScreenLiveMedia | null) => void;
}

interface CurrentVideo {
  url: string;
  mode: 'full' | 'window';
  name: string;
  loop: boolean;
  muted: boolean;
}

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 80;
  return Math.min(Math.max(Math.round(value), 0), 100);
}

export default function VideoOverlay({
  volume,
  masterMute,
  previewMuted,
  active,
  command,
  onMediaState,
}: VideoOverlayProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [current, setCurrent] = useState<CurrentVideo | null>(null);
  const [playing, setPlaying] = useState(false);
  /** 自动播被拦 → 已转静音、等一次交互 */
  const [needsGesture, setNeedsGesture] = useState(false);
  /** 用户本地静音（M 键 / 提示层点击） */
  const [userMuted, setUserMuted] = useState(false);

  const onMediaStateRef = useRef(onMediaState);
  onMediaStateRef.current = onMediaState;

  const report = useCallback(() => {
    const el = videoRef.current;
    const cur = current;
    if (!el || !cur) {
      onMediaStateRef.current(null);
      return;
    }
    onMediaStateRef.current({
      name: cur.name || '',
      current: Number.isFinite(el.currentTime) ? el.currentTime : 0,
      duration: Number.isFinite(el.duration) ? el.duration : 0,
      playing: !el.paused && !el.ended,
      stopped: el.ended,
      ts: Date.now(),
    });
  }, [current]);

  const tryPlay = useCallback(async () => {
    const el = videoRef.current;
    if (!el) return;
    try {
      await el.play();
      setPlaying(true);
      setNeedsGesture(false);
    } catch {
      // 自动播被拦：转静音重试一次，仍失败则等用户交互
      el.muted = true;
      try {
        await el.play();
        setPlaying(true);
      } catch {
        setPlaying(false);
      }
      setNeedsGesture(true);
    }
    report();
  }, [report]);

  // 音量即时生效（不重载）
  useEffect(() => {
    const el = videoRef.current;
    if (el) el.volume = clampVolume(volume) / 100;
  }, [volume]);

  // 静音落到元素上：本地静音 ∪ 总开关 ∪ 预览静音（保留 currentTime）
  useEffect(() => {
    const el = videoRef.current;
    if (el) el.muted = userMuted || current?.muted || masterMute || previewMuted || needsGesture;
  }, [userMuted, masterMute, previewMuted, needsGesture, current?.muted]);

  // 密码门未放行：收起视频（R5）
  useEffect(() => {
    if (active) return;
    const el = videoRef.current;
    if (el) el.pause();
    setCurrent(null);
    setPlaying(false);
    onMediaStateRef.current(null);
  }, [active]);

  // 命令处理（code 7 / code 13）
  useEffect(() => {
    if (!command || !active) return;
    const el = videoRef.current;

    if (command.type === 'play') {
      const url = command.url ?? '';
      if (!url) {
        // url 空 = 收起视频
        if (el) el.pause();
        setCurrent(null);
        setPlaying(false);
        onMediaStateRef.current(null);
        return;
      }
      setNeedsGesture(false);
      setCurrent({
        url,
        mode: command.mode === 'window' ? 'window' : 'full',
        name: command.name ?? '',
        loop: Boolean(command.loop),
        muted: Boolean(command.muted),
      });
      return;
    }

    if (command.type === 'ctrl' && current) {
      const action = command.action;
      if (action === 'pause') {
        el?.pause();
        setPlaying(false);
        report();
      } else if (action === 'resume') {
        void tryPlay();
      } else if (action === 'stop') {
        el?.pause();
        if (el) {
          try {
            el.currentTime = 0;
          } catch {
            /* 未加载完忽略 */
          }
        }
        setPlaying(false);
        report();
      } else if (action === 'next' || action === 'prev') {
        // 单段视频：next/prev 退化为从头重播
        if (el) {
          try {
            el.currentTime = 0;
          } catch {
            /* ignore */
          }
        }
        void tryPlay();
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [command?.seq, active]);

  // 当前视频变化 / 放行：对齐 <video> 源并按需起播
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (!active || !current) {
      el.pause();
      el.removeAttribute('src');
      try {
        el.load();
      } catch {
        /* ignore */
      }
      return;
    }
    const abs = mediaUrl(current.url);
    if (el.getAttribute('src') !== abs) {
      el.src = abs;
      try {
        el.load();
      } catch {
        /* ignore */
      }
    }
    void tryPlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.url, active]);

  // 全局首次交互解锁
  useEffect(() => {
    if (!needsGesture) return undefined;
    const onGesture = () => {
      setUserMuted(false);
      setNeedsGesture(false);
      void tryPlay();
    };
    window.addEventListener('pointerdown', onGesture, true);
    return () => window.removeEventListener('pointerdown', onGesture, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [needsGesture]);

  const visible = active && Boolean(current);

  return (
    <>
      <video
        ref={videoRef}
        className={
          visible
            ? current?.mode === 'window'
              ? 'video-layer video-window'
              : 'video-layer video-full'
            : 'video-layer video-hidden'
        }
        data-video-mode={current?.mode ?? 'full'}
        data-video-playing={playing ? 'true' : 'false'}
        playsInline
        loop={current?.loop ?? false}
        onLoadedMetadata={report}
        onTimeUpdate={report}
        onPlay={report}
        onPause={report}
        onEnded={report}
        style={{ display: visible ? 'block' : 'none' }}
      />
      {visible && needsGesture ? (
        <div className="video-gate" role="button" tabIndex={0}>
          <span className="video-gate-card">
            <span className="video-gate-icon" aria-hidden="true">
              🔇
            </span>
            <span className="video-gate-text">点击屏幕任意位置开启声音</span>
          </span>
        </div>
      ) : null}
      {visible && !needsGesture ? (
        <button
          type="button"
          className="screen-video-btn"
          onClick={() => setUserMuted((prev) => !prev)}
          aria-label="视频声音开关"
          title={userMuted ? '取消静音' : '静音'}
        >
          {userMuted || masterMute ? '🔇' : '🔊'}
        </button>
      ) : null}
    </>
  );
}
