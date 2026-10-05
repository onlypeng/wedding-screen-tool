'use client';

/**
 * 媒体库挑选弹窗（docs/11 §4.4，控制台复用统一内核）。
 *
 *   - `kind='image'`：从图片库挑照片 → 返回选中的图片 id（调用方再走 `image/screen-batch`）；
 *   - `kind='audio' | 'video'`：从曲库挑音乐/视频 → 返回选中的媒体元信息（调用方入歌单/选片）。
 *
 * 与「媒体库」Tab **共用同一套筛选/池内核**（`mediaLibraryFilter`）：关键词 / 分组单选 /
 * 标签多选（同时命中），杜绝两套逻辑漂移。只读挑选，不做副作用。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import { getImagePage, getMediaList, imageThumbSrc } from '@/lib/adminApi';
import { ListError, ListLoading } from '../ListStates';
import { IMPORT_LABEL } from './consoleTypes';
import type { MediaPickerKind } from './consoleTypes';
import type { ImageMetaDto, MediaMetaDto } from '@/types/models';
import { derivePools, filterRows, toImageRow, toMediaRow } from '../media-lib/mediaLibraryFilter';
import { useDragSelect } from '../media-lib/useDragSelect';
import { EMPTY_FILTERS } from '../media-lib/mediaLibraryTypes';
import type { MediaFilters, MediaRow } from '../media-lib/mediaLibraryTypes';

export type MediaPickerResult =
  | { kind: 'image'; ids: number[] }
  | { kind: 'audio' | 'video'; items: MediaMetaDto[] };

interface MediaPickerModalProps {
  kind: MediaPickerKind;
  /** 已入库的项（回显勾选态，可选） */
  selectedIds?: number[];
  /**
   * 已经在大屏上的 id（只作角标提示，可选）。
   *
   * <p>由调用方显式传入，而不是从媒体行里读：媒体库与「大屏状态」是两件事，
   * 挑照片时「这张已经在墙上」这条信息来自**大屏那边**，让调用方给更诚实。
   */
  onScreenIds?: number[];
  onClose: () => void;
  onConfirm: (result: MediaPickerResult) => void;
}

/** 标题直接引用统一的导入文案（与三个控制台按钮一字不差） */
const TITLE: Record<MediaPickerKind, string> = IMPORT_LABEL;

export default function MediaPickerModal({
  kind,
  selectedIds = [],
  onScreenIds = [],
  onClose,
  onConfirm,
}: MediaPickerModalProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [images, setImages] = useState<ImageMetaDto[]>([]);
  const [medias, setMedias] = useState<MediaMetaDto[]>([]);
  const [checked, setChecked] = useState<Set<number>>(new Set(selectedIds));
  const [filters, setFilters] = useState<MediaFilters>({ ...EMPTY_FILTERS });
  /** 已在大屏上的 id（角标提示用） */
  const onScreen = useMemo(() => new Set(onScreenIds), [onScreenIds]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      if (kind === 'image') {
        const res = await getImagePage(1, 200);
        if (res.code !== 200) {
          setError(res.msg || '加载图片库失败');
          return;
        }
        setImages(res.data?.records ?? []);
      } else {
        const res = await getMediaList(kind);
        if (res.code !== 200) {
          setError(res.msg || '加载媒体库失败');
          return;
        }
        setMedias(res.data ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, [kind]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = (id: number) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /**
   * 拖拉多选：按住起点往下一划即可批量勾选（起点未选中 = 这一趟全加，已选中 = 这一趟全减）。
   * 这里是「手动添加」的主入口——上传进媒体库的资源默认不进任何大屏列表，
   * 靠它一次划一片再确认导入。
   */
  const drag = useDragSelect({
    enabled: true,
    isSelected: (id) => checked.has(id),
    toggle,
  });

  // 归一为统一行 → 共用筛选/池内核
  const rows = useMemo<MediaRow[]>(
    () => (kind === 'image' ? images.map(toImageRow) : medias.map(toMediaRow)),
    [kind, images, medias],
  );
  const pool = useMemo(() => derivePools(rows), [rows]);
  const visible = useMemo(() => filterRows(rows, filters), [rows, filters]);

  function toggleTag(tag: string) {
    setFilters((prev) => {
      const set = new Set(prev.tags);
      if (set.has(tag)) set.delete(tag);
      else set.add(tag);
      return { ...prev, tags: Array.from(set) };
    });
  }

  const confirm = () => {
    if (kind === 'image') {
      onConfirm({ kind: 'image', ids: Array.from(checked) });
    } else {
      onConfirm({ kind, items: medias.filter((m) => checked.has(m.id)) });
    }
  };

  const hasFilter =
    filters.keyword.trim() !== '' || filters.group.trim() !== '' || filters.tags.length > 0;

  return (
    <Modal
      title={TITLE[kind]}
      size="lg"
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
            onClick={confirm}
            disabled={checked.size === 0}
            className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            确认导入（{checked.size}）
          </button>
        </>
      }
    >
      {loading ? (
        <ListLoading />
      ) : error ? (
        <ListError message={error} onRetry={() => void load()} />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-[11px] text-gray-400">
            上传进媒体库的资源<b>默认不进大屏列表</b>，在这里手动挑；按住鼠标拖过一片可批量勾选
            （起点未选中 = 整趟加选，起点已选中 = 整趟减选）。
          </p>
          {/* 筛选栏：关键词 / 分组单选 / 标签多选（与媒体库 Tab 同一内核） */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={filters.keyword}
              onChange={(e) => setFilters((prev) => ({ ...prev, keyword: e.target.value }))}
              placeholder="搜索名称 / 文件名 / 分组 / 标签"
              className="min-w-[10rem] flex-1 rounded border border-gray-300 px-2.5 py-1.5 text-sm"
            />
            <select
              value={filters.group}
              onChange={(e) => setFilters((prev) => ({ ...prev, group: e.target.value }))}
              className="rounded border border-gray-300 px-2 py-1.5 text-sm text-gray-700"
            >
              <option value="">全部分组</option>
              {pool.groups.map((group) => (
                <option key={group} value={group}>
                  {group}
                </option>
              ))}
            </select>
            {hasFilter ? (
              <button
                type="button"
                onClick={() => setFilters({ ...EMPTY_FILTERS })}
                className="rounded border border-gray-300 px-2 py-1.5 text-xs text-gray-500 transition-colors hover:bg-gray-100"
              >
                重置
              </button>
            ) : null}
          </div>

          {pool.tags.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {pool.tags.map((tag) => {
                const on = filters.tags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    className={
                      'rounded-full border px-2.5 py-0.5 text-xs transition-colors ' +
                      (on
                        ? 'border-rose-500 bg-rose-500 text-white'
                        : 'border-gray-300 text-gray-600 hover:bg-gray-100')
                    }
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          ) : null}

          {visible.length === 0 ? (
            <p className="py-8 text-center text-sm text-gray-400">
              {rows.length === 0
                ? kind === 'image'
                  ? '图片库还没有照片，先在「媒体库 → 图片」上传。'
                  : `媒体库还没有${kind === 'audio' ? '音乐' : '视频'}，先在「媒体库」上传。`
                : '没有符合筛选条件的资源。'}
            </p>
          ) : kind === 'image' ? (
            <div className="grid select-none grid-cols-3 gap-2 sm:grid-cols-4">
              {visible.map((row) => {
                const on = checked.has(row.id);
                return (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => {
                      // 拖选已在 pointerdown 处理过这一下，别再切一次（否则等于没变）
                      if (drag.consumeClick()) return;
                      toggle(row.id);
                    }}
                    onPointerDown={drag.onItemPointerDown(row.id)}
                    onPointerEnter={drag.onItemPointerEnter(row.id)}
                    className={
                      'group relative aspect-square overflow-hidden rounded-md border-2 transition-colors ' +
                      (on ? 'border-rose-500' : 'border-transparent hover:border-gray-300')
                    }
                    title={row.filename}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      // 挑照片的格子很小：用缩略图，别把 20MB+ 的原图拉进来
                      src={imageThumbSrc(row.id, 320)}
                      alt={row.filename}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                    {onScreen.has(row.id) ? (
                      <span className="absolute left-1 top-1 rounded bg-rose-600 px-1 text-[10px] text-white">
                        大屏库
                      </span>
                    ) : null}
                    <span
                      className={
                        'absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full text-xs ' +
                        (on ? 'bg-rose-600 text-white' : 'bg-black/40 text-white')
                      }
                    >
                      {on ? '✓' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <ul className="max-h-[50vh] select-none overflow-y-auto">
              {visible.map((row) => {
                const on = checked.has(row.id);
                return (
                  <li key={row.id}>
                    <button
                      type="button"
                      onClick={() => {
                        if (drag.consumeClick()) return;
                        toggle(row.id);
                      }}
                      onPointerDown={drag.onItemPointerDown(row.id)}
                      onPointerEnter={drag.onItemPointerEnter(row.id)}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-gray-50"
                    >
                      <span
                        className={
                          'flex h-5 w-5 shrink-0 items-center justify-center rounded border text-xs ' +
                          (on ? 'border-rose-500 bg-rose-500 text-white' : 'border-gray-300')
                        }
                      >
                        {on ? '✓' : ''}
                      </span>
                      <span className="truncate text-gray-700">{row.displayName}</span>
                      {row.groupName ? (
                        <span className="ml-auto shrink-0 text-xs text-gray-400">{row.groupName}</span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}
