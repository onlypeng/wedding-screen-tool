'use client';

/**
 * 批量设置弹窗（docs/11 §2.2 T04 / §4.3）。
 *
 * - **分组**：勾选「设置分组」后才下发；留空输入框语义为**清空分组**，不勾选 = 不改；
 * - **标签**：默认**追加**，另给「覆盖」；不勾选 = 不改。
 *
 * <p>「不改的字段前端不下发」（`undefined`），后端按「省略=不动」处理，避免误抹（Q4/C19）。
 *
 * <p>这里**没有「大屏可用」**：媒体库只管文件，哪些进大屏在「大屏控制」里选。
 */

import { useState } from 'react';
import { useAsyncGuard } from '@/lib/useAsyncGuard';
import Modal from '../screen/Modal';
import MediaGroupInput from './MediaGroupInput';
import MediaTagInput from './MediaTagInput';
import { joinTags } from './mediaLibraryTypes';
import type { MediaBatchPayload, MediaPools, TagsMode } from './mediaLibraryTypes';

interface MediaBatchModalProps {
  count: number;
  pool: MediaPools;
  onClose: () => void;
  onApply: (payload: MediaBatchPayload) => Promise<void>;
}

export default function MediaBatchModal({ count, pool, onClose, onApply }: MediaBatchModalProps) {
  const [groupEnabled, setGroupEnabled] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [tagsEnabled, setTagsEnabled] = useState(false);
  const [tags, setTags] = useState<string[]>([]);
  const [tagsMode, setTagsMode] = useState<TagsMode>('append');
  // 互斥守卫（ref 同步生效）：连点「应用」不会重复下发同一批修改
  const applyGuard = useAsyncGuard();
  const applying = applyGuard.pending;

  const nothingToDo = !groupEnabled && !tagsEnabled;

  const apply = async () => {
    if (nothingToDo) return;
    const payload: MediaBatchPayload = { tagsMode };
    if (groupEnabled) payload.groupName = groupName.trim();
    if (tagsEnabled) payload.tags = joinTags(tags);
    await applyGuard.run(() => onApply(payload));
    onClose();
  };

  return (
    <Modal
      title="批量设置"
      subtitle={`已选 ${count} 项`}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-300 px-4 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void apply()}
            disabled={applying || nothingToDo}
            className="rounded-lg bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            {applying ? '应用中…' : '应用'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2 rounded-xl border border-gray-200 p-3">
          <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
            <input
              type="checkbox"
              checked={groupEnabled}
              onChange={(e) => setGroupEnabled(e.target.checked)}
              className="h-4 w-4 accent-rose-600"
            />
            设置分组（留空 = 清空分组）
          </label>
          {groupEnabled ? (
            <MediaGroupInput
              value={groupName}
              onChange={setGroupName}
              options={pool.groups}
              placeholder="清空分组（变成未分组）"
            />
          ) : null}
        </div>

        <div className="flex flex-col gap-2 rounded-xl border border-gray-200 p-3">
          <label className="flex items-center gap-2 text-sm font-medium text-gray-700">
            <input
              type="checkbox"
              checked={tagsEnabled}
              onChange={(e) => setTagsEnabled(e.target.checked)}
              className="h-4 w-4 accent-rose-600"
            />
            设置标签
          </label>
          {tagsEnabled ? (
            <>
              <div className="flex items-center gap-4 text-sm text-gray-600">
                <label className="flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="tags-mode"
                    checked={tagsMode === 'append'}
                    onChange={() => setTagsMode('append')}
                    className="accent-rose-600"
                  />
                  追加到原有标签
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="tags-mode"
                    checked={tagsMode === 'replace'}
                    onChange={() => setTagsMode('replace')}
                    className="accent-rose-600"
                  />
                  覆盖原有标签
                </label>
              </div>
              <MediaTagInput value={tags} onChange={setTags} options={pool.tags} />
            </>
          ) : null}
        </div>

        {nothingToDo ? (
          <p className="text-xs text-gray-400">勾选上面任意一项才会下发修改，未勾选的字段保持不动。</p>
        ) : null}
      </div>
    </Modal>
  );
}
