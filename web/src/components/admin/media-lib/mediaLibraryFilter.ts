/**
 * 统一媒体库 · 纯函数内核（docs/11 §3.4）。
 *
 * 本模块**不含任何 React / IO**，只做「行归一 + 筛选 + 池派生 + 选择集维护」，
 * 供三子 Tab（音乐/图片/视频）与挑选弹窗（`MediaPickerModal`）共用，
 * 保证同一套筛选语义，杜绝两处实现漂移。
 *
 * 关键语义（docs/11 §3.4）：
 * - **关键词**：匹配 `displayName / filename / groupName / tags`，不区分大小写；
 * - **分组**：单选（`''` = 全部）；
 * - **标签**：多选，需**同时命中**（AND）；
 * - **池**：由**当前库全量**派生（不受筛选影响）；
 * - **全选** = 选中当前筛选结果；**选择集**按 id 记，刷新后对行集取交集剪枝。
 */

import type { ImageMetaDto, MediaMetaDto } from '@/types/models';
import type { MediaFilters, MediaPools, MediaRow } from './mediaLibraryTypes';
import { splitTags } from './mediaLibraryTypes';

/** `media` 元信息 → 统一行（audio / video） */
export function toMediaRow(dto: MediaMetaDto): MediaRow {
  const kind = dto.mediaKind === 'video' ? 'video' : 'audio';
  const name = (dto.name ?? '').trim();
  return {
    id: dto.id,
    kind,
    displayName: name || dto.filename || `#${dto.id}`,
    filename: dto.filename ?? '',
    groupName: dto.groupName ?? '',
    tags: splitTags(dto.tags),
    url: dto.url && dto.url.trim() ? dto.url : `/media/raw/${dto.id}`,
    meta: dto.durationMs ?? null,
  };
}

/** `image` 元信息 → 统一行（图片无独立展示名，主标题取 filename） */
export function toImageRow(dto: ImageMetaDto): MediaRow {
  return {
    id: dto.id,
    kind: 'image',
    displayName: dto.filename || `#${dto.id}`,
    filename: dto.filename ?? '',
    groupName: dto.groupName ?? '',
    tags: splitTags(dto.tags),
    url: dto.url && dto.url.trim() ? dto.url : `/image/raw/${dto.id}`,
    meta: typeof dto.fileSize === 'number' ? dto.fileSize : null,
  };
}

/** 该行是否命中关键词（匹配 displayName/filename/groupName/tags，不区分大小写） */
function matchesKeyword(row: MediaRow, kw: string): boolean {
  if (!kw) return true;
  const haystack = [row.displayName, row.filename, row.groupName, ...row.tags]
    .join(' ')
    .toLowerCase();
  return haystack.includes(kw);
}

/** 该行是否命中所有选中标签（需同时命中，AND） */
function matchesTags(row: MediaRow, want: readonly string[]): boolean {
  if (want.length === 0) return true;
  const owned = new Set(row.tags.map((t) => t.toLowerCase()));
  return want.every((t) => owned.has(t.toLowerCase()));
}

/**
 * 按筛选条件过滤行（纯函数）：关键词 ∧ 分组 ∧ 标签（AND）。
 */
export function filterRows(rows: readonly MediaRow[], filters: MediaFilters): MediaRow[] {
  const kw = filters.keyword.trim().toLowerCase();
  const group = filters.group.trim();
  const wantTags = filters.tags;
  return rows.filter(
    (row) =>
      matchesKeyword(row, kw) &&
      (!group || row.groupName === group) &&
      matchesTags(row, wantTags),
  );
}

/** 由当前库**全量**派生分组池 / 标签池（不受筛选影响，去重升序） */
export function derivePools(rows: readonly MediaRow[]): MediaPools {
  const groups = new Set<string>();
  const tags = new Set<string>();
  for (const row of rows) {
    if (row.groupName) groups.add(row.groupName);
    for (const tag of row.tags) tags.add(tag);
  }
  return {
    groups: Array.from(groups).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN')),
    tags: Array.from(tags).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN')),
  };
}

/**
 * 把**本机词表**并进派生池（见 `mediaTaxonomy.ts` 的说明）。
 *
 * <p>纯函数、保持稳定引用：词表没变时直接返回 `derived`，避免 useMemo 白跑、
 * 下游选择器与筛选行跟着重渲染。
 */
export function mergePools(derived: MediaPools, vocab: { groups: readonly string[]; tags: readonly string[] }): MediaPools {
  const merge = (base: readonly string[], extra: readonly string[]): string[] => {
    if (extra.length === 0) return base as string[];
    const seen = new Set(base);
    const out = [...base];
    for (const item of extra) {
      if (!seen.has(item)) {
        seen.add(item);
        out.push(item);
      }
    }
    return out.sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
  };
  const groups = merge(derived.groups, vocab.groups);
  const tags = merge(derived.tags, vocab.tags);
  if (groups === derived.groups && tags === derived.tags) return derived;
  return { groups, tags };
}

/** 切换某 id 的选中态（返回新 Set，不改原值） */
export function toggleSelection(selection: ReadonlySet<number>, id: number): Set<number> {
  const next = new Set(selection);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** 选择集剪枝：只保留仍存在于当前行集的 id（刷新后自动剔除失效 id） */
export function pruneSelection(
  selection: ReadonlySet<number>,
  rows: readonly MediaRow[],
): Set<number> {
  const alive = new Set(rows.map((row) => row.id));
  return new Set(Array.from(selection).filter((id) => alive.has(id)));
}

/** 「全选本筛选」：返回当前可见行 id 集合 */
export function selectAll(rows: readonly MediaRow[]): Set<number> {
  return new Set(rows.map((row) => row.id));
}

/** 是否处于「全部已选」（用于批量条的「全选/清空」态） */
export function isAllSelected(
  selection: ReadonlySet<number>,
  rows: readonly MediaRow[],
): boolean {
  return rows.length > 0 && rows.every((row) => selection.has(row.id));
}

/** 是否存在任何激活的筛选条件 */
export function hasActiveFilters(filters: MediaFilters): boolean {
  return filters.keyword.trim() !== '' || filters.group.trim() !== '' || filters.tags.length > 0;
}
