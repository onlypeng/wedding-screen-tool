'use client';

/**
 * 统一媒体库 · 状态内核 hook（docs/11 §3.3）。
 *
 * 三子 Tab 与挑选弹窗共用的**唯一数据入口**：按 kind 加载（音乐/视频走 `/media/list`，
 * 图片走 `/admin/api/image/list`）、筛选（纯函数 `mediaLibraryFilter`）、分组/标签池派生、
 * 选择集维护，以及全部写操作（上传/改名/分组标签/大屏可用/删除/下载）。
 *
 * 批量操作**不新增端点**：前端循环调用既有单条接口（逐条结果反馈、失败可重试）；
 * 「设大屏可用」复用既有 `image/screen-batch`、`media/screen-batch`（docs/11 §1.1 D6、§4.3）。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useKeyedAsyncGuard } from '@/lib/useAsyncGuard';
import {
  deleteImage,
  deleteMedia,
  downloadImage,
  downloadMedia,
  getImagePage,
  getMediaList,
  renameImage,
  renameMedia,
  updateImageMeta,
  updateMediaMeta,
  uploadImage,
  uploadMedia,
  type MediaMetaPatch,
} from '@/lib/adminApi';
import type { ShowToast } from '../useToast';
import type {
  MediaBatchPayload,
  MediaEditPayload,
  MediaFilters,
  MediaKind,
  MediaPools,
  MediaRow,
} from './mediaLibraryTypes';
import { EMPTY_FILTERS, joinTags, splitTags } from './mediaLibraryTypes';
import {
  derivePools,
  filterRows,
  isAllSelected,
  mergePools,
  pruneSelection,
  selectAll,
  toImageRow,
  toMediaRow,
  toggleSelection,
} from './mediaLibraryFilter';
import { useMediaVocab } from './mediaTaxonomy';

/** 图片库一次性取全量（婚礼量级足够；docs/11 §1.1 D4 / Q6，量大时改回分页） */
export const IMAGE_PAGE_SIZE = 500;

/** 上传占位状态 */
export type UploadStatus = 'uploading' | 'failed';

export interface BatchResult {
  ok: number;
  failed: number[];
}

export interface UseMediaLibrary {
  kind: MediaKind;
  setKind: (kind: MediaKind) => void;

  /** 当前 kind 的全量行（不受筛选影响） */
  rows: MediaRow[];
  /** 当前筛选后的可见行 */
  visibleRows: MediaRow[];
  /** 分组池 / 标签池（由全量派生） */
  pool: MediaPools;

  filters: MediaFilters;
  updateFilters: (patch: Partial<MediaFilters>) => void;
  resetFilters: () => void;

  selection: Set<number>;
  selectedRows: MediaRow[];
  toggleSelect: (id: number) => void;
  selectAllVisible: () => void;
  clearSelection: () => void;
  allVisibleSelected: boolean;

  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;

  uploads: Map<string, UploadStatus>;
  /** 是否有上传批次正在跑（用于禁用「上传」按钮，避免连点重复选文件/重复上传） */
  uploading: boolean;
  uploadFiles: (files: File[]) => Promise<void>;
  retryUpload: (name: string) => Promise<void>;

  saveOne: (row: MediaRow, payload: MediaEditPayload) => Promise<boolean>;
  saveBatch: (ids: number[], payload: MediaBatchPayload) => Promise<BatchResult>;
  /**
   * 批量改标签（`to` 为 null = 删除该标签）。
   *
   * <p>作用范围是**当前子 Tab 的全部行**，不是筛选后的可见行 —— 「改个标签名」
   * 应该把库里用到它的地方一次改完；只改可见行最容易筛一遍改一遍还漏。
   */
  applyTagEdit: (from: string, to: string | null) => Promise<BatchResult>;
  /**
   * 批量改分组（`to` 为 null / 空串 = 清空分组 → 回到「未分组」）。
   *
   * <p>与 `applyTagEdit` 同口径：作用范围是本库全部行、逐条走 meta 接口。
   * 分组是**单选**，所以「改」就是把命中行的 `groupName` 整体替换。
   */
  applyGroupEdit: (from: string, to: string | null) => Promise<BatchResult>;

  removeOne: (row: MediaRow) => Promise<boolean>;
  removeBatch: (ids: number[]) => Promise<BatchResult>;

  downloadRows: (targets: MediaRow[]) => Promise<void>;
}

/** 用 `<audio>/<video>` 元数据探测时长（毫秒）；失败返回 undefined，不阻断上传 */
function probeDuration(file: File, kind: MediaKind): Promise<number | undefined> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement(kind === 'video' ? 'video' : 'audio');
    const cleanup = (value: number | undefined) => {
      URL.revokeObjectURL(url);
      el.removeAttribute('src');
      resolve(value);
    };
    const timer = window.setTimeout(() => cleanup(undefined), 4000);
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const ms = Number.isFinite(el.duration) ? Math.round(el.duration * 1000) : undefined;
      cleanup(ms);
    };
    el.onerror = () => {
      window.clearTimeout(timer);
      cleanup(undefined);
    };
    el.src = url;
  });
}

export function useMediaLibrary(showToast: ShowToast): UseMediaLibrary {
  const [kind, setKindState] = useState<MediaKind>('audio');
  const [rows, setRows] = useState<MediaRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [filtersByKind, setFiltersByKind] = useState<Record<MediaKind, MediaFilters>>({
    audio: { ...EMPTY_FILTERS },
    image: { ...EMPTY_FILTERS },
    video: { ...EMPTY_FILTERS },
  });
  const [selection, setSelection] = useState<Set<number>>(new Set());

  const [uploads, setUploads] = useState<Map<string, UploadStatus>>(new Map());
  const failedFilesRef = useRef<Map<string, File>>(new Map());
  const kindRef = useRef<MediaKind>(kind);
  kindRef.current = kind;

  /**
   * 写操作互斥守卫（防连点/双击重复落库）。
   * key 带目标 id → 同一行的同一动作互斥，不同行互不阻塞；带 id 列表 → 同一批互斥。
   */
  const keyed = useKeyedAsyncGuard();
  const uploading = useMemo(
    () => Array.from(uploads.values()).some((status) => status === 'uploading'),
    [uploads],
  );

  const load = useCallback(async (targetKind: MediaKind) => {
    setLoading(true);
    setError(null);
    try {
      if (targetKind === 'image') {
        const res = await getImagePage(1, IMAGE_PAGE_SIZE);
        if (res.code !== 200) {
          setError(res.msg || '加载失败，请稍后重试');
          setRows([]);
          return;
        }
        const next = (res.data?.records ?? []).map(toImageRow);
        setRows(next);
        setSelection((prev) => pruneSelection(prev, next));
      } else {
        const res = await getMediaList(targetKind);
        if (res.code !== 200) {
          setError(res.msg || '加载失败，请稍后重试');
          setRows([]);
          return;
        }
        const next = (res.data ?? []).map(toMediaRow);
        setRows(next);
        setSelection((prev) => pruneSelection(prev, next));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败，请稍后重试');
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  // kind 切换 → 重新加载 + 清空选择集（三子 Tab 选择互不通）
  useEffect(() => {
    setSelection(new Set());
    void load(kind);
  }, [kind, load]);

  const setKind = useCallback((next: MediaKind) => setKindState(next), []);
  const reload = useCallback(() => load(kindRef.current), [load]);

  const filters = filtersByKind[kind];
  const updateFilters = useCallback(
    (patch: Partial<MediaFilters>) => {
      setFiltersByKind((prev) => ({ ...prev, [kind]: { ...prev[kind], ...patch } }));
    },
    [kind],
  );
  const resetFilters = useCallback(() => {
    setFiltersByKind((prev) => ({ ...prev, [kind]: { ...EMPTY_FILTERS } }));
  }, [kind]);

  /*
   * 池 = 数据派生 ∪ 本机词表。
   *
   * 只派生会漏掉「已新建但还没挂到任何文件上的名字」—— 那正是用户在管理弹窗里
   * 刚点完「新建」就想在下拉里选到的东西（见 mediaTaxonomy.ts 的说明）。
   */
  const vocab = useMediaVocab();
  const pool = useMemo(() => mergePools(derivePools(rows), vocab), [rows, vocab]);
  const visibleRows = useMemo(() => filterRows(rows, filters), [rows, filters]);
  const selectedRows = useMemo(
    () => rows.filter((row) => selection.has(row.id)),
    [rows, selection],
  );
  const allVisibleSelected = useMemo(
    () => isAllSelected(selection, visibleRows),
    [selection, visibleRows],
  );

  const toggleSelect = useCallback((id: number) => {
    setSelection((prev) => toggleSelection(prev, id));
  }, []);
  const selectAllVisible = useCallback(() => {
    setSelection((prev) => {
      // 「全选」= 选中当前筛选结果（并入现有选择集）
      const next = new Set(prev);
      selectAll(visibleRows).forEach((id) => next.add(id));
      return next;
    });
  }, [visibleRows]);
  const clearSelection = useCallback(() => setSelection(new Set()), []);

  // ---- 上传 ----

  function setUploadStatus(name: string, status: UploadStatus | null) {
    setUploads((prev) => {
      const next = new Map(prev);
      if (status === null) next.delete(name);
      else next.set(name, status);
      return next;
    });
  }

  const uploadOne = useCallback(
    async (file: File): Promise<boolean> => {
      const targetKind = kindRef.current;
      setUploadStatus(file.name, 'uploading');
      try {
        let code: number;
        let msg: string;
        if (targetKind === 'image') {
          const res = await uploadImage(file);
          code = res.code;
          msg = res.msg;
        } else {
          const durationMs = await probeDuration(file, targetKind);
          const res = await uploadMedia(file, undefined, durationMs);
          code = res.code;
          msg = res.msg;
        }
        if (code !== 200) {
          failedFilesRef.current.set(file.name, file);
          setUploadStatus(file.name, 'failed');
          showToast(msg || `「${file.name}」上传失败`, 'error');
          return false;
        }
        failedFilesRef.current.delete(file.name);
        setUploadStatus(file.name, null);
        return true;
      } catch (err) {
        failedFilesRef.current.set(file.name, file);
        setUploadStatus(file.name, 'failed');
        showToast(err instanceof Error ? err.message : `「${file.name}」上传失败`, 'error');
        return false;
      }
    },
    [showToast],
  );

  const uploadFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      // 批次级互斥：连点「上传」不会把同一批文件传两遍
      await keyed.run('upload', async () => {
        let ok = 0;
        for (const file of files) {
          // eslint-disable-next-line no-await-in-loop -- 串行上传，避免一次性压内存
          if (await uploadOne(file)) ok += 1;
        }
        await load(kindRef.current);
        if (ok > 0) showToast(`已上传 ${ok} 个文件`);
      });
    },
    [keyed, uploadOne, load, showToast],
  );

  const retryUpload = useCallback(
    async (name: string) => {
      const file = failedFilesRef.current.get(name);
      if (!file) return;
      // 同一失败项的重试互斥：连点「重试」不会把同一文件传两遍
      await keyed.run(`upload:${name}`, async () => {
        await uploadOne(file);
        await load(kindRef.current);
      });
    },
    [keyed, uploadOne, load],
  );

  // ---- 单条保存 / 删除 ----

  const saveOne = useCallback(
    async (row: MediaRow, payload: MediaEditPayload): Promise<boolean> => {
      // 同一行保存互斥：连点「保存」不会重复提交
      const result = await keyed.run(`save:${row.kind}:${row.id}`, async () => {
        try {
          if (row.kind === 'image') {
            const newName = payload.filename?.trim();
            if (newName && newName !== row.filename) {
              const r = await renameImage(row.id, newName);
              if (r.code !== 200) {
                showToast(r.msg || '改名失败', 'error');
                return false;
              }
            }
            const m = await updateImageMeta(row.id, {
              groupName: payload.groupName,
              tags: payload.tags,
            });
            if (m.code !== 200) {
              showToast(m.msg || '保存失败', 'error');
              return false;
            }
          } else {
            const newName = payload.name?.trim();
            if (newName && newName !== row.displayName) {
              const r = await renameMedia(row.id, newName);
              if (r.code !== 200) {
                showToast(r.msg || '改名失败', 'error');
                return false;
              }
            }
            const m = await updateMediaMeta(row.id, {
              groupName: payload.groupName,
              tags: payload.tags,
            });
            if (m.code !== 200) {
              showToast(m.msg || '保存失败', 'error');
              return false;
            }
          }
          showToast('已保存');
          await reload();
          return true;
        } catch (err) {
          showToast(err instanceof Error ? err.message : '保存失败，请重试', 'error');
          return false;
        }
      });
      return result ?? false;
    },
    [keyed, showToast, reload],
  );

  // ---- 批量保存 ----

  const saveBatch = useCallback(
    async (ids: number[], payload: MediaBatchPayload): Promise<BatchResult> => {
      const byId = new Map(rows.map((row) => [row.id, row]));
      const targetKind = kindRef.current;
      // 同一批 id 的批量写入互斥：连点不会把同一批改两遍（不同 id 列表互不阻塞）
      const result = await keyed.run(`save-batch:${ids.join(',')}`, async () => {
        let ok = 0;
        const failed: number[] = [];

        for (const id of ids) {
          const row = byId.get(id);
          if (!row) continue;
          const patch: MediaMetaPatch = {};
          if (payload.groupName !== undefined) patch.groupName = payload.groupName;
          if (payload.tags !== undefined) {
            patch.tags =
              payload.tagsMode === 'append'
                ? joinTags([...row.tags, ...splitTags(payload.tags)])
                : joinTags(splitTags(payload.tags));
          }
          if (Object.keys(patch).length === 0) {
            ok += 1;
            continue;
          }
          try {
            // eslint-disable-next-line no-await-in-loop -- 循环单条接口，逐条定位失败
            const res =
              targetKind === 'image' ? await updateImageMeta(id, patch) : await updateMediaMeta(id, patch);
            if (res.code === 200) ok += 1;
            else failed.push(id);
          } catch {
            failed.push(id);
          }
        }

        await reload();
        if (failed.length === 0) showToast(`已更新 ${ok} 项`);
        else showToast(`已更新 ${ok} 项，${failed.length} 项失败`, 'error');
        return { ok, failed };
      });
      // 被守卫拦下 = 同一批操作正在跑，属于「无操作」而非失败
      return result ?? { ok: 0, failed: [] };
    },
    [keyed, rows, showToast, reload],
  );

  const removeOne = useCallback(
    async (row: MediaRow): Promise<boolean> => {
      // 同一行删除互斥：连点「确认删除」只会真正下发一次 DELETE
      const result = await keyed.run(`delete:${row.kind}:${row.id}`, async () => {
        try {
          const res = row.kind === 'image' ? await deleteImage(row.id) : await deleteMedia(row.id);
          if (res.code !== 200) {
            showToast(res.msg || '删除失败', 'error');
            return false;
          }
          showToast(`已删除「${row.displayName}」`);
          await reload();
          return true;
        } catch (err) {
          showToast(err instanceof Error ? err.message : '删除失败，请重试', 'error');
          return false;
        }
      });
      return result ?? false;
    },
    [keyed, showToast, reload],
  );

  const removeBatch = useCallback(
    async (ids: number[]): Promise<BatchResult> => {
      const byId = new Map(rows.map((row) => [row.id, row]));
      // 同一批 id 的批量删除互斥：连点「批量删除」不会把同一批删两遍
      const result = await keyed.run(`delete-batch:${ids.join(',')}`, async () => {
        let ok = 0;
        const failed: number[] = [];
        for (const id of ids) {
          const row = byId.get(id);
          if (!row) continue;
          try {
            // eslint-disable-next-line no-await-in-loop -- 循环单条接口，逐条定位失败
            const res = row.kind === 'image' ? await deleteImage(id) : await deleteMedia(id);
            if (res.code === 200) ok += 1;
            else failed.push(id);
          } catch {
            failed.push(id);
          }
        }
        await reload();
        if (failed.length === 0) showToast(`已删除 ${ok} 项`);
        else showToast(`已删除 ${ok} 项，${failed.length} 项失败`, 'error');
        return { ok, failed };
      });
      // 被守卫拦下 = 同一批删除正在跑，属于「无操作」而非失败
      return result ?? { ok: 0, failed: [] };
    },
    [keyed, rows, showToast, reload],
  );

  // ---- 下载（不打包 zip，逐个触发） ----

  const downloadRows = useCallback(
    async (targets: MediaRow[]) => {
      let ok = 0;
      let failed = 0;
      for (const row of targets) {
        const name = row.filename || row.displayName || `media-${row.id}`;
        try {
          // eslint-disable-next-line no-await-in-loop -- 逐个下载，浏览器多文件下载
          if (row.kind === 'image') await downloadImage(row.url, name);
          else await downloadMedia(row.url, name);
          ok += 1;
        } catch {
          failed += 1;
        }
      }
      if (failed === 0) showToast(`已开始下载 ${ok} 个文件`);
      else showToast(`已下载 ${ok} 个，${failed} 个下载失败`, 'error');
    },
    [showToast],
  );

  /**
   * 批量改标签：逐条 patchorz `tags`（不动名字 / 分组）。
   *
   * <p>标签没有「全局表」——它就是个存在每行里的逗号串，所以「重命名」本质是
   * 一次批量替换；这也决定了它必须逐条走接口，而不是一条 SQL。
   */
  const applyTagEdit = useCallback(
    async (from: string, to: string | null): Promise<BatchResult> => {
      const tag = from.trim();
      if (!tag) return { ok: 0, failed: [] };
      const targets = rows.filter((row) => row.tags.includes(tag));
      let ok = 0;
      const failed: number[] = [];
      for (const row of targets) {
        const next = to
          ? Array.from(new Set(row.tags.map((t) => (t === tag ? to : t))))
          : row.tags.filter((t) => t !== tag);
        const patch: MediaMetaPatch = { tags: joinTags(next) };
        try {
          // eslint-disable-next-line no-await-in-loop -- 逐条定位失败，与 saveBatch 同口径
          const res =
            row.kind === 'image'
              ? await updateImageMeta(row.id, patch)
              : await updateMediaMeta(row.id, patch);
          if (res.code === 200) ok += 1;
          else failed.push(row.id);
        } catch {
          failed.push(row.id);
        }
      }
      await reload();
      return { ok, failed };
    },
    [rows, reload],
  );

  /**
   * 批量改分组：与 `applyTagEdit` 同一套循环，只是 patch 的字段换成 `groupName`。
   *
   * <p>命中条件是 `row.groupName === from`；`from` 为空表示「未分组」，不允许整体改名
   * （未分组不是一个可命名的分组），由调用方拦下。
   */
  const applyGroupEdit = useCallback(
    async (from: string, to: string | null): Promise<BatchResult> => {
      const group = from.trim();
      if (!group) return { ok: 0, failed: [] };
      const next = (to ?? '').trim();
      const targets = rows.filter((row) => row.groupName === group);
      let ok = 0;
      const failed: number[] = [];
      for (const row of targets) {
        const patch: MediaMetaPatch = { groupName: next };
        try {
          // eslint-disable-next-line no-await-in-loop -- 逐条定位失败，与 saveBatch 同口径
          const res =
            row.kind === 'image'
              ? await updateImageMeta(row.id, patch)
              : await updateMediaMeta(row.id, patch);
          if (res.code === 200) ok += 1;
          else failed.push(row.id);
        } catch {
          failed.push(row.id);
        }
      }
      await reload();
      return { ok, failed };
    },
    [rows, reload],
  );

  return {
    kind,
    setKind,
    rows,
    visibleRows,
    pool,
    filters,
    updateFilters,
    resetFilters,
    selection,
    selectedRows,
    toggleSelect,
    selectAllVisible,
    clearSelection,
    allVisibleSelected,
    loading,
    error,
    reload,
    uploads,
    uploading,
    uploadFiles,
    retryUpload,
    saveOne,
    saveBatch,
    applyTagEdit,
    applyGroupEdit,
    removeOne,
    removeBatch,
    downloadRows,
  };
}
