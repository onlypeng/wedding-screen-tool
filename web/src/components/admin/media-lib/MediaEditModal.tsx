'use client';

/**
 * 单条编辑弹窗（docs/11 §2.2 T04）：展示名 / 分组 / 标签，一处改完。
 *
 * - audio/video：改「展示名」（走 `/media/rename`） + 分组/标签（`/admin/api/media/meta`）；
 * - image：改「文件名」（走 `/admin/api/image/rename`） + 分组/标签（`/admin/api/image/meta`）。
 *
 * <p>没有「大屏可用」开关：媒体库只管文件本身，进不进大屏在「大屏控制」里选。
 *
 * <p>保存动作由父级 `onSave` 执行（内部按 kind 选择正确的接口组合），本组件只负责表单。
 */

import { useState } from 'react';
import { useAsyncGuard } from '@/lib/useAsyncGuard';
import Modal from '../screen/Modal';
import MediaGroupInput from './MediaGroupInput';
import MediaTagInput from './MediaTagInput';
import { joinTags } from './mediaLibraryTypes';
import type { MediaEditPayload, MediaPools, MediaRow } from './mediaLibraryTypes';

interface MediaEditModalProps {
  row: MediaRow;
  pool: MediaPools;
  onClose: () => void;
  /** 返回 true 表示保存成功（父级负责关闭弹窗） */
  onSave: (payload: MediaEditPayload) => Promise<boolean>;
}

const INPUT_CLASS =
  'rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm transition-colors focus:border-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-100';

export default function MediaEditModal({ row, pool, onClose, onSave }: MediaEditModalProps) {
  const isImage = row.kind === 'image';
  const [name, setName] = useState(isImage ? row.filename : row.displayName);
  const [groupName, setGroupName] = useState(row.groupName);
  const [tags, setTags] = useState<string[]>(row.tags);
  // 互斥守卫（ref 同步生效）：连点「保存」不会重复提交
  const saveGuard = useAsyncGuard();
  const saving = saveGuard.pending;

  const submit = async () => {
    const trimmed = name.trim();
    const payload: MediaEditPayload = {
      groupName: groupName.trim(),
      tags: joinTags(tags),
      ...(isImage ? { filename: trimmed || row.filename } : { name: trimmed || row.displayName }),
    };
    const ok = await saveGuard.run(() => onSave(payload));
    if (ok) onClose();
  };

  return (
    <Modal
      title={isImage ? '编辑图片' : row.kind === 'video' ? '编辑视频' : '编辑音乐'}
      subtitle={`#${row.id}`}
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
            onClick={() => void submit()}
            disabled={saving}
            className="rounded-lg bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-gray-500">{isImage ? '文件名' : '展示名'}</span>
          <input
            data-autofocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={INPUT_CLASS}
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs text-gray-500">分组（下拉选择，可新建）</span>
          <MediaGroupInput value={groupName} onChange={setGroupName} options={pool.groups} />
        </label>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs text-gray-500">标签（从下拉选择，可新建）</span>
          <MediaTagInput value={tags} onChange={setTags} options={pool.tags} />
        </div>
      </div>
    </Modal>
  );
}
