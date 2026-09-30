'use client';

/** 管理端 Toast hook：`showToast(msg, type)`，约 2.5s 自动消失 */
import { useCallback, useRef, useState } from 'react';

/** 单条 Toast 数据（id 递增保证 key 稳定） */
export interface ToastItem {
  id: number;
  message: string;
  type: 'success' | 'error';
}

const TOAST_DURATION = 2500;

export type ShowToast = (message: string, type?: ToastItem['type']) => void;

export interface ToastApi {
  toasts: ToastItem[];
  showToast: ShowToast;
}

export function useToast(): ToastApi {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextIdRef = useRef(1);

  const showToast = useCallback<ShowToast>((message, type = 'success') => {
    const id = nextIdRef.current;
    nextIdRef.current += 1;
    setToasts((prev) => [...prev, { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, TOAST_DURATION);
  }, []);

  return { toasts, showToast };
}
