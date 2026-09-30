'use client';

/**
 * 可创建的单选分组输入（docs/11 §2.2）。
 *
 * 复用原生 `<input list>` + `<datalist>`（零新增依赖）：既可下拉选已有分组，
 * 也可直接输入新分组名（自由文本，无注册表，首次输入即创建，docs/11 §1.1 D5）。
 */

import { useId } from 'react';

interface MediaGroupInputProps {
  value: string;
  onChange: (value: string) => void;
  /** 已有分组池（下拉候选） */
  options: readonly string[];
  placeholder?: string;
  disabled?: boolean;
}

export default function MediaGroupInput({
  value,
  onChange,
  options,
  placeholder = '选择或输入分组名',
  disabled = false,
}: MediaGroupInputProps) {
  const listId = useId();
  return (
    <div>
      <input
        list={listId}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className="w-full rounded border border-gray-300 px-2.5 py-1.5 text-sm disabled:bg-gray-100"
      />
      <datalist id={listId}>
        {options.map((group) => (
          <option key={group} value={group} />
        ))}
      </datalist>
      {value ? (
        <button
          type="button"
          onClick={() => onChange('')}
          className="mt-1 text-xs text-gray-400 transition-colors hover:text-gray-600"
        >
          清空分组
        </button>
      ) : null}
    </div>
  );
}
