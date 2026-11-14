'use client';

/**
 * 标签 / 分组的三个**独立表单弹窗**：新建 / 重命名 / 删除。
 *
 * <p>为什么拆成独立窗口而不是在列表里行内改：
 * <ul>
 *   <li>行内输入把「表格」变成「半表格半表单」，同一个列表里既有只读行又有编辑行，
 *       眼睛每次都要重新找位置；</li>
 *   <li>删除的二次确认原本塞在行尾，按钮会把行撑得很长，窄屏直接换行成两排；</li>
 *   <li>独立窗口能写清「会影响多少项资源」这类后果说明 —— 行内没有位置放。</li>
 * </ul>
 *
 * <p>三个弹窗都由 {@link MediaTaxonomyModal} 按需挂载；它们只管表单与校验，
 * 真正的写库动作由父级注入的 `onSubmit` / `onConfirm` 执行（返回错误文案则停在弹窗里）。
 */

import { useState } from 'react';
import { useAsyncGuard } from '@/lib/useAsyncGuard';
import Modal from '../screen/Modal';
import type { TaxonomyKind } from './mediaTaxonomy';

const FIELD =
  'w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm transition-colors focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-100';

const BTN_CANCEL =
  'rounded-lg border border-gray-300 px-4 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-50';

const unitOf = (kind: TaxonomyKind) => (kind === 'group' ? '分组' : '标签');

interface CreateDialogProps {
  kind: TaxonomyKind;
  onClose: () => void;
  /** 返回错误文案表示失败（停在弹窗里提示），返回 null 表示成功 */
  onSubmit: (name: string) => Promise<string | null>;
}

/** 新建：只写本机词表，立刻出现在所有选择下拉里 */
export function TaxonomyCreateDialog({ kind, onClose, onSubmit }: CreateDialogProps) {
  const unit = unitOf(kind);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const guard = useAsyncGuard();

  const submit = async () => {
    const value = name.trim();
    if (!value) {
      setError(`请填写${unit}名称`);
      return;
    }
    const message = await guard.run(() => onSubmit(value));
    if (message) setError(message);
    else onClose();
  };

  return (
    <Modal
      title={`新建${unit}`}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={BTN_CANCEL}>
            取消
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={guard.pending}
            data-testid="tax-create-submit"
            className="rounded-lg bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            {guard.pending ? '创建中…' : '创建'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-gray-500">{unit}名称</span>
          <input
            data-autofocus
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void submit();
              }
            }}
            placeholder={`例如：${kind === 'group' ? '仪式区' : '精修'}`}
            data-testid="tax-create-input"
            className={FIELD}
          />
        </label>
        {error ? <p className="text-xs text-red-600">{error}</p> : null}
        <p className="text-xs leading-relaxed text-gray-400">
          新建后立刻出现在「选择{unit}」的下拉里，可以挂到任意资源上；还没被用到的会显示为「未使用」。
        </p>
      </div>
    </Modal>
  );
}

interface RenameDialogProps {
  kind: TaxonomyKind;
  from: string;
  /** 当前有多少项资源在用这个名字（用于说明影响面） */
  count: number;
  onClose: () => void;
  onSubmit: (to: string) => Promise<string | null>;
}

/** 重命名：批量替换（作用到本库全部资源，不只是当前筛选出来的） */
export function TaxonomyRenameDialog({ kind, from, count, onClose, onSubmit }: RenameDialogProps) {
  const unit = unitOf(kind);
  const [draft, setDraft] = useState(from);
  const [error, setError] = useState('');
  const guard = useAsyncGuard();

  const submit = async () => {
    const to = draft.trim();
    if (!to) {
      setError('名称不能为空');
      return;
    }
    if (to === from) {
      onClose();
      return;
    }
    const message = await guard.run(() => onSubmit(to));
    if (message) setError(message);
    else onClose();
  };

  return (
    <Modal
      title={`重命名${unit}`}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={BTN_CANCEL}>
            取消
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={guard.pending}
            data-testid="tax-rename-submit"
            className="rounded-lg bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            {guard.pending ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2 rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600">
          <span className="text-xs text-gray-400">原名</span>
          <span className="font-medium text-gray-800">{from}</span>
        </div>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-gray-500">新名称</span>
          <input
            data-autofocus
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setError('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void submit();
              }
            }}
            data-testid="tax-rename-input"
            className={FIELD}
          />
        </label>
        {error ? <p className="text-xs text-red-600">{error}</p> : null}
        <p className="text-xs leading-relaxed text-gray-400">
          {count > 0
            ? `本库有 ${count} 项资源在用「${from}」，改名会一起替换（含被筛选隐藏的）。`
            : `目前没有资源在用「${from}」，只会改候选名。`}
        </p>
      </div>
    </Modal>
  );
}

interface DeleteDialogProps {
  kind: TaxonomyKind;
  name: string;
  count: number;
  onClose: () => void;
  onConfirm: () => Promise<string | null>;
}

/** 删除：标签 = 从各资源上移除；分组 = 资源变「未分组」（资源本身不删） */
export function TaxonomyDeleteDialog({ kind, name, count, onClose, onConfirm }: DeleteDialogProps) {
  const unit = unitOf(kind);
  const [error, setError] = useState('');
  const guard = useAsyncGuard();

  const submit = async () => {
    const message = await guard.run(() => onConfirm());
    if (message) setError(message);
    else onClose();
  };

  return (
    <Modal
      title={`删除${unit}`}
      size="sm"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={BTN_CANCEL}>
            取消
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={guard.pending}
            data-testid="tax-delete-submit"
            className="rounded-lg bg-red-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-red-700 disabled:opacity-60"
          >
            {guard.pending ? '删除中…' : '删除'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm text-gray-700">
          确定删除{unit}「<span className="font-medium text-gray-900">{name}</span>」？
        </p>
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-700">
          {count > 0
            ? kind === 'group'
              ? `本库有 ${count} 项资源在这个分组里，删除后它们会变成「未分组」；文件本身不会被删除。`
              : `本库有 ${count} 项资源带这个标签，删除后标签会被移除；文件本身不会被删除。`
            : '目前没有资源在用它，删除只影响候选列表。'}
        </p>
        {error ? <p className="text-xs text-red-600">{error}</p> : null}
      </div>
    </Modal>
  );
}
