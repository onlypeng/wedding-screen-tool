'use client';

/**
 * 大屏视频层 —— **权威状态的执行器**（docs/08 §6.1 / SC2-FE-1）。
 *
 * 改造前后差别：以前靠 code 7 / code 13「动作」驱动，本组件自己维护「当前在放哪一段、
 * 播没播、暂停还是收起」。现在这些都在后端「大屏服务」的快照里
 * （`video{visible,url,mode,loop,muted,playing,position,positionedAt}`），
 * 本组件只负责把 `<video>` 对齐过去——预览窗与现场因此天然同帧。
 *
 * 现场铁律（保留）：
 *   - 自动播被浏览器策略拦下 → **转静音**再试，仍失败则浮出「点击开启声音」；
 *   - 密码门未放行（`active=false`）时不加载、不播放（R5）；
 *   - `masterMute` / `previewMuted` 只改 `muted`，保留 `currentTime`（不打断）。
 *     两者都经 `lib/screenAudioGate` 的闸口判定 —— `masterMute` 是**大屏声音总开关**，
 *     关掉时视频要彻底没声（不是「只当一条 muted 分支」）。
 *
 * 播完不自己收起：上报 `ended`，由服务端决定（并顺带把让位的背景音乐接回来）。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { mediaUrl } from '@/lib/publicConfig';
import { applyGate, isGated } from '@/lib/screenAudioGate';
import type { ScreenLiveMedia, ScreenSnapshotVideo } from '@/types/models';

interface VideoOverlayProps {
  /** 视频音量 0–100（`screen.videoVolume`） */
  volume: number;
  /** 大屏声音总开关（关 = 全场静音，不打断） */
  masterMute: boolean;
  /** 管理台预览静音（postMessage 通知，仅本机预览） */
  previewMuted: boolean;
  /** 是否允许播放（密码门放行后为 true） */
  active: boolean;
  /** 权威视频状态（快照）；null = 尚未拿到快照 */
  snapshot: ScreenSnapshotVideo | null;
  /** 视频实时态回报给父页（父页 2s 一次上行 code 17 的 video 段） */
  onMediaState: (state: ScreenLiveMedia | null) => void;
  /** 播完通知：是否收起由服务端决定 */
  onEnded: () => void;
}

/** 与服务端一致的漂移容差（秒） */
const DRIFT_TOLERANCE = 2.0;
const SEEK_COOLDOWN_MS = 2000;

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 80;
  return Math.min(Math.max(Math.round(value), 0), 100);
}

export default function VideoOverlay({
  volume,
  masterMute,
  previewMuted,
  active,
  snapshot,
  onMediaState,
  onEnded,
}: VideoOverlayProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  /** 自动播被拦 → 已转静音、等一次交互 */
  const [needsGesture, setNeedsGesture] = useState(false);
  /** 用户本地静音（提示层点击） */
  const [userMuted, setUserMuted] = useState(false);

  const onMediaStateRef = useRef(onMediaState);
  onMediaStateRef.current = onMediaState;
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  const snapRef = useRef<ScreenSnapshotVideo | null>(snapshot);
  snapRef.current = snapshot;
  const lastSeekAtRef = useRef(0);

  const url = snapshot?.url ?? '';
  const visible = active && Boolean(snapshot?.visible) && Boolean(url);
  const playing = Boolean(snapshot?.playing);
  /** 服务端走带序号：同一段视频「重新推送 / 从头播」时 url 不变，只能靠它发现 */
  const seq = snapshot?.seq ?? 0;
  const mode = snapshot?.mode === 'window' ? 'window' : 'full';
  const loop = Boolean(snapshot?.loop);

  const report = useCallback(() => {
    const el = videoRef.current;
    const state = snapRef.current;
    if (!el || !state || !state.visible || !state.url) {
      onMediaStateRef.current(null);
      return;
    }
    onMediaStateRef.current({
      name: state.name || '',
      current: Number.isFinite(el.currentTime) ? el.currentTime : 0,
      duration: Number.isFinite(el.duration) ? el.duration : 0,
      playing: !el.paused && !el.ended,
      stopped: el.ended,
      ts: Date.now(),
      // 同音乐：认领「我说的是哪一段视频」，服务端据此丢弃过期上报
      url: state.url,
      seq: state.seq,
    });
  }, []);

  const tryPlay = useCallback(async () => {
    const el = videoRef.current;
    if (!el) return;
    // 关掉总开关后**不去无谓地起播**：静音播放虽不发声，但白占带宽、也让
    // 「全场静音」的现场多一段没人看的画面。等总开关打开时快照的 playing 仍是 true，
    // 下面那条「播放态对齐」effect 会把它接起来（进度按快照的 position 对齐，不跳变）。
    if (isGated({ masterMute, previewMuted })) {
      report();
      return;
    }
    try {
      await el.play();
      setNeedsGesture(false);
    } catch {
      // 自动播被拦：转静音重试一次，仍失败则等用户交互
      el.muted = true;
      try {
        await el.play();
      } catch {
        // 仍然失败：保持等交互状态
      }
      setNeedsGesture(true);
    }
    report();
  }, [report, masterMute, previewMuted]);

  const seekTo = useCallback((el: HTMLVideoElement, target: number) => {
    const apply = () => {
      try {
        el.currentTime = Math.max(0, target);
      } catch {
        // 未加载完忽略
      }
    };
    if (el.readyState >= 1) apply();
    else el.addEventListener('loadedmetadata', apply, { once: true });
    lastSeekAtRef.current = Date.now();
  }, []);

  /**
   * 快照推算的「此刻应该在的播放头」；**循环播放返回 null**（= 不对齐）。
   *
   * <h3>★ 循环播放为什么必须放弃对齐</h3>
   * 循环是**元素自己**把 `currentTime` 绕回 0 的（`loop` 属性），而服务端的
   * `position` 是「某一刻的播放头 + 那一刻的时间戳」，它会一直往前长：
   * 第二圈时客户端在 1 秒、推算值已经 6 秒 —— 漂移纠正于是判定「落后 5 秒」，
   * 把播放头 seek 到 6 秒（片尾），元素立刻结束又绕回 0…
   * 现场表现就是**视频一直重复开头、永远播不完**（2026-11-06 手机端实测：
   * 5.2 秒的片子每 3 秒被拽回一次，服务端 `position` 被压到 0.75 秒不动）。
   *
   * 循环点本来就只有元素知道（它按自己的解码时长绕回），服务端无从推算，
   * 所以这一路直接不对齐：让 `<video loop>` 自己跑，快照只用来决定「放哪一段」。
   */
  const expectedTimeOf = useCallback((state: ScreenSnapshotVideo | null): number | null => {
    if (!state || !state.url) return null;
    if (state.loop) return null;
    return state.playing
      ? state.position + (Date.now() - state.positionedAt) / 1000
      : state.position;
  }, []);

  // 音量即时生效（不重载）
  useEffect(() => {
    const el = videoRef.current;
    if (el) el.volume = clampVolume(volume) / 100;
  }, [volume]);

  // 静音落到元素上：本地静音 ∪ 快照静音 ∪ 大屏声音总开关 ∪ 预览静音（保留 currentTime）。
  // 一律经闸口判定 —— 总开关关掉时视频也必须彻底没声（它不只是一条 `muted` 分支）。
  useEffect(() => {
    applyGate(videoRef.current, {
      masterMute,
      previewMuted,
      localMuted: userMuted,
      autoplayBlocked: needsGesture,
      mediaMuted: Boolean(snapshot?.muted),
    });
  }, [userMuted, masterMute, previewMuted, needsGesture, snapshot?.muted]);

  // 源同步：只在 url 变化时换源；换源后按快照对齐播放头（刷新/重连能接着放）
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (!visible) {
      el.pause();
      el.removeAttribute('src');
      try {
        el.load();
      } catch {
        // ignore
      }
      setNeedsGesture(false);
      onMediaStateRef.current(null);
      return;
    }
    const abs = mediaUrl(url);
    if (el.getAttribute('src') !== abs) {
      el.src = abs;
      try {
        el.load();
      } catch {
        // ignore
      }
      const target = expectedTimeOf(snapRef.current);
      if (target != null && target > 0.5) seekTo(el, target);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, visible]);

  // 播放 / 暂停态对齐
  // 依赖里带上 masterMute / previewMuted：静音的这段时间 `tryPlay()` 会主动不播，
  // 一旦开关被打开（依赖变化）就要立刻把画面接回来，不用等下一次快照推送。
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !visible) return;
    if (playing) {
      if (el.paused) void tryPlay();
    } else if (!el.paused) {
      el.pause();
      report();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, visible, masterMute, previewMuted]);

  // 走带对齐（快照 seq 变化）：同一段视频重新推送 / 从头播时 url 不变，
  // 光靠 url 变化发现不了——会把 <video> 留在 ended 状态，既不出画面还持续上报旧播放头。
  useEffect(() => {
    const el = videoRef.current;
    const state = snapRef.current;
    if (!el || !state || !state.visible || !state.url || !visible) return;
    const target = expectedTimeOf(state);
    if (target != null && Math.abs(el.currentTime - target) > 0.3) seekTo(el, target);
    if (state.playing && el.paused) void tryPlay();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq, visible]);

  // 漂移纠正：每秒核对一次（缓冲卡顿由服务端兜底）
  //
  // ★ 只**往前**拉，从不往回拽：往回跳是「重启」，那只能由服务端指令（seq 变化）触发。
  //   双向纠正时，一块卡住的屏会被反复拽回几秒前 —— 现场就是「一直重复开头」。
  useEffect(() => {
    if (!visible) return undefined;
    const timer = window.setInterval(() => {
      const el = videoRef.current;
      const state = snapRef.current;
      if (!el || !state || !state.playing || el.readyState < 1) return;
      if (el.seeking || Date.now() - lastSeekAtRef.current < SEEK_COOLDOWN_MS) return;
      const expected = expectedTimeOf(state);
      // 循环播放没有权威播放头（见 expectedTimeOf 的说明）；越过片尾也别再追
      if (expected == null) return;
      if (state.duration > 0 && expected > state.duration + 1) return;
      if (expected - el.currentTime > DRIFT_TOLERANCE) seekTo(el, expected);
    }, 1000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, seekTo, expectedTimeOf]);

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
  }, [needsGesture, tryPlay]);

  return (
    <>
      <video
        ref={videoRef}
        className={
          visible
            ? mode === 'window'
              ? 'video-layer video-window'
              : 'video-layer video-full'
            : 'video-layer video-hidden'
        }
        data-video-mode={mode}
        data-video-playing={playing ? 'true' : 'false'}
        playsInline
        loop={loop}
        onLoadedMetadata={report}
        onTimeUpdate={report}
        onPlay={report}
        onPause={report}
        onEnded={() => {
          // 不自己收起：上报服务端，由它决定（并顺带把让位的音乐接回来）
          onEndedRef.current?.();
          report();
        }}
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
      {/* 这里原本有一个右下角的「🔊/🔇 音量图标」按钮（screen-video-btn）。
          现场大屏不需要它：① 婚礼现场由控制台统一控音量（screen.videoVolume），
          大屏上不该再有一个「谁都能改」的入口；② 它会被投屏拍到，破坏画面。
          需要静音请用控制台的「🔇 静音推送 / 大屏音乐」开关。 */}
    </>
  );
}
