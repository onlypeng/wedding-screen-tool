'use client';

/**
 * 弹幕管理 Tab（P2-05）：分页（总数驱动）、关键词搜索、只看未封禁、删除单条、批量清理
 * （all / banned / keyword，均二次确认）、从弹幕行直达封禁/解禁。
 * 关键词与「只看未封禁」为服务端筛选（number 驱动分页），保证总数准确。
 */
import { useCallback, useEffect, useState } from 'react';
import {
  banUser,
  clearBullets,
  deleteBullet,
  getBulletPage,
  type BulletClearScope,
} from '@/lib/adminApi';
import type { BulletPageItem, PageResultDto } from '@/types/models';
import ConfirmDialog from './ConfirmDialog';
import { ListEmpty, ListError, ListLoading, Pager } from './ListStates';
import type { ShowToast } from './useToast';

interface BulletsTabProps {
  showToast: ShowToast;
}

const SIZE_OPTIONS = [10, 20, 50];

const SCOPE_LABEL: Record<BulletClearScope, string> = {
  all: '全部弹幕',
  banned: '仅被封禁用户的弹幕',
  keyword: '内容匹配关键词的弹幕',
};

export default function BulletsTab({ showToast }: BulletsTabProps) {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(20);
  const [keyword, setKeyword] = useState('');
  const [keywordInput, setKeywordInput] = useState('');
  const [onlyNormal, setOnlyNormal] = useState(false);

  const [data, setData] = useState<PageResultDto<BulletPageItem> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [operatingId, setOperatingId] = useState<number | null>(null);
  const [confirmBan, setConfirmBan] = useState<BulletPageItem | null>(null);

  const [clearScope, setClearScope] = useState<BulletClearScope>('banned');
  const [clearKeyword, setClearKeyword] = useState('');
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getBulletPage(page, size, keyword, onlyNormal ? 1 : undefined);
      if (res.code !== 200) {
        setError(res.msg || '加载失败，请稍后重试');
        return;
      }
      setData(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, [page, size, keyword, onlyNormal]);

  useEffect(() => {
    void load();
  }, [load]);

  const records = data?.records ?? [];

  function runSearch() {
    setKeyword(keywordInput.trim());
    setPage(1);
  }

  async function applyBan(item: BulletPageItem, next: boolean) {
    if (operatingId !== null) return;
    setOperatingId(item.id);
    try {
      const res = await banUser({ bulletId: item.id, banned: next });
      if (res.code !== 200) {
        showToast(res.msg || '操作失败', 'error');
      } else {
        showToast(res.msg || (next ? `已封禁「${item.nickName}」` : `已解禁「${item.nickName}」`));
        await load();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
    } finally {
      setOperatingId(null);
      setConfirmBan(null);
    }
  }

  /** 仅「封禁」需二次确认；解禁为非破坏性操作，直接执行 */
  function handleToggleBan(item: BulletPageItem) {
    if (!item.isUserBan) setConfirmBan(item);
    else void applyBan(item, false);
  }

  async function handleDelete(item: BulletPageItem) {
    if (operatingId !== null) return;
    setOperatingId(item.id);
    try {
      const res = await deleteBullet(item.id);
      if (res.code !== 200) {
        showToast(res.msg || '删除失败', 'error');
      } else {
        showToast('已删除该条弹幕');
        await load();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败，请重试', 'error');
    } finally {
      setOperatingId(null);
    }
  }

  async function doClear() {
    if (clearing) return;
    if (clearScope === 'keyword' && !clearKeyword.trim()) {
      showToast('请先填写要清理的关键词', 'error');
      setConfirmClear(false);
      return;
    }
    setClearing(true);
    try {
      const res = await clearBullets(clearScope, clearKeyword.trim());
      if (res.code !== 200) {
        showToast(res.msg || '清理失败', 'error');
      } else {
        showToast(`已清理 ${res.data ?? 0} 条弹幕`);
        setPage(1);
        await load();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '清理失败，请重试', 'error');
    } finally {
      setClearing(false);
      setConfirmClear(false);
    }
  }

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-gray-900">弹幕管理</h2>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={keywordInput}
            onChange={(e) => setKeywordInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                runSearch();
              }
            }}
            placeholder="搜索内容 / 昵称"
            className="w-48 rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
          />
          <button
            type="button"
            onClick={runSearch}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100"
          >
            搜索
          </button>
          <label className="flex items-center gap-1.5 text-sm text-gray-600">
            <input
              type="checkbox"
              checked={onlyNormal}
              onChange={(e) => {
                setOnlyNormal(e.target.checked);
                setPage(1);
              }}
              className="h-4 w-4 rounded border-gray-300"
            />
            只看未封禁
          </label>
          <select
            value={size}
            onChange={(e) => {
              setSize(Number(e.target.value) || 20);
              setPage(1);
            }}
            className="rounded-md border border-gray-300 px-2 py-1.5 text-sm outline-none focus:border-rose-400"
          >
            {SIZE_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n} / 页
              </option>
            ))}
          </select>
        </div>
      </div>

      {loading && <ListLoading rows={5} />}
      {!loading && error && <ListError message={error} onRetry={() => void load()} />}
      {!loading && !error && records.length === 0 && (
        <ListEmpty text={keyword ? `没有匹配「${keyword}」的弹幕。` : '暂无弹幕。'} />
      )}

      {!loading && !error && records.length > 0 && (
        <ul className="space-y-2">
          {records.map((item) => (
            <li
              key={item.id}
              className={
                'flex items-center gap-3 rounded-md border bg-white p-3 transition-opacity ' +
                (item.isUserBan ? 'border-gray-100 opacity-60' : 'border-gray-200')
              }
            >
              {item.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- 头像为外链 URL，无需 next/image
                <img
                  src={item.avatarUrl}
                  alt={item.nickName}
                  loading="lazy"
                  className="h-9 w-9 shrink-0 rounded-full object-cover"
                />
              ) : (
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs text-gray-500">
                  {(item.nickName || '嘉').slice(0, 1)}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-gray-900">
                  {item.isUserBan && (
                    <span className="mr-1" aria-label="已封禁" title="已封禁">
                      ⛔
                    </span>
                  )}
                  <span className="font-medium">{item.nickName || '（无昵称）'}</span>
                  <span className="ml-2">{item.text}</span>
                </p>
                <p className="mt-0.5 text-xs text-gray-400">{item.date}</p>
              </div>
              <div className="flex shrink-0 gap-1.5">
                <button
                  type="button"
                  disabled={operatingId !== null}
                  onClick={() => handleToggleBan(item)}
                  className={
                    'rounded border px-2 py-1 text-xs transition-colors disabled:opacity-50 ' +
                    (item.isUserBan
                      ? 'border-emerald-300 text-emerald-600 hover:bg-emerald-50'
                      : 'border-red-300 text-red-600 hover:bg-red-50')
                  }
                >
                  {item.isUserBan ? '解禁' : '封禁'}
                </button>
                <button
                  type="button"
                  disabled={operatingId !== null}
                  onClick={() => void handleDelete(item)}
                  className="rounded border border-red-200 px-2 py-1 text-xs text-red-600 transition-colors hover:bg-red-50 disabled:opacity-50"
                >
                  删除
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {!loading && !error && data && data.total > 0 && (
        <Pager page={data.pageNum} pages={data.pages} total={data.total} unit="条" loading={loading} onChange={setPage} />
      )}

      <div className="mt-6 rounded-md border border-gray-200 bg-white p-4">
        <p className="text-sm font-medium text-gray-900">批量清理</p>
        <p className="mt-0.5 text-xs text-gray-400">
          清理操作不可恢复；「仅被封禁用户的弹幕」会删除所有被封禁用户发过的内容
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select
            value={clearScope}
            onChange={(e) => setClearScope(e.target.value as BulletClearScope)}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400"
          >
            <option value="banned">仅被封禁用户的弹幕</option>
            <option value="all">全部弹幕</option>
            <option value="keyword">内容匹配关键词的弹幕</option>
          </select>
          {clearScope === 'keyword' && (
            <input
              type="search"
              value={clearKeyword}
              onChange={(e) => setClearKeyword(e.target.value)}
              placeholder="要清理的关键词"
              className="w-48 rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400"
            />
          )}
          <button
            type="button"
            disabled={clearing}
            onClick={() => setConfirmClear(true)}
            className="rounded-md border border-red-300 px-4 py-1.5 text-sm text-red-600 transition-colors hover:bg-red-50 disabled:opacity-60"
          >
            {clearing ? '清理中…' : '清理'}
          </button>
        </div>
      </div>

      {confirmBan && (
        <ConfirmDialog
          title="确认封禁"
          message={`确定封禁「${confirmBan.nickName || '该用户'}」吗？封禁后其历史弹幕仍可见（带 ⛔ 标识），但无法再发送新弹幕。`}
          confirmText="封禁"
          danger
          onCancel={() => setConfirmBan(null)}
          onConfirm={() => void applyBan(confirmBan, true)}
        />
      )}

      {confirmClear && (
        <ConfirmDialog
          title="确认批量清理"
          message={
            clearScope === 'keyword'
              ? `将删除内容包含「${clearKeyword.trim()}」的全部弹幕，操作不可恢复。确定清理？`
              : `将删除${SCOPE_LABEL[clearScope]}，操作不可恢复。确定清理？`
          }
          confirmText="清理"
          danger
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => void doClear()}
        />
      )}
    </section>
  );
}
