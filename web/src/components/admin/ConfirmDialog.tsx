'use client';

/** 通用二次确认弹层：遮罩 + Esc/点击遮罩取消；确认回调由调用方自行关闭 */
import { useEffect } from 'react';

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  /** 确认按钮危险态（红色），用于删除/禁用等破坏性操作 */
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export default function ConfirmDialog({
  title,
  message,
  confirmText = '确认',
  cancelText = '取消',
  danger = false,
  onCancel,
  onConfirm,
}: ConfirmDialogProps) {
  // Esc 取消（破坏性操作默认走取消，避免误触）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4"
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        className="w-full max-w-sm rounded-lg bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="text-base font-semibold text-gray-900">{title}</h3>
        <p className="mt-2 break-all text-sm leading-relaxed text-gray-600">{message}</p>
        <div className="mt-5 flex justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-50"
          >
            {cancelText}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={
              'rounded-md px-4 py-1.5 text-sm text-white transition-colors ' +
              (danger ? 'bg-red-600 hover:bg-red-700' : 'bg-rose-600 hover:bg-rose-700')
            }
          >
            {confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
