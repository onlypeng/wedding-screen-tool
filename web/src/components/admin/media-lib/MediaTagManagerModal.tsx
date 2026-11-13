'use client';

/**
 * 标签管理弹窗：把当前子 Tab 里用到的标签汇总到一处，支持**重命名**与**删除**。
 *
 * <p>为什么需要它：标签平时只散落在每行的编辑弹窗里，「把 #仪式区 统一改成 #仪式」
 * 这件事以前只能一行一行点开改 —— 筛着改一遍、再筛着改一遍，最容易漏。
 *
 * <p>作用范围刻意是**当前子 Tab 的全部行**（不是筛选后的可见行）：改名应该一次改完，
 * 与「筛了再改」的直觉相反，但结果是唯一不遗漏的那种。
 *
 * <p>标签没有全局表 —— 它本身就是存在每行里的逗号串，所以这里的「重命名」本质是
 * 一次**批量替换**，逐条走 meta 接口（由父级注入的 `onRename` 执行）。
 */

import { useMemo, useState } from 'react';
import Modal from '../screen/Modal';
import type { MediaRow } from './mediaLibraryTypes';

export interface TagEditResult {
  ok: number;
  failed: number[];
}

interface MediaTagManagerModalProps {
  /** 当前子 Tab 的全部行（不是筛选后的可见行） */
  rows: MediaRow[];
  /** 用于文案：「音乐」/「图片」/「视频」 */
  kindLabel: string;
  onClose: () => void;
  onRename: (from: string, to: string) => Promise<TagEditResult>;
  onDelete: (name: string) => Promise<TagEditResult>;
}

const BTN_GHOST =
  'rounded-md border border-gray-300 px-2 py-0.5 text-xs text-gray-600 transition-colors hover:bg-gray-50 disabled:opacity-60';

export default function MediaTagManagerModal({
  rows,
  kindLabel,
  onClose,
  onRename,
  onDelete,
}: MediaTagManagerModalProps) {
  /** 标签 → 使用条数 */
  const stats = useMemo(() => {
    const map = new Map<string, number>();
    rows.forEach((row) => {
      row.tags.forEach((tag) => {
        const key = tag.trim();
        if (!key) return;
        map.set(key, (map.get(key) ?? 0) + 1);
      });
    });
    return Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [rows]);

  /** 写操作进行中：本弹窗自治（批量改标签是循环请求，父级的「忙」看不到中间态） */
  const [working, setWorking] = useState(false);
  const [query, setQuery] = useState('');
  /** 正在重命名的标签（行内编辑） */
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  /** 正在确认删除的标签（行内二次确认，避免再叠一层弹窗） */
  const [confirming, setConfirming] = useState<string | null>(null);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return stats;
    return stats.filter((s) => s.name.toLowerCase().includes(q));
  }, [stats, query]);

  const startEdit = (name: string) => {
    setConfirming(null);
    setEditing(name);
    setDraft(name);
  };

  const cancelEdit = () => {
    setEditing(null);
    setDraft('');
  };

  /** 统一的「忙」包装：连点不会发两轮批量请求 */
  const runWorking = async (fn: () => Promise<unknown>) => {
    if (working) return;
    setWorking(true);
    try {
      await fn();
    } finally {
      setWorking(false);
    }
  };

  const submitRename = async (from: string) => {
    const to = draft.trim();
    if (!to || to === from) {
      cancelEdit();
      return;
    }
    await runWorking(() => onRename(from, to));
    cancelEdit();
  };

  return (
    <Modal
      title="标签管理"
      subtitle={`${kindLabel} · 共 ${stats.length} 个标签`}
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
        <p className="text-xs leading-relaxed text-gray-500">
          改名 / 删除会作用到<b>当前{kindLabel}库的全部资源</b>（含被筛选隐藏的）。
          标签本身只是每行上的一个逗号串，这里做的是一次批量替换。
        </p>

        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索标签…"
          data-testid="tag-manager-search"
          className="rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm transition-colors focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-100"
        />

        {stats.length === 0 ? (
          <p className="rounded-md border border-dashed border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-500">
            还没有任何标签。在资源的「编辑」里可以给单条打标签，或勾选多条后用「新建标签」批量打。
          </p>
        ) : shown.length === 0 ? (
          <p className="rounded-md border border-dashed border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-500">
            没有匹配「{query.trim()}」的标签
          </p>
        ) : (
          <ul className="flex max-h-[50vh] flex-col divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200">
            {shown.map((tag) => {
              const isEditing = editing === tag.name;
              const isConfirming = confirming === tag.name;
              return (
                <li key={tag.name} className="flex flex-wrap items-center gap-2 px-3 py-2" data-tag-row={tag.name}>
                  {isEditing ? (
                    <>
                      <input
                        autoFocus
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void submitRename(tag.name);
                          if (e.key === 'Escape') cancelEdit();
                        }}
                        data-testid="tag-rename-input"
                        className="min-w-[8rem] flex-1 rounded-md border border-rose-300 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-rose-100"
                      />
                      <button
                        type="button"
                        disabled={working}
                        onClick={() => void submitRename(tag.name)}
                        className="rounded-md bg-rose-600 px-2.5 py-0.5 text-xs text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
                      >
                        {working ? '保存中…' : '保存'}
                      </button>
                      <button type="button" onClick={cancelEdit} className={BTN_GHOST}>
                        取消
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="rounded-full bg-rose-50 px-2 py-0.5 text-xs text-rose-700">{tag.name}</span>
                      <span className="text-xs text-gray-400">{tag.count} 项</span>
                      <span className="ml-auto flex items-center gap-1.5">
                        {isConfirming ? (
                          <>
                            <span className="text-xs text-red-600">删除这个标签？</span>
                            <button
                              type="button"
                              disabled={working}
                              onClick={async () => {
                                await runWorking(() => onDelete(tag.name));
                                setConfirming(null);
                              }}
                              className="rounded-md bg-red-600 px-2.5 py-0.5 text-xs text-white transition-colors hover:bg-red-700 disabled:opacity-60"
                            >
                              {working ? '删除中…' : '确认删除'}
                            </button>
                            <button type="button" onClick={() => setConfirming(null)} className={BTN_GHOST}>
                              取消
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              disabled={working}
                              onClick={() => startEdit(tag.name)}
                              className={BTN_GHOST}
                            >
                              重命名
                            </button>
                            <button
                              type="button"
                              disabled={working}
                              onClick={() => {
                                setEditing(null);
                                setConfirming(tag.name);
                              }}
                              className={
                                BTN_GHOST + ' !border-red-200 !text-red-600 hover:!bg-red-50 disabled:opacity-60'
                              }
                            >
                              删除
                            </button>
                          </>
                        )}
                      </span>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Modal>
  );
}
