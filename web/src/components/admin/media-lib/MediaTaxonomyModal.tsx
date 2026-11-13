'use client';

/**
 * 标签 · 分组管理弹窗（增 / 删 / 改 / 查）。
 *
 * <p>为什么需要它：标签和分组平时只散落在每行的编辑弹窗里 —— 「把 #仪式区 统一改成 #仪式」
 * 以前只能一行行点开改，筛着改一遍、再筛着改一遍，最容易漏。
 *
 * <p>作用范围刻意是**当前子 Tab 的全部行**（不是筛选后的可见行）：改名应该一次改完。
 * 标签/分组都没有全局表（就是每行上的一个字段），所以「重命名」本质是一次批量替换，
 * 逐条走 meta 接口（由父级注入的 `onRename*` 执行）。
 *
 * <p>「新建」落在**本机词表**（`mediaTaxonomy.ts`）：它还没挂到任何文件上，使用条数是 0，
 * 但已经能在「选择标签 / 选择分组」的下拉里选到 —— 否则「先建好再挑」这条路根本走不通。
 *
 * <p>改名 / 删除成功后同步词表，两边不会各说各话；文件改失败时**不动词表**，
 * 免得出现「词表里叫新名、文件上还是旧名」。
 */

import { useMemo, useState } from 'react';
import Modal from '../screen/Modal';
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

const BTN_GHOST =
  'rounded-md border border-gray-300 px-2 py-0.5 text-xs text-gray-600 transition-colors hover:bg-gray-50 disabled:opacity-60';

const FIELD =
  'rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm transition-colors focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-100';

interface Row {
  name: string;
  count: number;
  /** 只在词表里、还没有任何文件使用 */
  unused: boolean;
}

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
  const vocab = useMediaVocab();

  /** 使用条数：标签 = 该标签出现次数；分组 = 该分组下的行数 */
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
    // 词表里还没被使用的名字也要出现（否则「刚新建的那条去哪了」无处可查）
    (tab === 'group' ? vocab.groups : vocab.tags).forEach((name) => {
      if (!map.has(name)) map.set(name, 0);
    });
    return Array.from(map.entries())
      .map<Row>(([name, count]) => ({ name, count, unused: count === 0 }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-Hans-CN'));
  }, [rows, tab, vocab]);

  /** 写操作进行中：本弹窗自治（批量改是循环请求，父级的「忙」看不到中间态） */
  const [working, setWorking] = useState(false);
  const [query, setQuery] = useState('');
  /** 新建 / 重命名的行内输入 */
  const [creating, setCreating] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [hint, setHint] = useState('');

  const unit = tab === 'group' ? '分组' : '标签';

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return stats;
    return stats.filter((s) => s.name.toLowerCase().includes(q));
  }, [stats, query]);

  const runWorking = async (fn: () => Promise<unknown>) => {
    if (working) return;
    setWorking(true);
    setHint('');
    try {
      await fn();
    } finally {
      setWorking(false);
    }
  };

  const rename = (from: string, to: string) =>
    runWorking(async () => {
      const res = tab === 'group' ? await onRenameGroup(from, to) : await onRenameTag(from, to);
      if (res.failed.length === 0) renameTerm(tab, from, to);
      else setHint(`「${from}」有 ${res.failed.length} 项没改成功，词表未同步，稍后重试`);
    });

  const remove = (name: string) =>
    runWorking(async () => {
      const res = tab === 'group' ? await onDeleteGroup(name) : await onDeleteTag(name);
      if (res.failed.length === 0) removeTerm(tab, name);
      else setHint(`「${name}」有 ${res.failed.length} 项没删成功，词表未同步，稍后重试`);
    });

  const create = () =>
    runWorking(async () => {
      const name = creating.trim();
      if (!name) return;
      if (addTerm(tab, name)) {
        setCreating('');
        setQuery('');
      } else {
        setHint(`「${name}」已存在`);
      }
    });

  const switchTab = (next: TaxonomyKind) => {
    setTab(next);
    setCreating('');
    setEditing(null);
    setConfirming(null);
    setHint('');
  };

  return (
    <Modal
      title={`标签 · 分组管理`}
      subtitle={`${kindLabel} · ${tab === 'group' ? `${stats.length} 个分组` : `${stats.length} 个标签`}`}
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
        {/* 页签：标签 / 分组 —— 两套结构完全一样，只是字段不同，所以共用一份列表 UI */}
        <div className="flex gap-1 rounded-lg bg-gray-100 p-1" role="tablist" aria-label="管理对象">
          {(['tag', 'group'] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              data-tax-tab={key}
              onClick={() => switchTab(key)}
              className={
                'flex-1 rounded-md px-3 py-1.5 text-sm transition-colors ' +
                (tab === key ? 'bg-white font-medium text-rose-700 shadow-sm' : 'text-gray-600 hover:text-gray-800')
              }
            >
              {key === 'tag' ? '标签' : '分组'}
            </button>
          ))}
        </div>

        <p className="text-xs leading-relaxed text-gray-500">
          改名 / 删除会作用到<b>当前{kindLabel}库的全部资源</b>（含被筛选隐藏的）。
          {unit}本身只是每行上的一个字段，这里做的是一次批量替换。
        </p>

        {/* 新建：只写词表，立刻出现在选择下拉里 */}
        <div className="flex items-center gap-2">
          <input
            value={creating}
            onChange={(e) => setCreating(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void create();
              }
            }}
            placeholder={`新建${unit}名称…`}
            data-testid="tax-create-input"
            className={`min-w-0 flex-1 ${FIELD}`}
          />
          <button
            type="button"
            onClick={() => void create()}
            disabled={working || !creating.trim()}
            data-testid="tax-create-submit"
            className="rounded-lg bg-rose-600 px-3 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            新建{unit}
          </button>
        </div>

        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={`搜索${unit}…`}
          data-testid="tag-manager-search"
          className={FIELD}
        />

        {hint ? <p className="text-xs text-amber-600">{hint}</p> : null}

        {stats.length === 0 ? (
          <p className="rounded-md border border-dashed border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-500">
            还没有任何{unit}。可以在上面直接新建，或到资源的「编辑」里给单条设置。
          </p>
        ) : shown.length === 0 ? (
          <p className="rounded-md border border-dashed border-gray-200 bg-gray-50 p-6 text-center text-sm text-gray-500">
            没有匹配「{query.trim()}」的{unit}
          </p>
        ) : (
          <ul className="flex max-h-[46vh] flex-col divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200">
            {shown.map((item) => {
              const isEditing = editing === item.name;
              const isConfirming = confirming === item.name;
              return (
                <li
                  key={item.name}
                  className="flex flex-wrap items-center gap-2 px-3 py-2"
                  data-tag-row={item.name}
                  data-tax-row={item.name}
                >
                  {isEditing ? (
                    <>
                      <input
                        autoFocus
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            const to = draft.trim();
                            if (to && to !== item.name) void rename(item.name, to);
                            setEditing(null);
                          }
                          if (e.key === 'Escape') setEditing(null);
                        }}
                        data-testid="tag-rename-input"
                        className="min-w-[8rem] flex-1 rounded-md border border-rose-300 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-rose-100"
                      />
                      <button
                        type="button"
                        disabled={working}
                        onClick={() => {
                          const to = draft.trim();
                          if (to && to !== item.name) void rename(item.name, to);
                          setEditing(null);
                        }}
                        className="rounded-md bg-rose-600 px-2.5 py-0.5 text-xs text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
                      >
                        {working ? '保存中…' : '保存'}
                      </button>
                      <button type="button" onClick={() => setEditing(null)} className={BTN_GHOST}>
                        取消
                      </button>
                    </>
                  ) : (
                    <>
                      <span
                        className={
                          'rounded-full px-2 py-0.5 text-xs ' +
                          (item.unused ? 'bg-gray-100 text-gray-500' : 'bg-rose-50 text-rose-700')
                        }
                      >
                        {item.name}
                      </span>
                      <span className="text-xs text-gray-400">
                        {item.count} 项{item.unused ? ' · 未使用' : ''}
                      </span>
                      <span className="ml-auto flex items-center gap-1.5">
                        {isConfirming ? (
                          <>
                            <span className="text-xs text-red-600">
                              {tab === 'group' ? '删除分组？（资源会变成未分组）' : '删除这个标签？'}
                            </span>
                            <button
                              type="button"
                              disabled={working}
                              onClick={() => {
                                void remove(item.name);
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
                              onClick={() => {
                                setConfirming(null);
                                setEditing(item.name);
                                setDraft(item.name);
                              }}
                              className={BTN_GHOST}
                            >
                              重命名
                            </button>
                            <button
                              type="button"
                              disabled={working}
                              onClick={() => {
                                setEditing(null);
                                setConfirming(item.name);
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
