'use client';

/**
 * 标签选择器（多选：已选 chips + 下拉添加）。
 *
 * <p>语义：chips 是**当前值**（点 × 移除）；下拉是**添加器** —— 选一项就加一枚 chip、
 * 下拉本身回到「＋ 从列表选择标签…」。多标签再配一个 `<select multiple>` 会变成
 * 「按住 Ctrl 点」，现场没人会用；一次选一个反而不会选错。
 *
 * <p>下拉的最后一项是「＋ 新建标签…」：展开输入框，确认即写进本机词表并立即选中。
 */

import { useState } from 'react';
import { addTerm } from './mediaTaxonomy';

/** 「新建」哨兵值，见 MediaGroupInput 里同名常量的说明 */
const NEW_OPTION = '__media_new__';

interface MediaTagInputProps {
  value: string[];
  onChange: (tags: string[]) => void;
  /** 已有标签池（已并入本机词表） */
  options: readonly string[];
  /** 空态文案 */
  placeholder?: string;
}

const SELECT_CLASS =
  'w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm text-gray-700 transition-colors focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-100';

export default function MediaTagInput({
  value,
  onChange,
  options,
  placeholder = '＋ 从列表选择标签…',
}: MediaTagInputProps) {
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState('');
  const selected = new Set(value);
  /** 下拉里只列「还没选的」（已选的没必要再出现一次） */
  const available = options.filter((tag) => !selected.has(tag));

  const add = (raw: string) => {
    const name = raw.trim();
    if (!name || selected.has(name)) return;
    onChange([...value, name]);
  };

  const confirmNew = () => {
    const name = draft.trim();
    if (!name) return;
    addTerm('tag', name);
    add(name);
    setCreating(false);
    setDraft('');
  };

  return (
    <div className="flex flex-col gap-1.5">
      {value.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {value.map((tag) => (
            <span
              key={tag}
              data-tag-chip={tag}
              className="flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-xs text-rose-700"
            >
              {tag}
              <button
                type="button"
                aria-label={`移除标签 ${tag}`}
                onClick={() => onChange(value.filter((t) => t !== tag))}
                className="text-rose-400 transition-colors hover:text-rose-600"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <select
        value=""
        onChange={(e) => {
          const picked = e.target.value;
          if (picked === NEW_OPTION) {
            setCreating(true);
            setDraft('');
            return;
          }
          if (picked) add(picked);
        }}
        className={SELECT_CLASS}
        data-testid="tag-select"
      >
        <option value="">{placeholder}</option>
        {available.map((tag) => (
          <option key={tag} value={tag}>
            {tag}
          </option>
        ))}
        <option value={NEW_OPTION}>＋ 新建标签…</option>
      </select>

      {creating ? (
        <div className="flex items-center gap-1.5">
          <input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                confirmNew();
              } else if (e.key === 'Escape') {
                setCreating(false);
                setDraft('');
              }
            }}
            placeholder="新标签名称"
            data-testid="tag-new-input"
            className="min-w-0 flex-1 rounded-md border border-rose-300 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-rose-100"
          />
          <button
            type="button"
            onClick={confirmNew}
            disabled={!draft.trim()}
            className="rounded-md bg-rose-600 px-2.5 py-1 text-xs text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            确定
          </button>
          <button
            type="button"
            onClick={() => {
              setCreating(false);
              setDraft('');
            }}
            className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-50"
          >
            取消
          </button>
        </div>
      ) : null}
    </div>
  );
}
