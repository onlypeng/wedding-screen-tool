'use client';

/**
 * 大屏「离线」判定（docs/01 P2-2：断网占位提示）。
 *
 * 离线判定统一为「与后台**未连上**」，两种情形都要覆盖：
 *   1. **WS 未连上**：连接 status **非 `open`**（`closed` **与** `connecting` 都算）且持续超过
 *      {@link SCREEN_DISCONNECT_DELAY}（几秒的瞬时抖动 / 刚打开页面的握手不报警）。
 *      语义对齐参考 `screen/ChannelHint.vue`：它每秒 poll `isConnected()`，**只要未连接就继续累加**，
 *      **不区分** `closed` 与 `connecting`——因为**重连中本来就意味着连接是断的**。
 *      ⚠️ 切勿退回「只在 `closed` 时计时」：`ws.ts` 每 `WS_RECONNECT_DELAY` 自动重连并把 status 置为
 *      `connecting`，若只在 `closed` 计时，计时会被每一轮重连打断、条件**永不成立**（曾因阈值恰好等于
 *      重连间隔导致触发①永不生效）。
 *   2. **浏览器级断网**：`navigator.onLine === false`（监听 `online` / `offline` 事件）——
 *      真断网时 WS 可能还没来得及报 `closed`，这条更早、更硬。
 *
 * 恢复（WS 重新 `open` / 浏览器回 online）时自动撤销。
 */

import { useEffect, useRef, useState } from 'react';
import { onStatusChange } from './ws';

/** 「未连上」持续多久才升级为「离线」（毫秒），与 ConnectionBadge 原行为一致 */
export const SCREEN_DISCONNECT_DELAY = 5000;

/**
 * 订阅大屏离线状态。
 *
 * <p>计时在 **非 `open`** 状态（`closed` 与 `connecting`）之间**连续累积**：只要还没连上就一直计时，
 * 达到 {@link SCREEN_DISCONNECT_DELAY} 即判离线；**仅在 `open` 时清零并撤销**。这样跨过 `ws.ts` 的
 * 自动重连（其中 status 会短暂变为 `connecting`）也不会打断计时。
 *
 * @param delayMs 「未连上」持续多久才算离线（默认 {@link SCREEN_DISCONNECT_DELAY}）
 * @returns 是否处于离线态（WS 未连上超时 **或** 浏览器离线）
 */
export function useScreenOffline(delayMs: number = SCREEN_DISCONNECT_DELAY): boolean {
  const [wsDisconnected, setWsDisconnected] = useState(false);
  const [browserOffline, setBrowserOffline] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // WS：只要「未连上」（closed 或 connecting）就持续计时，达到 delayMs 才置离线；
  // 仅在 open 时清零撤销（对齐参考 ChannelHint：重连中同样算「未连接」，不能被重连打断）
  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    const off = onStatusChange((next) => {
      if (next === 'open') {
        // 连上：清零并撤销离线（含首屏慢握手在 5s 宽限内完成的正常情况）
        clearTimer();
        setWsDisconnected(false);
        return;
      }
      // closed / connecting：都属于「未连上」，持续累积；不在每个事件重置，跨重连不断计
      if (!timerRef.current) {
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          setWsDisconnected(true);
        }, delayMs);
      }
    });
    return () => {
      off();
      clearTimer();
    };
  }, [delayMs]);

  // 浏览器级 online / offline
  useEffect(() => {
    const update = () => {
      setBrowserOffline(typeof navigator !== 'undefined' && navigator.onLine === false);
    };
    update();
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  return wsDisconnected || browserOffline;
}
