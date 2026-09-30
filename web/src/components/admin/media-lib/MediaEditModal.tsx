'use client';

/**
 * 单条编辑弹窗（docs/11 §2.2 T04）：名 / 分组 / 标签 / 大屏可用，一处改完。
 *
 * - audio/video：改「展示名」（走 `/media/rename`） + 分组/标签/大屏可用（`/admin/api/media/meta`）；
 * - image：改「文件名」（走 `/admin/api/image/rename`） + 分组/标签/大屏可用（`/admin/api/image/meta`）。
 *
 * 保存动作由父级 `onSave` 执行（内部按 kind 选择正确的接口组合），本组件只负责表单。
 */

import { useState } from 'react';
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

export default function MediaEditModal({ row, pool, onClose, onSave }: MediaEditModalProps) {
  const isImage = row.kind === 'image';
  const [name, setName] = useState(isImage ? row.filename : row.displayName);
  const [groupName, setGroupName] = useState(row.groupName);
  const [tags, setTags] = useState<string[]>(row.tags);
  const [screenEnabled, setScreenEnabled] = useState(row.screenEnabled);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (saving) return;
    setSaving(true);
    const trimmed = name.trim();
    const payload: MediaEditPayload = {
      groupName: groupName.trim(),
      tags: joinTags(tags),
      screenEnabled,
      ...(isImage ? { filename: trimmed || row.filename } : { name: trimmed || row.displayName }),
    };
    const ok = await onSave(payload);
    setSaving(false);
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
            className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={saving}
            className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">{isImage ? '文件名' : '展示名'}</span>
          <input
            data-autofocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">分组（单选，可输入新建）</span>
          <MediaGroupInput value={groupName} onChange={setGroupName} options={pool.groups} />
        </label>

        <div className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">标签（多选，可输入新建）</span>
          <MediaTagInput value={tags} onChange={setTags} options={pool.tags} />
        </div>

        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input
            type="checkbox"
            checked={screenEnabled}
            onChange={(e) => setScreenEnabled(e.target.checked)}
          />
          {isImage ? '加入大屏照片墙轮播' : '加入大屏专用库'}
        </label>
      </div>
    </Modal>
  );
}
