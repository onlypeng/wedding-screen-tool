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
import type { ScreenLiveMedia, ScreenLiveState, ScreenStatusDto } from '@/types/models';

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

export function useScreenConsole(): UseScreenConsoleResult {
  const [status, setStatus] = useState<ScreenStatusDto | null>(null);
  const [live, setLive] = useState<ScreenLiveState | null>(null);
  const [liveAt, setLiveAt] = useState(0);
  const [photoIndex, setPhotoIndex] = useState(-1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<WsStatus>('closed');
  const [polling, setPolling] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  /** 上次「WS 收到 code 20」的时间（判定假活；轮询刷新**不**更新它） */
  const lastWsStatusAtRef = useRef(0);
  const pollingRef = useRef(false);

  /** HTTP 刷新一次状态（更新 status，但不改 WS 时间戳） */
  const refresh = useCallback(async () => {
    try {
      const res = await getScreenStatus();
      if (res.code === 200 && res.data) {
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
        setLive(next);
        setLiveAt(Date.now());
      },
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
  }, [refresh, pollLiveState]);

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
    loading,
    error,
    wsStatus,
    polling,
    refresh,
    busy,
    run,
  };
}
