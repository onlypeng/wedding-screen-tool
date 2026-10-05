'use client';

/**
 * 大屏控制台状态 hook（docs/08 §7.2 SC1-FE-1 + §8.3 SC3-FE-1）。
 *
 * 状态来源（§1.3 Q2 定案）：**WS code 20 为主 + 轮询降级**。
 *   - 观察会话 = `?role=admin`（`ADMIN_WATCH`，不计入大屏在线台数）；
 *   - code 20 → 覆盖 status；code 17 → 记 live（音乐/视频进度条 + 缓存进度）；
 *     code 9 → 记 photoIndex（照片墙当前张，缩略走带跟随）；
 *   - 降级触发（§10 R6 + §8.3 SC3-BE-2）：WS 非 open **或** 距上次 code 20 > 8s →
 *     起降级轮询：`status` 5s + `live-state` 1s（三期：1s 轻量快照兜底进度）；
 *     恢复收到 code 20 → 停轮询、回事件驱动。
 *
 * 另暴露 `busy`/`run`：给各卡片统一「操作中」态与错误收口。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getScreenLiveState, getScreenStatus } from '@/lib/adminApi';
import {
  SCREEN_LIVE_POLL_MS,
  SCREEN_STATUS_POLL_MS,
  SCREEN_STATUS_STALE_MS,
  createStatusPoller,
  subscribeConsole,
} from '@/lib/screenConsole';
import { getAdminClient } from '@/lib/ws';
import type { WsStatus } from '@/lib/ws';
import type { ScreenLiveMedia, ScreenLiveState, ScreenSnapshot, ScreenStatusDto } from '@/types/models';

/** 媒体状态多久没更新就视为「已停」——控制台据此隐藏进度条（§6.2：6s） */
export const LIVE_STALE_MS = 6000;

export interface UseScreenConsoleResult {
  status: ScreenStatusDto | null;
  /** 大屏上报的媒体实时态（code 17），为 null 表示暂无 */
  live: ScreenLiveState | null;
  /** 上次收到 live 的时间戳（供 6s 隐藏判定） */
  liveAt: number;
  /**
   * 照片墙当前张（0 起）。来源优先级：code 9 实时转发 > status.photoIndex；
   * 两者皆无（未上报）时为 -1，界面据此隐藏高亮。
   */
  photoIndex: number;
  /** 照片墙是否处于「暂停自动轮播」（权威快照派生，重开控制台也一致） */
  photoPaused: boolean;
  /** 照片墙是否被「停止」而整层隐藏（权威快照派生） */
  photoHidden: boolean;
  /** 音乐是否处于「推送指定曲目」状态（权威快照派生） */
  musicPushed: boolean;
  loading: boolean;
  error: string | null;
  /** 当前管理台观察会话连接状态 */
  wsStatus: WsStatus;
  /** 是否处于轮询降级态 */
  polling: boolean;
  /** 主动刷新一次状态（HTTP） */
  refresh: () => Promise<void>;
  /** 当前操作 key（各卡片按 key 禁用按钮） */
  busy: string | null;
  /** 统一「操作中」包裹：设置 busy、跑动作、清理；出错原样抛出由调用方 toast */
  run: <T>(key: string, action: () => Promise<T>) => Promise<T>;
}

/** 把后端返回的媒体态 JSON 串解析成对象（空串 / 坏数据 → null） */
function parseMedia(raw: string | undefined | null): ScreenLiveMedia | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ScreenLiveMedia;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * 把权威快照里的媒体段折算成控制台卡片认识的实时态。
 *
 * 快照给的是「定位点 + 定位时刻」（`position` / `positionedAt`），这里按当前时刻算出
 * `current`——所以控制台每秒本地重算一次即可让进度条顺滑前进，**不需要任何额外请求**，
 * 也不再依赖「某块屏是否在线上报」。
 */
function mediaFromSnapshot(input: {
  name: string;
  playing: boolean;
  stopped: boolean;
  position: number;
  positionedAt: number;
  duration: number;
  active: boolean;
}): ScreenLiveMedia | undefined {
  if (!input.active) return undefined;
  const current =
    input.playing && input.positionedAt > 0
      ? input.position + (Date.now() - input.positionedAt) / 1000
      : input.position;
  return {
    name: input.name || '',
    current: Math.max(0, current),
    duration: input.duration,
    playing: input.playing,
    stopped: input.stopped,
    ts: Date.now(),
  };
}

/** 快照 → 控制台实时态（`live` 的同形状，卡片无需改动） */
function liveFromSnapshot(s: ScreenSnapshot): ScreenLiveState {
  return {
    music: mediaFromSnapshot({
      name: s.music?.name ?? '',
      playing: Boolean(s.music?.playing),
      stopped: Boolean(s.music?.stopped),
      position: s.music?.position ?? 0,
      positionedAt: s.music?.positionedAt ?? 0,
      duration: s.music?.duration ?? 0,
      active: Boolean(s.music?.url),
    }),
    video: mediaFromSnapshot({
      name: s.video?.name ?? '',
      playing: Boolean(s.video?.playing),
      // 视频没有独立的 stopped 位：「整层收起」（走带 stop / code 7 收起）就是它的停止态
      stopped: !s.video?.visible,
      position: s.video?.position ?? 0,
      positionedAt: s.video?.positionedAt ?? 0,
      duration: s.video?.duration ?? 0,
      // 停止后 visible=false 但 url 仍在 —— 进度条要留着（现场要看得见「停在哪、片子多长」），
      // 只有从未推送过视频（url 空）才认为这路媒体不存在
      active: Boolean(s.video?.url),
    }),
  };
}

export function useScreenConsole(): UseScreenConsoleResult {
  const [status, setStatus] = useState<ScreenStatusDto | null>(null);
  const [live, setLive] = useState<ScreenLiveState | null>(null);
  const [liveAt, setLiveAt] = useState(0);
  const [photoIndex, setPhotoIndex] = useState(-1);
  /**
   * 最新权威快照（落 state 而不只放 ref）。
   *
   * 为什么需要：控制台里有一批「开关型」状态（照片墙暂停 / 照片已隐藏 / 音乐处于推送态）
   * 过去存在卡片组件的局部 state 里，切走 Tab 再回来组件重挂载 → 全部回到默认值，
   * 表现为「重新打开后台大屏控制时部分设置不生效」。它们全部改由快照派生后，
   * 重开即与现场一致。
   */
  const [snap, setSnap] = useState<ScreenSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsStatus>('closed');
  const [polling, setPolling] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  /** 上次「WS 收到 code 20」的时间（判定假活；轮询刷新**不**更新它） */
  const lastWsStatusAtRef = useRef(0);
  const pollingRef = useRef(false);
  /** 最新权威快照（供 1s 插值定时器读取，避免闭包旧值） */
  const snapRef = useRef<ScreenSnapshot | null>(null);

  /** HTTP 刷新一次状态（更新 status，但不改 WS 时间戳） */
  const refresh = useCallback(async () => {
    try {
      const res = await getScreenStatus();
      // 必须是**对象**才认：历史上 code 20 的 JSON 字符串没被解一层就落进 state，
      // 结果 `status.xxx` 全拿不到值，整条状态带回落默认值、弹幕恒显示「已静默」。
      // 这里做一道类型兜底，防止下一个来源再把非对象灌进来。
      if (res.code === 200 && res.data && typeof res.data === 'object') {
        setStatus(res.data);
        setError(null);
      } else {
        setError(res.msg || '加载大屏状态失败');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载大屏状态失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, []);

  /** 1s 轻量快照（降级态专用）：进度/生命周期/媒体态兜底。非 peek 轮询 = 控制器心跳。 */
  const pollLiveState = useCallback(async () => {
    try {
      const res = await getScreenLiveState(false);
      if (res.code === 200 && res.data) {
        const d = res.data;
        setLive({ music: parseMedia(d.screenMusicState) ?? undefined, video: parseMedia(d.screenVideoState) ?? undefined });
        setLiveAt(Date.now());
        if (typeof d.photoIndex === 'number') setPhotoIndex(d.photoIndex);
      }
    } catch {
      // 降级轮询失败静默：保持上一份快照
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /**
   * 收到权威快照：直接用**服务端**的进度/状态刷新控制台。
   *
   * 这是「控制台进度条实时同步」的落点——值来自「大屏服务」而不是某块屏的上报，
   * 因此现场一块屏都没开时进度照样在走，多屏时也不会哪个屏最后说话就代表谁。
   */
  const applySnapshot = useCallback((s: ScreenSnapshot) => {
    snapRef.current = s;
    setSnap(s);
    setLive(liveFromSnapshot(s));
    setLiveAt(Date.now());
    if (typeof s.photo?.index === 'number') setPhotoIndex(s.photo.index);
  }, []);

  // 1 秒本地插值：快照里带 position/positionedAt，自己推算即可让进度条顺滑前进（零网络开销）。
  // 降级轮询期间让位给 HTTP 值（此时收不到新快照，继续插值会把过期的旧快照反复盖回去）。
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (pollingRef.current) return;
      const s = snapRef.current;
      if (!s) return;
      setLive(liveFromSnapshot(s));
      setLiveAt(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // 订阅观察会话 + 降级调度
  useEffect(() => {
    const adminClient = getAdminClient();
    const statusPoller = createStatusPoller(() => void refresh(), SCREEN_STATUS_POLL_MS);
    const livePoller = createStatusPoller(() => void pollLiveState(), SCREEN_LIVE_POLL_MS);

    const setPollingState = (next: boolean) => {
      pollingRef.current = next;
      setPolling(next);
    };

    const stopPollers = () => {
      statusPoller.stop();
      livePoller.stop();
    };

    /** 每次连接状态变化 / 心跳检查：决定是否启用降级轮询 */
    const evaluate = () => {
      const ws = adminClient.getStatus();
      setWsStatus(ws);
      const stale = Date.now() - lastWsStatusAtRef.current > SCREEN_STATUS_STALE_MS;
      const needPoll = ws !== 'open' || stale;
      if (needPoll && !pollingRef.current) {
        statusPoller.start();
        livePoller.start();
        setPollingState(true);
      } else if (!needPoll && pollingRef.current) {
        stopPollers();
        setPollingState(false);
      }
    };

    const offConsole = subscribeConsole({
      onStatus: (next) => {
        setStatus(next);
        setError(null);
        setLoading(false);
        lastWsStatusAtRef.current = Date.now();
        // 收到 code 20 = 事件驱动恢复，停轮询
        if (pollingRef.current) {
          stopPollers();
          setPollingState(false);
        }
      },
      onLive: (next) => {
        // 有权威快照时以快照为准：大屏上报只当「传感器」（服务端据它纠偏），
        // 不再直接决定控制台看到的值，避免「最后上报的那块屏」压掉服务端状态。
        if (snapRef.current) return;
        setLive(next);
        setLiveAt(Date.now());
      },
      onSnapshot: applySnapshot,
      onProgress: (progress) => {
        // code 9 照片墙进度转发：立即高亮当前张（无需等下一次 status）
        setPhotoIndex(progress.index);
      },
      onOpen: () => {
        // 首开 / 重连：立即对齐一次运行态
        void refresh();
      },
    });

    const offStatus = adminClient.onStatusChange(() => evaluate());
    // 初始化时间戳：从「现在」起算，避免刚挂载就因 stale 误判
    lastWsStatusAtRef.current = Date.now();
    // 心跳：每 2s 复核一次是否假活
    const watchdog = setInterval(evaluate, 2000);
    evaluate();

    return () => {
      offConsole();
      offStatus();
      clearInterval(watchdog);
      stopPollers();
      pollingRef.current = false;
    };
  }, [refresh, pollLiveState, applySnapshot]);

  const run = useCallback(
    async <T,>(key: string, action: () => Promise<T>): Promise<T> => {
      setBusy(key);
      try {
        return await action();
      } finally {
        setBusy((current) => (current === key ? null : current));
      }
    },
    [],
  );

  // 有效照片下标：code 9 实时值优先；否则回落 status.photoIndex
  const effectivePhotoIndex =
    photoIndex >= 0 ? photoIndex : status && status.photoIndex >= 0 ? status.photoIndex : -1;

  return {
    status,
    live,
    liveAt,
    photoIndex: effectivePhotoIndex,
    photoPaused: Boolean(snap?.photo?.paused),
    photoHidden: Boolean(snap?.photo?.hidden),
    musicPushed: Boolean(snap?.music?.pushed),
    loading,
    error,
    wsStatus,
    polling,
    refresh,
    busy,
    run,
  };
}
