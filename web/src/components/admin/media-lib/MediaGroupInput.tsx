'use client';

/**
 * 分组选择器（单选下拉）。
 *
 * <p>为什么是 `<select>` 而不是可输入的下拉框（`<datalist>`）：原生 datalist 的候选面板
 * 在各浏览器里长得不一样，有的只在输入后才出现、有的根本不显示箭头 —— 现场没人知道
 * 「点哪儿能看到已有分组」。`<select>` 是确定的下拉列表，键盘 / 遥控器都能操作。
 *
 * <p>「＋ 新建分组…」是列表里的一项：选中后**就地展开**一个输入框，确认即
 * ① 写进本机词表（下次打开就在列表里）、② 选中它。
 */

import { useState } from 'react';
import { addTerm } from './mediaTaxonomy';

/**
 * 下拉里的「新建」哨兵值。
 *
 * <p>用双下划线包起来的固定串，而不是 `\u0000` 之类控制字符：`<option value>` 里的
 * 控制字符在部分浏览器上会被吞掉，于是「新建」项变成 `value=""`、被当成「未分组」。
 */
const NEW_OPTION = '__media_new__';

interface MediaGroupInputProps {
  value: string;
  onChange: (value: string) => void;
  /** 已有分组池（下拉候选，调用方已并入本机词表） */
  options: readonly string[];
  /** 空值时的文案（默认「未分组」） */
  placeholder?: string;
  disabled?: boolean;
  /** 空值项是否可选（默认 true；批量设置里语义是「清空分组」） */
  allowEmpty?: boolean;
}

const SELECT_CLASS =
  'w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm text-gray-700 transition-colors focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-100 disabled:bg-gray-100';

export default function MediaGroupInput({
  value,
  onChange,
  options,
  placeholder = '未分组',
  disabled = false,
  allowEmpty = true,
}: MediaGroupInputProps) {
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState('');
  /** 历史值可能不在池里（比如词表被清过），必须补一项，否则 select 会显示成第一项 */
  const known = value && !options.includes(value) ? [value, ...options] : options;

  const confirm = () => {
    const name = draft.trim();
    if (!name) return;
    addTerm('group', name);
    onChange(name);
    setCreating(false);
    setDraft('');
  };

  return (
    <div className="flex flex-col gap-1.5">
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => {
          if (e.target.value === NEW_OPTION) {
            setCreating(true);
            setDraft('');
            return;
          }
          onChange(e.target.value);
        }}
        className={SELECT_CLASS}
        data-testid="group-select"
      >
        <option value="">{placeholder}</option>
        {known.map((group) => (
          <option key={group} value={group}>
            {group}
          </option>
        ))}
        <option value={NEW_OPTION}>＋ 新建分组…</option>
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
                confirm();
              } else if (e.key === 'Escape') {
                setCreating(false);
                setDraft('');
              }
            }}
            placeholder="新分组名称"
            data-testid="group-new-input"
            className="min-w-0 flex-1 rounded-md border border-rose-300 px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-rose-100"
          />
          <button
            type="button"
            onClick={confirm}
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

      {allowEmpty && value ? (
        <button
          type="button"
          onClick={() => onChange('')}
          className="self-start text-xs text-gray-400 transition-colors hover:text-gray-600"
        >
          清空分组
        </button>
      ) : null}
    </div>
  );
}
