'use client';

/**
 * 可创建的多标签输入（docs/11 §2.2）。
 *
 * chips 展示已选标签（可点 × 移除）；输入框回车 / 逗号（半角或全角）即添加；
 * `<datalist>` 提供已有标签池候选；退格在空输入时删除最后一个标签。
 * 标签为自由文本，首次输入即创建（docs/11 §1.1 D5）。
 */

import { useId, useState } from 'react';

interface MediaTagInputProps {
  value: string[];
  onChange: (tags: string[]) => void;
  /** 已有标签池（下拉候选） */
  options: readonly string[];
  placeholder?: string;
}

export default function MediaTagInput({
  value,
  onChange,
  options,
  placeholder = '输入标签后回车或逗号添加',
}: MediaTagInputProps) {
  const listId = useId();
  const [draft, setDraft] = useState('');

  const add = (raw: string) => {
    const parts = raw
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) {
      setDraft('');
      return;
    }
    const seen = new Set(value);
    const next = [...value];
    for (const part of parts) {
      if (!seen.has(part)) {
        seen.add(part);
        next.push(part);
      }
    }
    onChange(next);
    setDraft('');
  };

  const remove = (tag: string) => onChange(value.filter((t) => t !== tag));

  return (
    <div className="rounded border border-gray-300 p-2">
      {value.length > 0 ? (
        <div className="mb-2 flex flex-wrap gap-1">
          {value.map((tag) => (
            <span
              key={tag}
              className="flex items-center gap-1 rounded bg-rose-50 px-2 py-0.5 text-xs text-rose-700"
            >
              {tag}
              <button
                type="button"
                aria-label={`移除标签 ${tag}`}
                onClick={() => remove(tag)}
                className="text-rose-400 transition-colors hover:text-rose-600"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}
      <input
        list={listId}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => {
          const v = e.target.value;
          if (/[,，]/.test(v)) add(v);
          else setDraft(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add(draft);
          } else if (e.key === 'Backspace' && draft === '' && value.length > 0) {
            remove(value[value.length - 1]);
          }
        }}
        className="w-full border-0 p-0 text-sm focus:outline-none"
      />
      <datalist id={listId}>
        {options.map((tag) => (
          <option key={tag} value={tag} />
        ))}
      </datalist>
    </div>
  );
}
