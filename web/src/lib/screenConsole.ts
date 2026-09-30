/**
 * 大屏控制台专用支撑层（docs/08 §7.2，SC1-FE-1/4）。
 *
 * 提供三样东西：
 *   1. {@link patchScreenCfg}：把 `screen` 段补丁打到 `POST /admin/api/setting/public`，
 *      默认 **300ms 防抖**（音量拖动等高频操作合并成一次），`immediate=true` 立即下发；
 *   2. {@link subscribeConsole}：订阅管理台观察会话（`?role=admin`）的 code 20 / code 17；
 *   3. {@link createStatusPoller}：5s 轮询降级调度（WS 断或 code 20 超时 >8s 时启用）。
 *
 * 端点契约：`{code,msg,data}`，成功码 200（业务负码不抛异常，由调用方判 `code`）。
 */

import { saveSiteSetting } from './adminApi';
import { getAdminClient } from './ws';
import { WS_CODE } from '@/types/api';
import type { ResEntity } from '@/types/api';
import type {
  AdminSiteSettingDto,
  ScreenLiveState,
  ScreenProgressPayload,
  ScreenStatusDto,
} from '@/types/models';

/** `screen` 段补丁（键取自 PublicScreen，值类型在调用点已收窄） */
export type ScreenCfgPatch = Record<string, unknown>;

/** 音量/拖动类高频操作的防抖窗口（docs/08 §1.2 Q4 定案） */
export const SCREEN_CFG_DEBOUNCE_MS = 300;

/** status 轮询降级间隔（docs/08 §10 R6 定案：5s） */
export const SCREEN_STATUS_POLL_MS = 5000;

/** live-state 轻量轮询间隔（docs/08 §8.3 SC3-BE-2：1s；WS 不可达时的进度兜底） */
export const SCREEN_LIVE_POLL_MS = 1000;

/** code 20 静默多久视为「WS 假活」并切换轮询（docs/08 §10 R6） */
export const SCREEN_STATUS_STALE_MS = 8000;

/** `transitionMs` 大屏端夹取区间（docs/08 §4.1） */
export const TRANSITION_MS_MIN = 200;
export const TRANSITION_MS_MAX = 5000;

/** 轮播间隔夹取区间（docs/08 §4.1，节奏自定义 2–60s） */
export const INTERVAL_SEC_MIN = 2;
export const INTERVAL_SEC_MAX = 60;

/** 把过渡毫秒夹到 [200,5000]（非法值回落 1000） */
export function clampTransitionMs(value: number): number {
  if (!Number.isFinite(value)) return 1000;
  return Math.min(Math.max(Math.round(value), TRANSITION_MS_MIN), TRANSITION_MS_MAX);
}

/** 把轮播秒数夹到 [2,60]（非法值回落 5） */
export function clampIntervalSec(value: number): number {
  if (!Number.isFinite(value)) return 5;
  return Math.min(Math.max(Math.round(value), INTERVAL_SEC_MIN), INTERVAL_SEC_MAX);
}

// ----------------------------------------------------------------------
//  配置补丁（防抖下发）
// ----------------------------------------------------------------------

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPatch: ScreenCfgPatch = {};
let waiters: Array<{
  resolve: (value: ResEntity<AdminSiteSettingDto> | undefined) => void;
  reject: (reason: unknown) => void;
}> = [];

async function flushScreenCfg(): Promise<void> {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  const patch = pendingPatch;
  const current = waiters;
  pendingPatch = {};
  waiters = [];
  if (!Object.keys(patch).length) {
    current.forEach((w) => w.resolve(undefined));
    return;
  }
  try {
    const res = await saveSiteSetting({ screen: patch });
    current.forEach((w) => w.resolve(res));
  } catch (err) {
    current.forEach((w) => w.reject(err));
  }
}

/**
 * 下发 `screen` 段补丁。
 *
 * @param patch     只带改动字段（如 `{ musicVolume: 40 }`），多次调用在防抖窗口内合并
 * @param immediate true = 立即下发（如「应用背景」「样式生效」）；false = 300ms 防抖（如音量拖动）
 * @returns 合并后的保存响应（调用方可据此判 `code` 并回填）
 */
export function patchScreenCfg(
  patch: ScreenCfgPatch,
  immediate = false,
): Promise<ResEntity<AdminSiteSettingDto> | undefined> {
  pendingPatch = { ...pendingPatch, ...patch };
  const promise = new Promise<ResEntity<AdminSiteSettingDto> | undefined>((resolve, reject) => {
    waiters.push({ resolve, reject });
  });
  if (immediate) {
    void flushScreenCfg();
  } else {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => void flushScreenCfg(), SCREEN_CFG_DEBOUNCE_MS);
  }
  return promise;
}

/** 立刻冲刷挂起的补丁（组件卸载时兜底，避免丢最后一次改动） */
export function flushPendingScreenCfg(): Promise<void> {
  return flushScreenCfg();
}

// ----------------------------------------------------------------------
//  管理台观察会话订阅（code 20 / 17）
// ----------------------------------------------------------------------

export interface ConsoleSubscriptionHandlers {
  /** code 20：管理台状态推送（ScreenStatusDto） */
  onStatus: (status: ScreenStatusDto) => void;
  /** code 17：大屏媒体状态转发（music/video/cache） */
  onLive: (live: ScreenLiveState) => void;
  /** code 9：照片墙进度转发（大屏翻页上报；管理台当前张高亮）—— 三期 */
  onProgress?: (progress: ScreenProgressPayload) => void;
  /** 已连上观察会话（首开 + 重连）——调用方可借此立即刷新一次 */
  onOpen?: () => void;
}

/**
 * 订阅管理台观察会话。返回取消函数。
 *
 * 注意：这里连的是 `?role=admin` 的**独立会话**（`ADMIN_WATCH`），不计入大屏在线台数。
 */
export function subscribeConsole(handlers: ConsoleSubscriptionHandlers): () => void {
  const client = getAdminClient();
  const offMessage = client.subscribe((message) => {
    if (message.code === WS_CODE.CONSOLE_STATUS && message.data) {
      handlers.onStatus(message.data as ScreenStatusDto);
    } else if (message.code === WS_CODE.MEDIA_STATE && message.data) {
      const data =
        typeof message.data === 'string'
          ? safeParse<ScreenLiveState>(message.data)
          : (message.data as ScreenLiveState);
      if (data) handlers.onLive(data);
    } else if (message.code === WS_CODE.PROGRESS && message.data && handlers.onProgress) {
      const data =
        typeof message.data === 'string'
          ? safeParse<ScreenProgressPayload>(message.data)
          : (message.data as ScreenProgressPayload);
      if (data && typeof data.index === 'number') handlers.onProgress(data);
    }
  });
  const offOpen = handlers.onOpen ? client.onOpen(handlers.onOpen) : () => undefined;
  return () => {
    offMessage();
    offOpen();
  };
}

function safeParse<T>(raw: string): T | null {
  try {
    const parsed = JSON.parse(raw) as T;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------------
//  5s 轮询降级调度
// ----------------------------------------------------------------------

export interface StatusPoller {
  /** 启动轮询（幂等） */
  start(): void;
  /** 停止轮询（幂等） */
  stop(): void;
  /** 是否正在轮询 */
  isPolling(): boolean;
}

/** 建一个 5s 轮询器；`tick` 为每轮触发的刷新动作 */
export function createStatusPoller(tick: () => void, intervalMs = SCREEN_STATUS_POLL_MS): StatusPoller {
  let timer: ReturnType<typeof setInterval> | null = null;
  return {
    start(): void {
      if (timer) return;
      timer = setInterval(tick, intervalMs);
    },
    stop(): void {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
    isPolling(): boolean {
      return timer !== null;
    },
  };
}
