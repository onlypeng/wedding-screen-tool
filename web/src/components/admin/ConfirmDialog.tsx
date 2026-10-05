'use client';

/**
 * 通用二次确认弹层：遮罩 + Esc/点击遮罩取消；确认回调由调用方自行关闭。
 *
 * <p><b>防连点（本次修复）</b>：确认按钮自带互斥守卫——按下后立即进入「处理中」并禁用
 * 取消/确认两个按钮，同时屏蔽 Esc 与遮罩点击，直到 {@link ConfirmDialogProps.onConfirm}
 * 返回的 Promise 落地。此前该按钮没有任何守卫，实测「连点两下确认删除」会让后端收到
 * **两次 DELETE**，且第二次往往报「记录不存在」，用户看到的是「删了但报错」。
 *
 * <p>配合 {@link useAsyncGuard}：互斥状态放在 ref 里同步生效，不依赖 state 的异步更新，
 * 因此即便两次 click 落在同一事件循环内也拦得住。
 */
import { useEffect } from 'react';
import { useAsyncGuard } from '@/lib/useAsyncGuard';

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmText?: string;
  cancelText?: string;
  /** 确认按钮危险态（红色），用于删除/禁用等破坏性操作 */
  danger?: boolean;
  /**
   * 确认回调。
   *
   * <p><b>请把异步动作的 Promise 返回出去</b>（写成 `() => doXxx()`，而不是 `() => void doXxx()`）：
   * 本组件靠 await 它判断「处理中」何时结束。若抹掉 Promise，守卫会在下一个微任务就放开，
   * 连点仍会触发两次。
   */
  onConfirm: () => void | Promise<unknown>;
  onCancel: () => void;
}

export default function ConfirmDialog({
  title,
  message,
  confirmText = '确认',
  cancelText = '取消',
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { pending, run } = useAsyncGuard();

  // Esc 取消（破坏性操作默认走取消，避免误触）；处理中不再响应，防止「操作还没完就把弹窗关了」的错觉
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !pending) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel, pending]);

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4"
      onClick={() => {
        if (!pending) onCancel();
      }}
      role="dialog"
      aria-modal="true"
      aria-busy={pending}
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
            disabled={pending}
            className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {cancelText}
          </button>
          <button
            type="button"
            onClick={() => {
              void run(async () => {
                await onConfirm();
              });
            }}
            disabled={pending}
            /* min-w 固定宽度：文案在「删除 / 处理中…」之间切换时按钮不跳宽，避免点击抖动 */
            className={
              'min-w-[6rem] rounded-md px-4 py-1.5 text-center text-sm text-white transition-colors disabled:cursor-not-allowed disabled:opacity-60 ' +
              (danger ? 'bg-red-600 hover:bg-red-700' : 'bg-rose-600 hover:bg-rose-700')
            }
          >
            {pending ? '处理中…' : confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
