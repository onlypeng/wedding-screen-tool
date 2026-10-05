'use client';

/**
 * 环节编辑弹窗（docs/08 §7.3，SC2-FE-2）。
 *
 * <p>增删改环节 + **五个设置项**（音乐 / 视频 / 图片 / 背景 / 公告），保存走 `cue/save`
 * （整体替换 list，派生字段由服务端剔除后入库）。
 *
 * <p>两个刻意的设计：
 * <ol>
 *   <li><b>不展示「结束时」列</b>：每条环节的起点统一是「开启仪式时」的样子——服务端在切入前
 *       先把现场拉回仪式基线，再落本环节的「开始」项，所以环节不需要配结束收尾
 *       （要收尾就配仪式那一层）。</li>
 *   <li><b>选择态用本地 uid，而不是环节 id</b>：id 是可编辑字段，之前把它同时当选择标识用，
 *       一改 id 就与当前选中项对不上 → 右侧编辑区当场消失（「id 一编辑就退出」）。
 *       uid 不落库（保存前剔除）。</li>
 * </ol>
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import CueChannelRows from './CueChannelRows';
import { emptyChannels, normalizeChannels } from '@/lib/cueChannels';
import { getMediaList } from '@/lib/adminApi';
import type { MediaMetaDto, PublicCueChannels, PublicCueItem } from '@/types/models';

/**
 * 编辑期草稿：环节本体 + 一个**只在本弹窗内有效**的稳定标识。
 *
 * <p>为什么不直接用 `item.id` 当 key / 选择标识：id 是用户可改的字段，改完之后
 * 「当前选中」立刻失配（右侧编辑区消失）。标识与数据必须是两件事。
 */
interface CueDraft extends PublicCueItem {
  uid: string;
}

/** 新建环节的默认形状（与后端 Item 字段对齐；不含 uid，由调用处补） */
function emptyItem(): PublicCueItem {
  return { id: '', name: '', keepBullet: true, channels: emptyChannels() };
}

/** 补齐后端可能缺字段的环节（老配置里没有 channels） */
function toDraft(raw: PublicCueItem, uid: string): CueDraft {
  return {
    uid,
    id: String(raw.id ?? ''),
    name: String(raw.name ?? ''),
    keepBullet: raw.keepBullet !== false,
    channels: normalizeChannels(raw.channels),
  };
}

interface CueEditorModalProps {
  list: PublicCueItem[];
  busy: boolean;
  onClose: () => void;
  onSave: (list: PublicCueItem[]) => void;
}

export default function CueEditorModal({ list, busy, onClose, onSave }: CueEditorModalProps) {
  // uid 用序号生成：与渲染无关（只是内部键），但保持确定性，避免 SSR/水合期的无谓差异
  const [items, setItems] = useState<CueDraft[]>(() => list.map((it, i) => toDraft(it, `c${i}`)));
  const uidSeq = useRef(list.length);
  const [activeUid, setActiveUid] = useState<string>(() => (list.length ? 'c0' : ''));
  const [audios, setAudios] = useState<MediaMetaDto[]>([]);
  const [videos, setVideos] = useState<MediaMetaDto[]>([]);

  useEffect(() => {
    void (async () => {
      try {
        const [a, v] = await Promise.all([getMediaList('audio'), getMediaList('video')]);
        if (a.code === 200) setAudios(a.data ?? []);
        if (v.code === 200) setVideos(v.data ?? []);
      } catch {
        // 媒体库拉取失败：音乐/视频资源列表为空，仍可编辑其它设置项
      }
    })();
  }, []);

  const active = useMemo(() => items.find((it) => it.uid === activeUid) ?? null, [items, activeUid]);

  const patchActive = useCallback(
    (patch: Partial<PublicCueItem>) => {
      setItems((prev) => prev.map((it) => (it.uid === activeUid ? { ...it, ...patch } : it)));
    },
    [activeUid],
  );

  const setChannels = useCallback(
    (channels: PublicCueChannels) => patchActive({ channels }),
    [patchActive],
  );

  const addItem = useCallback(() => {
    const uid = `c${uidSeq.current}`;
    uidSeq.current += 1;
    setItems((prev) => [...prev, toDraft(emptyItem(), uid)]);
    setActiveUid(uid);
  }, []);

  const removeItem = useCallback((uid: string) => {
    setItems((prev) => {
      const next = prev.filter((it) => it.uid !== uid);
      setActiveUid((cur) => (cur === uid ? next[0]?.uid ?? '' : cur));
      return next;
    });
  }, []);

  /** 校验：id 唯一、非空、名称非空 */
  const invalid = useMemo(() => {
    const ids = items.map((it) => it.id.trim());
    if (items.some((it) => !it.id.trim() || !it.name.trim())) return '每个环节都需要 id 与名称';
    if (new Set(ids).size !== ids.length) return '环节 id 不能重复';
    return null;
  }, [items]);

  /** 保存前把编辑期的 uid 剔掉，只提交后端认识的字段 */
  const submit = useCallback(() => {
    onSave(
      items.map(({ uid: _uid, ...rest }) => ({
        ...rest,
        id: rest.id.trim(),
        name: rest.name.trim(),
      })),
    );
  }, [items, onSave]);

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
            onClick={submit}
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
                // key 用 uid：改用 id 的话，改 id 的瞬间整行会被 React 当成新元素重建
                <li key={it.uid} className="flex items-center" data-cue-row={it.uid}>
                  <button
                    type="button"
                    onClick={() => setActiveUid(it.uid)}
                    className={
                      'flex-1 truncate px-2 py-1.5 text-left text-xs transition-colors ' +
                      (it.uid === activeUid ? 'bg-rose-50 text-rose-700' : 'hover:bg-gray-50')
                    }
                  >
                    {it.name || '(未命名)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => removeItem(it.uid)}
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
                  data-cue-id-input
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

            <label className="flex items-center gap-2 text-xs text-gray-600">
              <input
                type="checkbox"
                checked={active.keepBullet}
                onChange={(e) => patchActive({ keepBullet: e.target.checked })}
              />
              保持弹幕开放（不勾 = 切入时静默观众弹幕）
            </label>

            {/* 五个设置项（只有开始侧） */}
            <div className="rounded-md border border-gray-100 p-2">
              <div className="mb-1 text-[11px] font-medium text-gray-500">
                设置项（切入本环节时做什么）
              </div>
              <CueChannelRows
                value={active.channels}
                onChange={setChannels}
                audios={audios}
                videos={videos}
                showEnd={false}
              />
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-center rounded-md border border-dashed border-gray-200 p-6 text-sm text-gray-400">
            左侧「＋ 新增」或选择一个环节开始编辑
          </div>
        )}
      </div>
    </Modal>
  );
}
