'use client';

/**
 * 批量设置弹窗（docs/11 §2.2 T04 / §4.3）。
 *
 * - **分组**：勾选「设置分组」后才下发；留空输入框语义为**清空分组**，不勾选 = 不改；
 * - **标签**：默认**追加**，另给「覆盖」；不勾选 = 不改；
 * - **大屏可用**：三态「不改 / 加入 / 移出」。
 *
 * 「不改的字段前端不下发」（`undefined`），后端按「省略=不动」处理，避免误抹（Q4/C19）。
 */

import { useState } from 'react';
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

type ScreenChoice = 'keep' | 'on' | 'off';

export default function MediaBatchModal({ count, pool, onClose, onApply }: MediaBatchModalProps) {
  const [groupEnabled, setGroupEnabled] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [tagsEnabled, setTagsEnabled] = useState(false);
  const [tags, setTags] = useState<string[]>([]);
  const [tagsMode, setTagsMode] = useState<TagsMode>('append');
  const [screen, setScreen] = useState<ScreenChoice>('keep');
  const [applying, setApplying] = useState(false);

  const nothingToDo = !groupEnabled && !tagsEnabled && screen === 'keep';

  const apply = async () => {
    if (applying || nothingToDo) return;
    setApplying(true);
    const payload: MediaBatchPayload = { tagsMode };
    if (groupEnabled) payload.groupName = groupName.trim();
    if (tagsEnabled) payload.tags = joinTags(tags);
    if (screen === 'on') payload.screenEnabled = true;
    else if (screen === 'off') payload.screenEnabled = false;
    await onApply(payload);
    setApplying(false);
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
            className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void apply()}
            disabled={applying || nothingToDo}
            className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            {applying ? '应用中…' : '应用'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={groupEnabled} onChange={(e) => setGroupEnabled(e.target.checked)} />
            设置分组（留空 = 清空分组）
          </label>
          {groupEnabled ? (
            <MediaGroupInput
              value={groupName}
              onChange={setGroupName}
              options={pool.groups}
              placeholder="选择或输入分组名"
            />
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={tagsEnabled} onChange={(e) => setTagsEnabled(e.target.checked)} />
            设置标签
          </label>
          {tagsEnabled ? (
            <>
              <div className="flex items-center gap-4 text-sm text-gray-600">
                <label className="flex items-center gap-1">
                  <input
                    type="radio"
                    name="tags-mode"
                    checked={tagsMode === 'append'}
                    onChange={() => setTagsMode('append')}
                  />
                  追加
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="radio"
                    name="tags-mode"
                    checked={tagsMode === 'replace'}
                    onChange={() => setTagsMode('replace')}
                  />
                  覆盖
                </label>
              </div>
              <MediaTagInput value={tags} onChange={setTags} options={pool.tags} />
            </>
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <span className="text-sm text-gray-700">大屏可用</span>
          <div className="flex items-center gap-4 text-sm text-gray-600">
            <label className="flex items-center gap-1">
              <input type="radio" name="screen" checked={screen === 'keep'} onChange={() => setScreen('keep')} />
              不改
            </label>
            <label className="flex items-center gap-1">
              <input type="radio" name="screen" checked={screen === 'on'} onChange={() => setScreen('on')} />
              加入
            </label>
            <label className="flex items-center gap-1">
              <input type="radio" name="screen" checked={screen === 'off'} onChange={() => setScreen('off')} />
              移出
            </label>
          </div>
        </div>
      </div>
    </Modal>
  );
}
