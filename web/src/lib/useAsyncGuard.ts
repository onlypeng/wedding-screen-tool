'use client';

/**
 * 异步动作「防重入」守卫（点击抖动 / 连点 / 双击导致同一功能被触发多次）。
 *
 * <p><b>为什么不能只靠 `useState` + `if (busy) return`</b>：
 * `setBusy(true)` 是异步的，函数体内紧接着的 `if (busy) return` 读到的仍是**本次渲染的旧闭包值**，
 * 所以「同一个事件循环里连续两次调用」必然双双通过。更常见的情形是双击两个 click 事件之间
 * 组件虽已重渲染，但只要有一处忘了传 `disabled`（例如确认弹窗），第二次照样命中——
 * 落库动作就被执行了两遍（实测：连点两下「确认删除」= 后端收到 2 次 DELETE）。
 *
 * <p>因此互斥状态放在 {@link useRef} 里（**同步生效**，不参与渲染），`useState` 只负责驱动 UI。
 *
 * <ul>
 *   <li>{@link useAsyncGuard}：全局单飞。适合「确认按钮 / 保存按钮」这类一次只能跑一个的动作。</li>
 *   <li>{@link useKeyedAsyncGuard}：按 key 单飞。适合列表行内操作——同一行的同一动作互斥，
 *       但不同行之间互不阻塞（否则快速操作两行时第二次会被静默丢弃）。</li>
 * </ul>
 */

import { useCallback, useRef, useState } from 'react';

export interface AsyncGuard {
  /** 是否有一个动作正在执行（用于 disabled / 文案切换） */
  pending: boolean;
  /**
   * 执行动作；若已有同守卫的动作在跑，则**直接忽略**并返回 `undefined`。
   * 返回值透传 `fn` 的结果，便于调用方 `await` 后取数据。
   */
  run: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
}

export function useAsyncGuard(): AsyncGuard {
  const lock = useRef(false);
  const [pending, setPending] = useState(false);

  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    if (lock.current) return undefined;
    lock.current = true;
    setPending(true);
    try {
      return await fn();
    } finally {
      lock.current = false;
      setPending(false);
    }
  }, []);

  return { pending, run };
}

export interface KeyedAsyncGuard {
  /** 该 key 上是否有动作正在执行 */
  isRunning: (key: string) => boolean;
  /** 执行动作；同 key 已在跑则忽略并返回 `undefined` */
  run: <T>(key: string, fn: () => Promise<T>) => Promise<T | undefined>;
  /** 任一 key 正在执行（用于「全局忙碌」这类粗粒度 UI） */
  pending: boolean;
}

export function useKeyedAsyncGuard(): KeyedAsyncGuard {
  const locks = useRef<Set<string>>(new Set());
  const [runningKeys, setRunningKeys] = useState<ReadonlySet<string>>(new Set());

  const run = useCallback(async <T,>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
    if (locks.current.has(key)) return undefined;
    locks.current.add(key);
    setRunningKeys(new Set(locks.current));
    try {
      return await fn();
    } finally {
      locks.current.delete(key);
      setRunningKeys(new Set(locks.current));
    }
  }, []);

  const isRunning = useCallback((key: string) => runningKeys.has(key), [runningKeys]);

  return { isRunning, run, pending: runningKeys.size > 0 };
}
