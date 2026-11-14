'use client';

/**
 * 标签 · 分组管理窗口（**只负责看和搜**，所有写操作走独立表单弹窗）。
 *
 * <p>版式：页签（标签 / 分组）+ 一行工具条（搜索 + 新建）+ 一张三列表格
 * （名称 / 使用条数 / 操作）。新建、重命名、删除各自弹一个独立窗口
 * （见 `MediaTaxonomyDialogs.tsx`）——
 * 行内编辑会把表格变成「半表格半表单」，同一个列表里既有只读行又有输入行，
 * 眼睛每次都要重新找位置；删除的二次确认挤在行尾还会把行撑变形。
 *
 * <p>作用范围刻意是**当前子 Tab 的全部行**（不是筛选后的可见行）：改名应该一次改完。
 * 标签/分组都没有全局表（就是每行上的一个字段），所以「重命名」本质是一次批量替换，
 * 逐条走 meta 接口（由父级注入的 `onRename*` 执行）。
 *
 * <p>「新建」落在**本机词表**（`mediaTaxonomy.ts`）：它还没挂到任何文件上，使用条数是 0，
 * 但已经能在「选择标签 / 选择分组」的下拉里选到 —— 否则「先建好再挑」这条路走不通。
 * 改名 / 删除成功后同步词表；文件改失败时**不动词表**，免得两边各说各话。
 */

import { useMemo, useState } from 'react';
import Modal from '../screen/Modal';
import { TaxonomyCreateDialog, TaxonomyDeleteDialog, TaxonomyRenameDialog } from './MediaTaxonomyDialogs';
import { addTerm, removeTerm, renameTerm, useMediaVocab } from './mediaTaxonomy';
import type { TaxonomyKind } from './mediaTaxonomy';
import type { MediaRow } from './mediaLibraryTypes';

export interface TaxonomyEditResult {
  ok: number;
  failed: number[];
}

interface MediaTaxonomyModalProps {
  /** 当前子 Tab 的全部行（不是筛选后的可见行） */
  rows: MediaRow[];
  /** 用于文案：「音乐」/「图片」/「视频」 */
  kindLabel: string;
  onClose: () => void;
  onRenameTag: (from: string, to: string) => Promise<TaxonomyEditResult>;
  onDeleteTag: (name: string) => Promise<TaxonomyEditResult>;
  onRenameGroup: (from: string, to: string) => Promise<TaxonomyEditResult>;
  onDeleteGroup: (name: string) => Promise<TaxonomyEditResult>;
}

/** 当前打开的表单弹窗（同一时刻只开一个） */
type DialogState =
  | { mode: 'create' }
  | { mode: 'rename'; name: string; count: number }
  | { mode: 'delete'; name: string; count: number }
  | null;

interface ItemRow {
  name: string;
  count: number;
  /** 只在词表里、还没有任何资源使用 */
  unused: boolean;
}

const unitOf = (kind: TaxonomyKind) => (kind === 'group' ? '分组' : '标签');

export default function MediaTaxonomyModal({
  rows,
  kindLabel,
  onClose,
  onRenameTag,
  onDeleteTag,
  onRenameGroup,
  onDeleteGroup,
}: MediaTaxonomyModalProps) {
  const [tab, setTab] = useState<TaxonomyKind>('tag');
  const [query, setQuery] = useState('');
  const [dialog, setDialog] = useState<DialogState>(null);
  const vocab = useMediaVocab();
  const unit = unitOf(tab);

  /** 使用条数：标签 = 出现次数；分组 = 该分组下的行数；词表里没被用到的补 0 */
  const stats = useMemo(() => {
    const map = new Map<string, number>();
    rows.forEach((row) => {
      if (tab === 'group') {
        const name = row.groupName.trim();
        if (name) map.set(name, (map.get(name) ?? 0) + 1);
        return;
      }
      row.tags.forEach((tag) => {
        const name = tag.trim();
        if (name) map.set(name, (map.get(name) ?? 0) + 1);
      });
    });
    (tab === 'group' ? vocab.groups : vocab.tags).forEach((name) => {
      if (!map.has(name)) map.set(name, 0);
    });
    return Array.from(map.entries())
      .map<ItemRow>(([name, count]) => ({ name, count, unused: count === 0 }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN'));
  }, [rows, tab, vocab]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return stats;
    return stats.filter((s) => s.name.toLowerCase().includes(q));
  }, [stats, query]);

  /* ---------- 三个写操作：返回错误文案则由弹窗自己显示并停留 ---------- */

  const create = async (name: string) => (addTerm(tab, name) ? null : `「${name}」已存在`);

  const rename = async (from: string, to: string) => {
    const res = tab === 'group' ? await onRenameGroup(from, to) : await onRenameTag(from, to);
    if (res.failed.length > 0) return `有 ${res.failed.length} 项没改成功，稍后重试（候选名未同步）`;
    renameTerm(tab, from, to);
    return null;
  };

  const remove = async (name: string) => {
    const res = tab === 'group' ? await onDeleteGroup(name) : await onDeleteTag(name);
    if (res.failed.length > 0) return `有 ${res.failed.length} 项没删成功，稍后重试（候选名未同步）`;
    removeTerm(tab, name);
    return null;
  };

  const switchTab = (next: TaxonomyKind) => {
    setTab(next);
    setDialog(null);
    setQuery('');
  };

  return (
    <>
      <Modal
        title="标签 · 分组管理"
        subtitle={`${kindLabel}库 · ${stats.length} 个${unit}`}
        size="lg"
        onClose={onClose}
        footer={
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-300 px-4 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-50"
          >
            关闭
          </button>
        }
      >
        <div className="flex flex-col gap-3">
          {/* 页签：下划线式，比灰底胶囊更像「两个页面」而不是「一个开关」 */}
          <div className="flex gap-6 border-b border-gray-200" role="tablist" aria-label="管理对象">
            {(['tag', 'group'] as const).map((key) => {
              const active = tab === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-tax-tab={key}
                  onClick={() => switchTab(key)}
                  className={
                    '-mb-px border-b-2 px-1 pb-2 text-sm transition-colors ' +
                    (active
                      ? 'border-rose-600 font-medium text-rose-700'
                      : 'border-transparent text-gray-500 hover:text-gray-700')
                  }
                >
                  {key === 'tag' ? '标签' : '分组'}
                </button>
              );
            })}
          </div>

          {/* 工具条：搜索 + 新建（写操作都在独立窗口里） */}
          <div className="flex items-center gap-2">
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`搜索${unit}名称…`}
              data-testid="tag-manager-search"
              className="min-w-0 flex-1 rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm transition-colors focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-100"
            />
            <button
              type="button"
              onClick={() => setDialog({ mode: 'create' })}
              data-testid="tax-create-open"
              className="shrink-0 rounded-lg bg-rose-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-rose-700"
            >
              ＋ 新建{unit}
            </button>
          </div>

          {stats.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-200 bg-gray-50 p-8 text-center text-sm text-gray-500">
              还没有任何{unit}。点右上角「＋ 新建{unit}」先建一个，或到资源的「编辑」里给单条设置。
            </p>
          ) : (
            <div className="max-h-[46vh] overflow-y-auto rounded-lg border border-gray-200">
              <table className="w-full border-collapse text-sm">
                <thead className="sticky top-0 z-10 bg-gray-50 text-xs text-gray-500">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">名称</th>
                    <th className="w-24 px-3 py-2 text-left font-medium">使用</th>
                    <th className="w-32 px-3 py-2 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {shown.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-3 py-8 text-center text-sm text-gray-400">
                        没有匹配「{query.trim()}」的{unit}
                      </td>
                    </tr>
                  ) : (
                    shown.map((item) => (
                      <tr
                        key={item.name}
                        data-tax-row={item.name}
                        data-tag-row={item.name}
                        className="transition-colors hover:bg-gray-50"
                      >
                        <td className="px-3 py-2">
                          <span
                            className={
                              'rounded-md px-2 py-0.5 text-xs ' +
                              (item.unused ? 'bg-gray-100 text-gray-500' : 'bg-rose-50 text-rose-700')
                            }
                          >
                            {item.name}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-xs tabular-nums text-gray-500">
                          {item.count} 项{item.unused ? <span className="ml-1.5 text-gray-400">未使用</span> : null}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => setDialog({ mode: 'rename', name: item.name, count: item.count })}
                            className="rounded px-1.5 py-0.5 text-xs text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                          >
                            重命名
                          </button>
                          <button
                            type="button"
                            onClick={() => setDialog({ mode: 'delete', name: item.name, count: item.count })}
                            className="ml-1 rounded px-1.5 py-0.5 text-xs text-red-600 transition-colors hover:bg-red-50"
                          >
                            删除
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-xs leading-relaxed text-gray-400">
            改名 / 删除作用到本库<b>全部资源</b>（含被筛选隐藏的）；{unit}只是每行上的一个字段，
            这里做的是一次批量替换。
          </p>
        </div>
      </Modal>

      {dialog?.mode === 'create' ? (
        <TaxonomyCreateDialog kind={tab} onClose={() => setDialog(null)} onSubmit={create} />
      ) : null}
      {dialog?.mode === 'rename' ? (
        <TaxonomyRenameDialog
          kind={tab}
          from={dialog.name}
          count={dialog.count}
          onClose={() => setDialog(null)}
          onSubmit={(to) => rename(dialog.name, to)}
        />
      ) : null}
      {dialog?.mode === 'delete' ? (
        <TaxonomyDeleteDialog
          kind={tab}
          name={dialog.name}
          count={dialog.count}
          onClose={() => setDialog(null)}
          onConfirm={() => remove(dialog.name)}
        />
      ) : null}
    </>
  );
}
