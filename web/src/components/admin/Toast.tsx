'use client';

/** Toast 渲染层：顶部居中，success/error 两态，pointer-events-none 不挡操作 */
import type { ToastItem } from './useToast';

export default function Toast({ toasts }: { toasts: ToastItem[] }) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="pointer-events-none fixed left-1/2 top-4 z-50 flex -translate-x-1/2 flex-col items-center gap-2"
      role="status"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={
            'rounded-md px-4 py-2 text-sm text-white shadow-lg ' +
            (toast.type === 'error' ? 'bg-red-500' : 'bg-emerald-600')
          }
        >
          {toast.message}
        </div>
      ))}
    </div>
  );
}
