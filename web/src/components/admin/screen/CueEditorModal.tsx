'use client';

/**
 * 环节编辑弹窗（docs/08 §7.3，SC2-FE-2）。
 *
 * 增删改环节 + 四通道绑定（音乐 / 媒体 / 公告 / 背景），保存走 `cue/save`
 * （整体替换 list，派生字段 musicUrl/musicName 由服务端剔除后入库）。
 *
 * 绑定口径：
 *   - 音乐：`musicId`（从曲库选）+ `musicAction`（空 / pause / stop）；
 *   - 媒体：`mediaType` none/image/video；image → `imageUrls[]` 多选；video → `videoUrl/videoName`；
 *   - 公告：`announce` + `keepBullet`（是否保持弹幕开放）；
 *   - 背景：`background`（none/stars/hearts/petals/bokeh/snow，空=不干预）。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import MediaPickerModal from './MediaPickerModal';
import type { MediaPickerResult } from './MediaPickerModal';
import { getMediaList, imageRawSrc } from '@/lib/adminApi';
import type { MediaMetaDto, PublicCueItem } from '@/types/models';

const BACKGROUND_OPTIONS = [
  { value: '', label: '不干预' },
  { value: 'stars', label: '彩色星星' },
  { value: 'hearts', label: '粉色爱心' },
  { value: 'petals', label: '樱花花瓣' },
  { value: 'bokeh', label: '暖色光斑' },
  { value: 'snow', label: '白色飘雪' },
  { value: 'none', label: '纯色背景' },
];

/** 新建环节的默认形状（与后端 Item 字段对齐） */
function emptyItem(id: string): PublicCueItem {
  return {
    id,
    name: '',
    musicId: null,
    musicAction: '',
    musicUrl: '',
    musicName: '',
    announce: '',
    keepBullet: true,
    mediaType: 'none',
    imageUrls: [],
    videoUrl: '',
    videoName: '',
    display: 'loop',
    loopSeconds: 6,
    imageAction: '',
    imageDisplay: '',
    imageLoopSeconds: 0,
    videoAction: '',
    videoDisplay: '',
    background: '',
  };
}

interface CueEditorModalProps {
  list: PublicCueItem[];
  busy: boolean;
  onClose: () => void;
  onSave: (list: PublicCueItem[]) => void;
}

export default function CueEditorModal({ list, busy, onClose, onSave }: CueEditorModalProps) {
  const [items, setItems] = useState<PublicCueItem[]>(() => list.map((it) => ({ ...it })));
  const [activeId, setActiveId] = useState<string>(() => list[0]?.id ?? '');
  const [audios, setAudios] = useState<MediaMetaDto[]>([]);
  const [videos, setVideos] = useState<MediaMetaDto[]>([]);
  const [imagePickerOpen, setImagePickerOpen] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const [a, v] = await Promise.all([getMediaList('audio'), getMediaList('video')]);
        if (a.code === 200) setAudios(a.data ?? []);
        if (v.code === 200) setVideos(v.data ?? []);
      } catch {
        // 媒体库拉取失败：音乐/视频下拉为空，仍可编辑其它通道
      }
    })();
  }, []);

  const active = useMemo(() => items.find((it) => it.id === activeId) ?? null, [items, activeId]);

  const patchActive = useCallback(
    (patch: Partial<PublicCueItem>) => {
      setItems((prev) => prev.map((it) => (it.id === activeId ? { ...it, ...patch } : it)));
    },
    [activeId],
  );

  const addItem = useCallback(() => {
    const id = `cue-${Date.now()}`;
    setItems((prev) => [...prev, emptyItem(id)]);
    setActiveId(id);
  }, []);

  const removeItem = useCallback(
    (id: string) => {
      setItems((prev) => {
        const next = prev.filter((it) => it.id !== id);
        setActiveId((cur) => (cur === id ? next[0]?.id ?? '' : cur));
        return next;
      });
    },
    [],
  );

  const onPickedImages = useCallback(
    (result: MediaPickerResult) => {
      setImagePickerOpen(false);
      if (result.kind !== 'image' || result.ids.length === 0) return;
      const urls = result.ids.map((id) => imageRawSrc('', id));
      patchActive({ imageUrls: urls, mediaType: 'image' });
    },
    [patchActive],
  );

  /** 校验：id 唯一、非空、名称非空 */
  const invalid = useMemo(() => {
    const ids = items.map((it) => it.id.trim());
    if (items.some((it) => !it.id.trim() || !it.name.trim())) return '每个环节都需要 id 与名称';
    if (new Set(ids).size !== ids.length) return '环节 id 不能重复';
    return null;
  }, [items]);

  return (
    <Modal
      title="编辑环节"
      subtitle="保存即下发（大屏下次切入生效）"
      size="lg"
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto text-xs text-rose-600">{invalid ?? ''}</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-50"
          >
            取消
          </button>
          <button
            type="button"
            disabled={busy || Boolean(invalid)}
            onClick={() => onSave(items.map((it) => ({ ...it, id: it.id.trim(), name: it.name.trim() })))}
            className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            {busy ? '保存中…' : '保存并下发'}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[11rem_1fr]">
        {/* 环节清单 */}
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between">
            <span className="text-xs text-gray-400">环节（{items.length}）</span>
            <button
              type="button"
              onClick={addItem}
              className="rounded border border-gray-300 px-1.5 py-0.5 text-[11px] text-gray-600 transition-colors hover:bg-gray-100"
            >
              ＋ 新增
            </button>
          </div>
          <ul className="max-h-[52vh] overflow-y-auto rounded-md border border-gray-100">
            {items.length === 0 ? (
              <li className="px-2 py-3 text-center text-[11px] text-gray-400">还没有环节</li>
            ) : (
              items.map((it) => (
                <li key={it.id} className="flex items-center">
                  <button
                    type="button"
                    onClick={() => setActiveId(it.id)}
                    className={
                      'flex-1 truncate px-2 py-1.5 text-left text-xs transition-colors ' +
                      (it.id === activeId ? 'bg-rose-50 text-rose-700' : 'hover:bg-gray-50')
                    }
                  >
                    {it.name || '(未命名)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeItem(it.id)}
                    title="删除环节"
                    className="shrink-0 px-1.5 py-1 text-[11px] text-gray-400 hover:text-rose-600"
                  >
                    ✕
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>

        {/* 选中环节编辑 */}
        {active ? (
          <div className="flex flex-col gap-2">
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-gray-500">环节 id</span>
                <input
                  value={active.id}
                  onChange={(e) => patchActive({ id: e.target.value })}
                  placeholder="如 bride"
                  className="rounded border border-gray-300 px-2 py-1 text-sm"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-gray-500">环节名</span>
                <input
                  value={active.name}
                  onChange={(e) => patchActive({ name: e.target.value })}
                  placeholder="如 新娘入场"
                  className="rounded border border-gray-300 px-2 py-1 text-sm"
                />
              </label>
            </div>

            {/* 音乐通道 */}
            <div className="rounded-md border border-gray-100 p-2">
              <div className="mb-1 text-[11px] font-medium text-gray-500">音乐通道</div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={active.musicId ?? ''}
                  onChange={(e) => patchActive({ musicId: e.target.value ? Number(e.target.value) : null })}
                  className="rounded border border-gray-300 px-2 py-1 text-sm"
                >
                  <option value="">不切歌</option>
                  {audios.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name || m.filename}
                    </option>
                  ))}
                </select>
                <select
                  value={active.musicAction}
                  onChange={(e) => patchActive({ musicAction: e.target.value })}
                  className="rounded border border-gray-300 px-2 py-1 text-sm"
                >
                  <option value="">不干预</option>
                  <option value="pause">切入暂停</option>
                  <option value="stop">切入停止</option>
                </select>
              </div>
            </div>

            {/* 公告通道 */}
            <div className="rounded-md border border-gray-100 p-2">
              <div className="mb-1 text-[11px] font-medium text-gray-500">公告通道</div>
              <input
                value={active.announce}
                onChange={(e) => patchActive({ announce: e.target.value })}
                placeholder="环节公告（留空 = 不动当前公告）"
                className="w-full rounded border border-gray-300 px-2 py-1 text-sm"
              />
              <label className="mt-1.5 flex items-center gap-2 text-xs text-gray-600">
                <input
                  type="checkbox"
                  checked={active.keepBullet}
                  onChange={(e) => patchActive({ keepBullet: e.target.checked })}
                />
                保持弹幕开放（不勾 = 切入时静默观众弹幕）
              </label>
            </div>

            {/* 媒体通道 */}
            <div className="rounded-md border border-gray-100 p-2">
              <div className="mb-1 text-[11px] font-medium text-gray-500">媒体通道</div>
              <select
                value={active.mediaType}
                onChange={(e) => patchActive({ mediaType: e.target.value })}
                className="w-full rounded border border-gray-300 px-2 py-1 text-sm"
              >
                <option value="none">不展示媒体</option>
                <option value="image">图片组</option>
                <option value="video">视频</option>
              </select>

              {active.mediaType === 'image' ? (
                <div className="mt-1.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setImagePickerOpen(true)}
                    className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
                  >
                    选择图片组
                  </button>
                  <span className="text-[11px] text-gray-400">已选 {active.imageUrls.length} 张</span>
                </div>
              ) : null}

              {active.mediaType === 'video' ? (
                <select
                  value={active.videoUrl}
                  onChange={(e) => {
                    const v = videos.find((x) => x.url === e.target.value);
                    patchActive({ videoUrl: e.target.value, videoName: v ? v.name || v.filename : '' });
                  }}
                  className="mt-1.5 w-full rounded border border-gray-300 px-2 py-1 text-sm"
                >
                  <option value="">选择视频</option>
                  {videos.map((v) => (
                    <option key={v.id} value={v.url}>
                      {v.name || v.filename}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>

            {/* 背景通道 */}
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-gray-500">背景通道</span>
              <select
                value={active.background}
                onChange={(e) => patchActive({ background: e.target.value })}
                className="rounded border border-gray-300 px-2 py-1 text-sm"
              >
                {BACKGROUND_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : (
          <div className="flex items-center justify-center rounded-md border border-dashed border-gray-200 p-6 text-sm text-gray-400">
            左侧「＋ 新增」或选择一个环节开始编辑
          </div>
        )}
      </div>

      {imagePickerOpen ? (
        <MediaPickerModal
          kind="image"
          onClose={() => setImagePickerOpen(false)}
          onConfirm={(r) => void onPickedImages(r)}
        />
      ) : null}
    </Modal>
  );
}
