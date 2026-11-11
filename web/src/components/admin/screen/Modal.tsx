'use client';

/**
 * 通用弹窗基座（docs/08 §7.3）：遮罩点击关闭 / Esc 关闭 / 简易焦点陷阱。
 *
 * 与既有 `ConfirmDialog`（纯二次确认）互补：本基座承载表单类弹窗
 * （密码 / 样式 / 媒体库挑选等），提供标题栏 + 内容区 + 底部操作区。
 */

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';

/**
 * 当前打开的弹窗栈（从下到上）。
 *
 * <p>存在的唯一理由：**嵌套弹窗时 Esc 只能关最上面那层**。环节编辑里点「选择音乐」会在
 * 它上面再开一个媒体库挑选弹窗，两层都监听 window 的 keydown —— 没有这个栈，
 * 按一下 Esc 会把**两个**一起关掉，操作者刚挑完的资源当场丢失。
 */
const modalStack: symbol[] = [];

interface ModalProps {
  title: string;
  /** 标题右侧的补充说明（可选） */
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  /** 底部操作区（按钮组） */
  footer?: ReactNode;
  /** 宽度档：sm=24rem / md=32rem / lg=48rem / xl=64rem（宽表格式内容，如环节编辑） */
  size?: 'sm' | 'md' | 'lg' | 'xl';
}

const SIZE_CLASS: Record<NonNullable<ModalProps['size']>, string> = {
  sm: 'max-w-sm',
  md: 'max-w-lg',
  lg: 'max-w-3xl',
  xl: 'max-w-5xl',
};

/** 可获得焦点的元素选择器（焦点陷阱用） */
const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export default function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  size = 'md',
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const token = Symbol('modal');
    modalStack.push(token);
    const onKeyDown = (event: KeyboardEvent) => {
      // 只让**最上层**弹窗响应（嵌套场景，见 modalStack 的说明）
      if (modalStack[modalStack.length - 1] !== token) return;
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      // 简易焦点陷阱：Tab 在弹窗内循环
      if (event.key === 'Tab' && dialogRef.current) {
        const nodes = dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE);
        if (!nodes.length) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (event.shiftKey && active === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    // 打开即把焦点落进弹窗（若内容里有自动聚焦元素，它优先）
    const timer = window.setTimeout(() => {
      const auto = dialogRef.current?.querySelector<HTMLElement>('[data-autofocus]');
      if (auto) auto.focus();
    }, 0);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.clearTimeout(timer);
      const i = modalStack.indexOf(token);
      if (i >= 0) modalStack.splice(i, 1);
    };
  }, [onClose]);

  /*
   * ★ 必须 portal 到 body（与 ConsolePopup / PublicSettingsDialog 同一规矩）。
   *
   * <p>弹窗是从「环节编排 · 互动」那张合并卡里打开的，而卡片祖先上有
   * `.console-split > [data-split-half] h3 { display: none }` 这种**后代**选择器 ——
   * 弹窗只要还在卡片里，标题就会一起被 `display:none` 吃掉（实测「编辑环节」四个字整块消失，
   * 只剩一行副标题）。portal 出来以后，卡片里的排版规则再也管不到弹窗。
   */
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div
        ref={dialogRef}
        className={`w-full ${SIZE_CLASS[size]} max-h-[86vh] overflow-y-auto rounded-lg bg-white shadow-xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-gray-100 px-5 py-3">
          <div className="flex items-baseline gap-2">
            <h3 className="text-base font-semibold text-gray-900">{title}</h3>
            {subtitle ? <span className="text-xs text-gray-400">{subtitle}</span> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600"
          >
            ✕
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer ? (
          <div className="flex justify-end gap-3 border-t border-gray-100 px-5 py-3">{footer}</div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
