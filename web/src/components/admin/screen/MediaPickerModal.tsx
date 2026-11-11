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
  /**
   * 标题 / 确认按钮文案覆盖（可选）。
   *
   * <p>同一个弹窗被两种场景复用：控制台的「导入图片/歌曲/视频」是**入库**语义，
   * 而环节编辑里的「选择资源」是**挑用一个已有资源**语义 —— 文案混用会让操作者
   * 以为自己在做别的事。默认仍沿用统一导入文案，只有环编辑那边显式覆盖。
   */
  title?: string;
  confirmLabel?: string;
  /** 顶部说明文案覆盖（默认是「导入」语义的那段） */
  hint?: string;
  /** 已入库的项（回显勾选态，可选） */
  selectedIds?: number[];
  /**
   * 已经**导入到大屏列表**的 id（歌单 / 片单 / 照片墙），可选。
   *
   * <p>由调用方显式传入，而不是从媒体行里读：媒体库与「大屏列表」是两件事，
   * 「这首已经在歌单里」这条信息只有大屏那边知道。
   *
   * <p>★ 这些项会显示「已导入」角标并且**不可再选**（2026-11-07 用户「导入时显示已导入，
   * 不可重复导入」）。以前允许重复勾选，同一首歌会在歌单里出现两三条一模一样的记录；
   * 列表项 key 撞车之后 React 连「移除」都理不顺 —— 用户看到的就是「点了 🗑 歌曲还在」。
   */
  importedIds?: number[];
  onClose: () => void;
  onConfirm: (result: MediaPickerResult) => void;
}

/** 标题直接引用统一的导入文案（与三个控制台按钮一字不差） */
const TITLE: Record<MediaPickerKind, string> = IMPORT_LABEL;

export default function MediaPickerModal({
  kind,
  title,
  confirmLabel,
  hint,
  selectedIds = [],
  importedIds = [],
  onClose,
  onConfirm,
}: MediaPickerModalProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [images, setImages] = useState<ImageMetaDto[]>([]);
  const [medias, setMedias] = useState<MediaMetaDto[]>([]);
  const [checked, setChecked] = useState<Set<number>>(new Set(selectedIds));
  const [filters, setFilters] = useState<MediaFilters>({ ...EMPTY_FILTERS });
  /** 已导入大屏列表的 id：只做角标 + 禁选（见 importedIds 的说明） */
  const imported = useMemo(() => new Set(importedIds), [importedIds]);

  /**
   * 切换某一项的选中态。**已导入的项一律不响应** —— 点击、拖选两条入口都走这里，
   * 所以只要卡住这一个函数，就不可能出现「又导一遍」。
   */
  const toggle = useCallback(
    (id: number) => {
      if (imported.has(id)) return;
      setChecked((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
    },
    [imported],
  );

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
      title={title ?? TITLE[kind]}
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
            {confirmLabel ?? '确认导入'}（{checked.size}）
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
            {hint ?? (
              <>
                上传进媒体库的资源<b>默认不进大屏列表</b>，在这里手动挑；按住鼠标拖过一片可批量勾选
                （起点未选中 = 整趟加选，起点已选中 = 整趟减选）。
                <b className="ml-1 text-gray-500">带「已导入」角标的项已在列表中，不可重复导入。</b>
              </>
            )}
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
                const done = imported.has(row.id);
                return (
                  <button
                    key={row.id}
                    type="button"
                    // 已导入：视觉上禁用（`toggle` 里还有一道硬闸，双保险）
                    disabled={done}
                    onClick={() => {
                      // 拖选已在 pointerdown 处理过这一下，别再切一次（否则等于没变）
                      if (drag.consumeClick()) return;
                      toggle(row.id);
                    }}
                    onPointerDown={done ? undefined : drag.onItemPointerDown(row.id)}
                    onPointerEnter={done ? undefined : drag.onItemPointerEnter(row.id)}
                    className={
                      'group relative aspect-square overflow-hidden rounded-md border-2 transition-colors ' +
                      (done
                        ? 'cursor-not-allowed border-transparent opacity-55'
                        : on
                          ? 'border-rose-500'
                          : 'border-transparent hover:border-gray-300')
                    }
                    title={done ? `${row.filename}（已导入）` : row.filename}
                    data-pick-id={row.id}
                    data-picked={done ? '1' : '0'}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      // 挑照片的格子很小：用缩略图，别把 20MB+ 的原图拉进来
                      src={imageThumbSrc(row.id, 320)}
                      alt={row.filename}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                    {done ? (
                      <span className="absolute left-1 top-1 rounded bg-gray-900/70 px-1 text-[10px] text-white">
                        已导入
                      </span>
                    ) : null}
                    <span
                      className={
                        'absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full text-xs ' +
                        (done
                          ? 'bg-gray-900/60 text-white'
                          : on
                            ? 'bg-rose-600 text-white'
                            : 'bg-black/40 text-white')
                      }
                    >
                      {done || on ? '✓' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <ul className="max-h-[50vh] select-none overflow-y-auto">
              {visible.map((row) => {
                const on = checked.has(row.id);
                const done = imported.has(row.id);
                return (
                  <li key={row.id}>
                    <button
                      type="button"
                      disabled={done}
                      onClick={() => {
                        if (drag.consumeClick()) return;
                        toggle(row.id);
                      }}
                      onPointerDown={done ? undefined : drag.onItemPointerDown(row.id)}
                      onPointerEnter={done ? undefined : drag.onItemPointerEnter(row.id)}
                      className={
                        'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm ' +
                        (done ? 'cursor-not-allowed opacity-55' : 'hover:bg-gray-50')
                      }
                      title={done ? '已导入，无需重复导入' : row.displayName}
                      data-pick-id={row.id}
                      data-picked={done ? '1' : '0'}
                    >
                      <span
                        className={
                          'flex h-5 w-5 shrink-0 items-center justify-center rounded border text-xs ' +
                          (done
                            ? 'border-gray-300 bg-gray-100 text-gray-400'
                            : on
                              ? 'border-rose-500 bg-rose-500 text-white'
                              : 'border-gray-300')
                        }
                      >
                        {done || on ? '✓' : ''}
                      </span>
                      <span className="truncate text-gray-700">{row.displayName}</span>
                      {done ? (
                        <span className="ml-auto shrink-0 rounded bg-gray-100 px-1.5 py-0.5 text-[10px] text-gray-500">
                          已导入
                        </span>
                      ) : row.groupName ? (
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
