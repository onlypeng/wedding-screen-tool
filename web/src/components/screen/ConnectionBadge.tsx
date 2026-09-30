'use client';

import { useEffect, useState } from 'react';
import { onStatusChange } from '@/lib/ws';
import type { WsStatus } from '@/lib/ws';
import { useScreenOffline } from '@/lib/connectivity';

const STATUS_LABEL: Record<WsStatus, string> = {
  open: '已连接',
  connecting: '连接中',
  closed: '重连中',
};

/**
 * 右上角 WebSocket 连接状态角标（P1-5 / P3-10）。
 *
 * 通过 onStatusChange 订阅原生 WS 封装的状态：已连接(绿) / 连接中(黄) / 重连中(红)。
 * 断线（closed）持续超过 5s，或浏览器级 `navigator.onLine === false` 时，文案升级为
 * 「与后台的连接已断开」，恢复连上后自动消失（离线判定见 {@link useScreenOffline}）。
 */
export default function ConnectionBadge() {
  const [status, setStatus] = useState<WsStatus>('connecting');
  const offline = useScreenOffline();

  useEffect(() => onStatusChange(setStatus), []);

  return (
    <div className={`connection-badge${offline ? ' disconnected' : ''}`}>
      {/* 浏览器离线时 WS 可能还没报 closed，角标同样要显示红点 */}
      <span className={`dot ${offline ? 'closed' : status}`} aria-hidden="true" />
      <span>{offline ? '与后台的连接已断开' : STATUS_LABEL[status]}</span>
    </div>
  );
}
