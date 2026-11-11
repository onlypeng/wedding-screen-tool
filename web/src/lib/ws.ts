/**
 * 原生 WebSocket 封装：连接工厂 + 5s 自动重连 + 订阅模型 + 连接状态/开连回调 + 上行发送。
 *
 * 一期把「单例」重构为「客户端工厂」（docs/08 §7.2）：
 *   - `createWsClient(url)`：按地址建一个独立客户端（大屏 `WEDDING_SHOW` / 管理台 `?role=admin`
 *     各自独立，互不干扰）；
 *   - 既有具名导出（`subscribe/onStatusChange/onOpen/getStatus/dispose`）保持**向后兼容**，
 *     绑定到大屏客户端（`WS_URL`），大屏侧组件零改动；
 *   - 新增 `sendRaw(data)`：大屏上行 code 17（媒体状态上报）用。
 */

import { WS_ADMIN_URL, WS_PREVIEW_URL, WS_RECONNECT_DELAY, WS_URL } from './config';
import { WS_CODE } from '@/types/api';
import type { WsMessage } from '@/types/api';

export type WsStatus = 'connecting' | 'open' | 'closed';

type MessageHandler = (message: WsMessage) => void;
type StatusHandler = (status: WsStatus) => void;
type OpenHandler = () => void;

/**
 * 心跳间隔。
 *
 * <p>为什么需要：掉线的屏不会发 WebSocket 关闭帧，后端只能靠「多久没听到它说话」判断死活
 * （见 `SessionManagerUtils` 的活跃窗口）。而「说话」必须是**客户端主动上行**——
 * 后端自己的广播不算数：否则「一直在给它发消息」就等于「它一直活着」，幽灵永远清不掉。
 * 大屏的业务上报（code 17）并不总是有内容（没音乐、没视频、没缓存进度就不发），
 * 所以心跳要独立、无条件地发。
 *
 * <p>取值 20 秒：远小于后端 120 秒的活跃窗口，即便后台标签被浏览器节流到分钟级也够用。
 */
const HEARTBEAT_MS = 20_000;

/** 一个独立 WS 客户端（连接 + 订阅 + 上行） */
export interface WsClient {
  /** 订阅消息（已 JSON.parse），返回取消函数 */
  subscribe(handler: MessageHandler): () => void;
  /** 订阅连接状态变化（注册时立即回调一次当前状态），返回取消函数 */
  onStatusChange(handler: StatusHandler): () => void;
  /** 订阅「已连上」事件（首开 + 每次重连），返回取消函数 */
  onOpen(handler: OpenHandler): () => void;
  /** 上行发送（对象自动 JSON 序列化）；未连接返回 false */
  sendRaw(data: WsMessage | Record<string, unknown>): boolean;
  /** 当前连接状态 */
  getStatus(): WsStatus;
  /** 主动关闭并停止重连 */
  close(): void;
}

/** 建一个独立客户端（惰性连接：首次 `subscribe/onStatusChange/onOpen` 时连） */
export function createWsClient(url: string): WsClient {
  let socket: WebSocket | null = null;
  let status: WsStatus = 'closed';
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const messageHandlers = new Set<MessageHandler>();
  const statusHandlers = new Set<StatusHandler>();
  const openHandlers = new Set<OpenHandler>();

  /** 心跳定时器：只在连上期间跑，断开/销毁时立刻停 */
  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  function stopHeartbeat(): void {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  /**
   * 连上后开始无条件上报心跳（20 秒一次，与业务上报无关）。
   *
   * <p>后端据此续期「这块屏还活着」；不发的话，一块静默的屏（比如没配背景音乐）
   * 会被后端的活跃窗口误判成离线。
   */
  function startHeartbeat(): void {
    stopHeartbeat();
    heartbeatTimer = setInterval(() => {
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      try {
        socket.send(JSON.stringify({ code: WS_CODE.PING, msg: 'ping', data: null }));
      } catch {
        // 发不出去就交给 onclose 走重连
      }
    }, HEARTBEAT_MS);
  }

  function setStatus(next: WsStatus): void {
    status = next;
    statusHandlers.forEach((handler) => handler(next));
  }

  function scheduleReconnect(): void {
    if (disposed || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, WS_RECONNECT_DELAY);
  }

  function connect(): void {
    if (typeof window === 'undefined' || disposed) return;
    if (
      socket &&
      (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    setStatus('connecting');
    socket = new WebSocket(url);

    socket.onopen = () => {
      setStatus('open');
      startHeartbeat();
      // 每次连上（首次打开 / 断线重连）都通知订阅者——
      // 大屏据此重新拉取 /config/screen-state，把广播覆盖不到的运行态补齐（P3-04）
      openHandlers.forEach((handler) => handler());
    };

    socket.onmessage = (event: MessageEvent) => {
      try {
        const message = JSON.parse(event.data as string) as WsMessage;
        messageHandlers.forEach((handler) => handler(message));
      } catch {
        // 非法消息忽略
      }
    };

    socket.onerror = () => {
      // 触发 onclose 以走重连；此处仅兜底关闭
      try {
        socket?.close();
      } catch {
        // ignore
      }
    };

    socket.onclose = () => {
      stopHeartbeat();
      setStatus('closed');
      scheduleReconnect();
    };
  }

  return {
    subscribe(handler: MessageHandler): () => void {
      messageHandlers.add(handler);
      connect();
      return () => {
        messageHandlers.delete(handler);
      };
    },
    onStatusChange(handler: StatusHandler): () => void {
      statusHandlers.add(handler);
      handler(status);
      connect();
      return () => {
        statusHandlers.delete(handler);
      };
    },
    onOpen(handler: OpenHandler): () => void {
      openHandlers.add(handler);
      connect();
      if (status === 'open') handler();
      return () => {
        openHandlers.delete(handler);
      };
    },
    sendRaw(data: WsMessage | Record<string, unknown>): boolean {
      if (!socket || socket.readyState !== WebSocket.OPEN) return false;
      try {
        socket.send(JSON.stringify(data));
        return true;
      } catch {
        return false;
      }
    },
    getStatus(): WsStatus {
      return status;
    },
    close(): void {
      disposed = true;
      stopHeartbeat();
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      try {
        socket?.close();
      } catch {
        // ignore
      }
      socket = null;
      setStatus('closed');
    },
  };
}

/**
 * 把 WS 消息的 `data` 还原成对象（**解信封的第二层**）。
 *
 * <p>WS 只解析信封那一层（`{code,msg,data}`）；`data` 是 JSON 字符串还是对象取决于发送方，
 * 本工程的广播**一律用字符串**，所以每条订阅都要再解一层。忘记解的后果是**静默的类型错误** ——
 * `as T` 硬转不报错，字段却全是 `undefined`，症状离现场很远（历史上表现为「开关点了没反应」）。
 * 因此这里统一收敛成一个入口，订阅处只写 `asData<T>(message.data)`。
 *
 * <p>解析失败返回 `null`（调用方据此沿用上一份状态，绝不让它把大屏打白）。
 */
export function asData<T>(raw: unknown): T | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') return raw as T;
  try {
    const parsed = JSON.parse(raw) as T;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

// ----------------------------------------------------------------------
//  大屏客户端（向后兼容的具名导出）
// ----------------------------------------------------------------------

/**
 * 当前页面是否为「预览窗」：`/screen?preview=1`（管理台「大屏实时预览」iframe 的地址）。
 *
 * 预览窗与现场大屏跑同一份大屏页代码，仅通道角色不同——客户端据此把下面的大屏客户端
 * 连到 `role=preview`，从而被后端计为「预览」而非「现场大屏」（docs/07 G3-5）。
 */
export function isPreviewWindow(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('preview') === '1';
  } catch {
    return false;
  }
}

/** 大屏页当前应使用的大屏通道地址：预览窗 → `role=preview`；否则 → 现场大屏 */
function screenChannelUrl(): string {
  return isPreviewWindow() ? WS_PREVIEW_URL : WS_URL;
}

// 惰性连接：模块加载时只决定地址，首次 subscribe/onStatusChange/onOpen 才真正建连。
// 预览窗与现场大屏共用本模块，靠上面的地址切换区分角色，大屏侧组件零改动。
const screenClient = createWsClient(screenChannelUrl());

/** 订阅大屏 WS 消息，返回取消函数。首次调用会惰性建立连接。 */
export function subscribe(handler: MessageHandler): () => void {
  return screenClient.subscribe(handler);
}

/** 监听大屏连接状态变化，注册时立即回调一次当前状态。返回取消函数。 */
export function onStatusChange(handler: StatusHandler): () => void {
  return screenClient.onStatusChange(handler);
}

/** 订阅「大屏已连上」事件（首开 + 每次重连），返回取消函数。 */
export function onOpen(handler: OpenHandler): () => void {
  return screenClient.onOpen(handler);
}

/** 大屏上行发送（对象自动 JSON 序列化） */
export function sendRaw(data: WsMessage | Record<string, unknown>): boolean {
  return screenClient.sendRaw(data);
}

/** 获取大屏当前连接状态 */
export function getStatus(): WsStatus {
  return screenClient.getStatus();
}

/** 主动关闭大屏连接并停止重连（页面卸载时可选调用） */
export function dispose(): void {
  screenClient.close();
}

// ----------------------------------------------------------------------
//  管理台观察客户端（?role=admin）
// ----------------------------------------------------------------------

let adminClient: WsClient | null = null;

/**
 * 取管理台观察客户端（懒建单例）。管理台据此收 code 20 / 17，
 * 与现场大屏的 `WEDDING_SHOW` 会话完全隔离（不计入在线台数）。
 */
export function getAdminClient(): WsClient {
  if (!adminClient) adminClient = createWsClient(WS_ADMIN_URL);
  return adminClient;
}
