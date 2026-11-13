'use client';

/**
 * 统一媒体库 Tab（docs/11 §3.3）—— 三子 Tab 的壳。
 *
 * <p>管理 `kind / filters / selection / batchMode`，装配工具栏、批量条与三个 Pane，
 * 并统一挂载单条编辑 / 批量设置 / 二次确认弹窗。数据与写操作全部来自
 * `useMediaLibrary`（同一内核，三 Pane 与挑选弹窗共用）。
 *
 * <p>三子 Tab 严格分离（音乐/视频走 `media`，图片走 `image`），**不混排**。
 *
 * <p><b>职责边界（2026-10-02 收窄）</b>：这里**只做文件管理**——上传、分组、标签、
 * 筛选、改名、下载、删除。原先散落在本页的大屏入口（「加入大屏 / 移出大屏」「大屏可用」
 * 「一键推送刷新大屏」）与音乐行的「设为邀请函 / 大屏音乐」全部移除：
 * 那些属于**大屏控制台**的职责，同一件事有两个入口时现场最容易点错，
 * 而且没人知道以哪边的状态为准。本页因此不再感知任何大屏状态。
 */

import { useEffect, useState } from 'react';
import ConfirmDialog from './ConfirmDialog';
import { ListError, ListLoading } from './ListStates';
import { useAsyncGuard } from '@/lib/useAsyncGuard';
import { clampExistingImages } from '@/lib/adminApi';
import MediaBatchBar from './media-lib/MediaBatchBar';
import MediaBatchModal from './media-lib/MediaBatchModal';
import MediaEditModal from './media-lib/MediaEditModal';
import MediaTaxonomyModal from './media-lib/MediaTaxonomyModal';
import ImageLibraryPane from './media-lib/ImageLibraryPane';
import MediaLibraryToolbar from './media-lib/MediaLibraryToolbar';
import MusicLibraryPane from './media-lib/MusicLibraryPane';
import VideoLibraryPane from './media-lib/VideoLibraryPane';
import { useMediaLibrary } from './media-lib/useMediaLibrary';
import type { MediaBatchPayload, MediaKind, MediaRow } from './media-lib/mediaLibraryTypes';
import type { ShowToast } from './useToast';

const KIND_TABS: Array<{ key: MediaKind; label: string; icon: string }> = [
  { key: 'audio', label: '音乐', icon: '🎵' },
  { key: 'image', label: '图片', icon: '🖼️' },
  { key: 'video', label: '视频', icon: '🎬' },
];

/** 子 Tab 的中文名（弹窗文案用） */
const KIND_LABEL: Record<MediaKind, string> = {
  audio: '音乐',
  image: '图片',
  video: '视频',
};

const KIND_EMPTY_HINT: Record<MediaKind, string> = {
  audio: '音乐库为空，点击「上传」添加音频（可一次多选）',
  image: '图片库为空，点击「上传」添加图片（可一次多选）',
  video: '视频库为空，点击「上传」添加视频（可一次多选）',
};

interface MediaLibraryTabProps {
  showToast: ShowToast;
}

export default function MediaLibraryTab({ showToast }: MediaLibraryTabProps) {
  const lib = useMediaLibrary(showToast);
  const [batchMode, setBatchMode] = useState(false);
  const [editing, setEditing] = useState<MediaRow | null>(null);
  const [batchOpen, setBatchOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<MediaRow | null>(null);
  const [confirmBatchDelete, setConfirmBatchDelete] = useState(false);
  const [confirmClamp, setConfirmClamp] = useState(false);
  /** 标签管理弹窗：汇总本库标签，可批量重命名 / 删除 */
  const [tagMgrOpen, setTagMgrOpen] = useState(false);
  const [clampBusy, setClampBusy] = useState(false);

  /**
   * 忙碌态一律由「互斥守卫」驱动，而不是裸 `useState`：
   * 裸 state 的更新是异步的，连点两下时第二次读到的仍是旧值，两次都会放行（实测会产生 2 次 DELETE）。
   */
  const busyGuard = useAsyncGuard();
  const busy = busyGuard.pending;

  // 切换子 Tab → 退出批量、关闭弹窗，避免跨类型误操作
  useEffect(() => {
    setBatchMode(false);
    setEditing(null);
    setBatchOpen(false);
    setConfirmDelete(null);
    setConfirmBatchDelete(false);
  }, [lib.kind]);

  /** 互斥执行：连点期间第二次调用被直接忽略 */
  const runBusy = (fn: () => Promise<void>) => busyGuard.run(fn);

  const handleDownloadOne = (row: MediaRow) => {
    void lib.downloadRows([row]);
  };

  const applyBatch = (payload: MediaBatchPayload) =>
    runBusy(async () => {
      const ids = Array.from(lib.selection);
      await lib.saveBatch(ids, payload);
      lib.clearSelection();
      setBatchMode(false);
    });

  const doBatchDelete = () =>
    runBusy(async () => {
      const ids = Array.from(lib.selection);
      await lib.removeBatch(ids);
      lib.clearSelection();
      setConfirmBatchDelete(false);
      setBatchMode(false);
    });

  const applyCreateGroup = async (name: string) => {
    if (lib.selection.size === 0) {
      showToast('请先勾选要归入该分组的资源', 'error');
      return;
    }
    await runBusy(async () => {
      await lib.saveBatch(Array.from(lib.selection), { tagsMode: 'append', groupName: name });
      lib.clearSelection();
    });
  };

  const applyCreateTag = async (tagsStr: string) => {
    if (lib.selection.size === 0) {
      showToast('请先勾选要打标签的资源', 'error');
      return;
    }
    await runBusy(async () => {
      await lib.saveBatch(Array.from(lib.selection), { tagsMode: 'append', tags: tagsStr });
      lib.clearSelection();
    });
  };

  /**
   * 标签改名 / 删除。
   *
   * <p>只作用到**当前子 Tab 的全部资源**（不是筛选后的可见行）：改名应该一次改完。
   * 逐条走 meta 接口由 `lib.applyTagEdit` 完成，这里只负责提示。
   */
  const renameTag = async (from: string, to: string) => {
    const res = await lib.applyTagEdit(from, to);
    if (res.failed.length > 0) {
      showToast(`「${from}」→「${to}」：${res.ok} 项成功，${res.failed.length} 项失败`, 'error');
    } else {
      showToast(res.ok > 0 ? `已把「${from}」改为「${to}」（${res.ok} 项）` : `没有资源在用「${from}」`);
    }
    return res;
  };

  const deleteTag = async (name: string) => {
    const res = await lib.applyTagEdit(name, null);
    if (res.failed.length > 0) {
      showToast(`删除「${name}」：${res.ok} 项成功，${res.failed.length} 项失败`, 'error');
    } else {
      showToast(res.ok > 0 ? `已从 ${res.ok} 项资源上移除「${name}」` : `没有资源在用「${name}」`);
    }
    return res;
  };

  /** 分组改名：命中行整体换名（分组是单选，没有「追加」这种语义） */
  const renameGroup = async (from: string, to: string) => {
    const res = await lib.applyGroupEdit(from, to);
    if (res.failed.length > 0) {
      showToast(`分组「${from}」→「${to}」：${res.ok} 项成功，${res.failed.length} 项失败`, 'error');
    } else {
      showToast(res.ok > 0 ? `已把分组「${from}」改为「${to}」（${res.ok} 项）` : `没有资源在「${from}」分组里`);
    }
    return res;
  };

  /** 删除分组 = 把该分组下的资源置回「未分组」，资源本身不动 */
  const deleteGroup = async (name: string) => {
    const res = await lib.applyGroupEdit(name, null);
    if (res.failed.length > 0) {
      showToast(`删除分组「${name}」：${res.ok} 项成功，${res.failed.length} 项失败`, 'error');
    } else {
      showToast(res.ok > 0 ? `已把 ${res.ok} 项资源改为未分组` : `没有资源在「${name}」分组里`);
    }
    return res;
  };

  /**
   * 存量一键治理（P0-2 收尾）：把库里超限的图按上传同一套规则原地重编码。
   *
   * <p>为什么要二次确认：这一步会<b>替换库里的字节</b>（原图不可恢复）。
   * 但它是安全的——id 不变，share.imageUrl / 邀请函照片 / 大屏勾选全部不断
   * 引用；本来就合规的图一个字节不动；重复点是幂等的。
   */
  const doClampExisting = () =>
    runBusy(async () => {
      setClampBusy(true);
      try {
        const res = await clampExistingImages();
        if (res.code !== 200 || !res.data) {
          showToast(res.msg || '治理失败，请稍后重试', 'error');
          return;
        }
        const r = res.data;
        const mb = (r.savedBytes / 1048576).toFixed(1);
        showToast(
          r.clamped > 0
            ? `治理完成：${r.clamped} 张被压缩，共节省 ${mb}MB（${r.scanned} 张扫描，${r.untouched} 张本就合规）`
            : `无需治理：${r.scanned} 张图全都合规`,
        );
        setConfirmClamp(false);
        await lib.reload();
      } catch (err) {
        showToast(err instanceof Error ? err.message : '治理失败，请稍后重试', 'error');
      } finally {
        setClampBusy(false);
      }
    });

  const uploadEntries = Array.from(lib.uploads.entries());

  const paneProps = {
    rows: lib.visibleRows,
    selection: lib.selection,
    batchMode,
    busy,
    onToggleSelect: lib.toggleSelect,
    onEdit: (row: MediaRow) => setEditing(row),
    onDelete: (row: MediaRow) => setConfirmDelete(row),
    onDownload: handleDownloadOne,
  };

  return (
    <section className="flex flex-col gap-4">
      {/* 类型切换 + 职责说明：与工具栏同宽的白卡，和下面的工具体一起构成「库的头部」 */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white px-3 py-2">
        <div className="inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1">
          {KIND_TABS.map((tab) => {
            const on = lib.kind === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => lib.setKind(tab.key)}
                aria-current={on}
                data-media-kind={tab.key}
                className={
                  'inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-sm transition-all ' +
                  (on
                    ? 'bg-white font-medium text-rose-600 shadow-sm'
                    : 'text-gray-500 hover:text-gray-700')
                }
              >
                <span aria-hidden="true">{tab.icon}</span>
                {tab.label}
              </button>
            );
          })}
        </div>
        <p
          className="ml-auto text-[11px] leading-snug text-gray-400"
          title="媒体库只负责文件本身：上传、分组、标签、改名、下载、删除。「哪些进大屏 / 哪首当背景音乐」请到「大屏控制」里设置。"
        >
          只管文件本身 · 大屏用哪些请到「大屏控制」设置
        </p>
      </div>

      <MediaLibraryToolbar
        kind={lib.kind}
        filters={lib.filters}
        onFiltersChange={lib.updateFilters}
        onResetFilters={lib.resetFilters}
        pool={lib.pool}
        totalCount={lib.rows.length}
        visibleCount={lib.visibleRows.length}
        selectionCount={lib.selection.size}
        batchMode={batchMode}
        busy={busy}
        uploading={lib.uploading}
        onUpload={(files) => void lib.uploadFiles(files)}
        onToggleBatchMode={() => setBatchMode((v) => !v)}
        onCreateGroupApply={applyCreateGroup}
        onCreateTagApply={applyCreateTag}
        onClampExisting={lib.kind === 'image' ? () => setConfirmClamp(true) : undefined}
        clampBusy={clampBusy}
        onOpenTagManager={() => setTagMgrOpen(true)}
      />

      {batchMode ? (
        <MediaBatchBar
          selectedCount={lib.selection.size}
          allVisibleSelected={lib.allVisibleSelected}
          busy={busy}
          onSelectAll={lib.selectAllVisible}
          onClear={lib.clearSelection}
          onDownload={() => void lib.downloadRows(lib.selectedRows)}
          onBatchEdit={() => setBatchOpen(true)}
          onDelete={() => setConfirmBatchDelete(true)}
          onExit={() => setBatchMode(false)}
        />
      ) : null}

      {uploadEntries.length > 0 ? (
        <ul className="mb-3 flex flex-col gap-1">
          {uploadEntries.map(([name, status]) => (
            <li
              key={name}
              className={
                'flex items-center gap-2 rounded border px-3 py-1.5 text-sm ' +
                (status === 'failed' ? 'border-red-300 bg-red-50 text-red-600' : 'border-gray-200 bg-gray-50 text-gray-600')
              }
            >
              {status === 'uploading' ? (
                <>
                  <span
                    className="h-4 w-4 animate-spin rounded-full border-2 border-rose-200 border-t-rose-500"
                    role="status"
                    aria-label="上传中"
                  />
                  <span className="truncate">{name} · 上传中…</span>
                </>
              ) : (
                <>
                  <span className="truncate">{name} · 上传失败</span>
                  <button
                    type="button"
                    onClick={() => void lib.retryUpload(name)}
                    className="rounded border border-red-300 px-2 py-0.5 text-xs text-red-600 hover:bg-red-100"
                  >
                    重试
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}

      {lib.loading ? (
        <ListLoading />
      ) : lib.error ? (
        <ListError message={lib.error} onRetry={() => void lib.reload()} />
      ) : lib.rows.length === 0 ? (
        <p className="rounded-md border border-dashed border-gray-200 bg-white p-10 text-center text-sm text-gray-500">
          {KIND_EMPTY_HINT[lib.kind]}
        </p>
      ) : lib.kind === 'image' ? (
        <ImageLibraryPane {...paneProps} />
      ) : lib.kind === 'video' ? (
        <VideoLibraryPane {...paneProps} />
      ) : (
        <MusicLibraryPane {...paneProps} showToast={showToast} />
      )}

      {editing ? (
        <MediaEditModal
          row={editing}
          pool={lib.pool}
          onClose={() => setEditing(null)}
          onSave={(payload) => lib.saveOne(editing, payload)}
        />
      ) : null}

      {tagMgrOpen ? (
        <MediaTaxonomyModal
          rows={lib.rows}
          kindLabel={KIND_LABEL[lib.kind]}
          onClose={() => setTagMgrOpen(false)}
          onRenameTag={renameTag}
          onDeleteTag={deleteTag}
          onRenameGroup={renameGroup}
          onDeleteGroup={deleteGroup}
        />
      ) : null}

      {batchOpen ? (
        <MediaBatchModal
          count={lib.selection.size}
          pool={lib.pool}
          onClose={() => setBatchOpen(false)}
          onApply={applyBatch}
        />
      ) : null}

      {confirmClamp ? (
        <ConfirmDialog
          title="治理存量超大图"
          message={
            '把图片库里超过 1920 边的图按上传同一套规则原地压缩（可能转为 JPEG）。' +
            '图片 id 不变，分享封面 / 邀请函照片 / 大屏勾选的引用都不会断；' +
            '本来就合规的图一个字节不动，重复点是幂等的。原图字节不可恢复，确定继续吗？'
          }
          confirmText="开始治理"
          onCancel={() => setConfirmClamp(false)}
          onConfirm={doClampExisting}
        />
      ) : null}

      {confirmDelete ? (
        <ConfirmDialog
          title="确认删除"
          message={
            `确定删除「${confirmDelete.displayName}」吗？此操作不可恢复。` +
            '若该文件正被大屏或邀请函引用，对应位置会不再展示。'
          }
          confirmText="删除"
          danger
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() =>
            runBusy(async () => {
              await lib.removeOne(confirmDelete);
              setConfirmDelete(null);
            })
          }
        />
      ) : null}

      {confirmBatchDelete ? (
        <ConfirmDialog
          title="确认批量删除"
          message={`确定删除已选的 ${lib.selection.size} 项吗？此操作不可撤销；正在被大屏/邀请函使用的资源需重新指定。`}
          confirmText="批量删除"
          danger
          onCancel={() => setConfirmBatchDelete(false)}
          onConfirm={() => doBatchDelete()}
        />
      ) : null}
    </section>
  );
}
