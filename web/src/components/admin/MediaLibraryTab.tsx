'use client';

/**
 * 统一媒体库 Tab（docs/11 §3.3）—— 三子 Tab 的壳。
 *
 * 管理 `kind / filters / selection / batchMode`，装配工具栏、批量条与三个 Pane，
 * 并统一挂载单条编辑 / 批量设置 / 二次确认弹窗。数据与写操作全部来自
 * `useMediaLibrary`（同一内核，三 Pane 与挑选弹窗共用）。
 *
 * 三子 Tab 严格分离（音乐/视频走 `media`，图片走 `image`），**不混排**。
 * 「一键推送刷新大屏」保留为图片子 Tab 的工具栏动作（Q4）。
 */

import { useEffect, useState } from 'react';
import ConfirmDialog from './ConfirmDialog';
import { ListError, ListLoading } from './ListStates';
import { pushImageDisplay } from '@/lib/adminApi';
import MediaBatchBar from './media-lib/MediaBatchBar';
import MediaBatchModal from './media-lib/MediaBatchModal';
import MediaEditModal from './media-lib/MediaEditModal';
import ImageLibraryPane from './media-lib/ImageLibraryPane';
import MediaLibraryToolbar from './media-lib/MediaLibraryToolbar';
import MusicLibraryPane from './media-lib/MusicLibraryPane';
import VideoLibraryPane from './media-lib/VideoLibraryPane';
import { useMediaLibrary } from './media-lib/useMediaLibrary';
import type { MediaBatchPayload, MediaKind, MediaRow } from './media-lib/mediaLibraryTypes';
import type { ShowToast } from './useToast';

const KIND_TABS: Array<{ key: MediaKind; label: string }> = [
  { key: 'audio', label: '音乐' },
  { key: 'image', label: '图片' },
  { key: 'video', label: '视频' },
];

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
  const [busy, setBusy] = useState(false);
  const [pushing, setPushing] = useState(false);

  // 切换子 Tab → 退出批量、关闭弹窗，避免跨类型误操作
  useEffect(() => {
    setBatchMode(false);
    setEditing(null);
    setBatchOpen(false);
    setConfirmDelete(null);
    setConfirmBatchDelete(false);
  }, [lib.kind]);

  async function runBusy(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  const handleToggleScreen = (row: MediaRow) =>
    runBusy(async () => {
      await lib.saveBatch([row.id], { tagsMode: 'append', screenEnabled: !row.screenEnabled });
    });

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

  const handlePush = async () => {
    if (pushing) return;
    setPushing(true);
    try {
      const res = await pushImageDisplay();
      if (res.code === 200) showToast(res.msg || '已推送大屏刷新图片墙');
      else showToast(res.msg || '推送失败', 'error');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '推送失败，请重试', 'error');
    } finally {
      setPushing(false);
    }
  };

  const uploadEntries = Array.from(lib.uploads.entries());
  const isImageKind = lib.kind === 'image';

  const paneProps = {
    rows: lib.visibleRows,
    selection: lib.selection,
    batchMode,
    busy,
    onToggleSelect: lib.toggleSelect,
    onEdit: (row: MediaRow) => setEditing(row),
    onDelete: (row: MediaRow) => setConfirmDelete(row),
    onDownload: handleDownloadOne,
    onToggleScreen: handleToggleScreen,
  };

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {KIND_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => lib.setKind(tab.key)}
            className={
              'rounded-md px-4 py-1.5 text-sm transition-colors ' +
              (lib.kind === tab.key
                ? 'bg-rose-600 font-medium text-white'
                : 'border border-gray-300 text-gray-600 hover:bg-gray-100')
            }
          >
            {tab.label}
          </button>
        ))}
        {isImageKind ? (
          <button
            type="button"
            onClick={() => void handlePush()}
            disabled={pushing}
            className="ml-auto rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
          >
            {pushing ? '推送中…' : '一键推送刷新大屏'}
          </button>
        ) : null}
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
        onUpload={(files) => void lib.uploadFiles(files)}
        onToggleBatchMode={() => setBatchMode((v) => !v)}
        onCreateGroupApply={applyCreateGroup}
        onCreateTagApply={applyCreateTag}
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

      {batchOpen ? (
        <MediaBatchModal
          count={lib.selection.size}
          pool={lib.pool}
          onClose={() => setBatchOpen(false)}
          onApply={applyBatch}
        />
      ) : null}

      {confirmDelete ? (
        <ConfirmDialog
          title="确认删除"
          message={
            `确定删除「${confirmDelete.displayName}」吗？` +
            (confirmDelete.screenEnabled
              ? '该资源正在被使用（已加入大屏），删除后大屏/邀请函对应位置将不再展示。'
              : '删除后大屏轮播与已保存的邀请函槽位将不再展示该资源。')
          }
          confirmText="删除"
          danger
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() =>
            void runBusy(async () => {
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
          onConfirm={() => void doBatchDelete()}
        />
      ) : null}
    </section>
  );
}
