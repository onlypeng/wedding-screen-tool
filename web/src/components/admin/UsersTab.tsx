'use client';

/**
 * 用户 Tab（P2-08）：分页、按昵称/openid 搜索、只看封禁；封禁/解禁。
 * 封禁为破坏性操作走二次确认；解禁直接执行（docs/04 线框口径）。
 */
import { useCallback, useEffect, useState } from 'react';
import { banUser, getUserPage } from '@/lib/adminApi';
import type { PageResultDto, User } from '@/types/models';
import AvatarCell from './AvatarCell';
import ConfirmDialog from './ConfirmDialog';
import { ListEmpty, ListError, ListLoading, Pager } from './ListStates';
import type { ShowToast } from './useToast';

const PAGE_SIZE = 20;

interface UsersTabProps {
  showToast: ShowToast;
}

export default function UsersTab({ showToast }: UsersTabProps) {
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState('');
  const [keywordInput, setKeywordInput] = useState('');
  const [onlyBanned, setOnlyBanned] = useState(false);

  const [data, setData] = useState<PageResultDto<User> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [operatingId, setOperatingId] = useState<number | null>(null);
  const [confirmBan, setConfirmBan] = useState<User | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getUserPage(page, PAGE_SIZE, keyword, onlyBanned);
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
  }, [page, keyword, onlyBanned]);

  useEffect(() => {
    void load();
  }, [load]);

  const records = data?.records ?? [];

  function runSearch() {
    setKeyword(keywordInput.trim());
    setPage(1);
  }

  async function applyBan(user: User, next: boolean) {
    if (operatingId !== null) return;
    setOperatingId(user.id);
    try {
      const res = await banUser({ uid: user.id, banned: next });
      if (res.code !== 200) {
        showToast(res.msg || '操作失败', 'error');
      } else {
        showToast(res.msg || (next ? '已封禁' : '已解禁'));
        await load();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
    } finally {
      setOperatingId(null);
      setConfirmBan(null);
    }
  }

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-gray-900">
          用户
          {!loading && data && (
            <span className="ml-2 text-sm font-normal text-gray-500">共 {data.total} 人</span>
          )}
        </h2>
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
            placeholder="搜索昵称 / openid"
            className="w-56 rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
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
              checked={onlyBanned}
              onChange={(e) => {
                setOnlyBanned(e.target.checked);
                setPage(1);
              }}
              className="h-4 w-4 rounded border-gray-300"
            />
            只看已封禁
          </label>
        </div>
      </div>

      {loading && <ListLoading rows={5} />}
      {!loading && error && <ListError message={error} onRetry={() => void load()} />}
      {!loading && !error && records.length === 0 && (
        <ListEmpty text={keyword ? `没有匹配「${keyword}」的用户。` : '暂无用户。'} />
      )}

      {!loading && !error && records.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-gray-200 bg-white">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-gray-100 text-xs text-gray-500">
              <tr>
                <th className="px-3 py-2">#</th>
                <th className="px-3 py-2">用户</th>
                <th className="px-3 py-2">openid</th>
                <th className="px-3 py-2">地区</th>
                <th className="px-3 py-2">状态</th>
                <th className="px-3 py-2">操作</th>
              </tr>
            </thead>
            <tbody>
              {records.map((u) => {
                const banned = u.ban === true;
                return (
                  <tr key={u.id} className="border-b border-gray-50 last:border-0">
                    <td className="px-3 py-2 text-gray-400">{u.id}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <AvatarCell uid={u.id} src={u.avatarUrl} name={u.nickName} />
                        <span className="min-w-0 truncate text-gray-900">{u.nickName || '（无昵称）'}</span>
                      </div>
                    </td>
                    <td className="px-3 py-2 font-mono text-xs text-gray-500">
                      {(u.openid || '').slice(0, 16)}
                      {u.openid && u.openid.length > 16 ? '…' : ''}
                    </td>
                    <td className="px-3 py-2 text-gray-500">
                      {[u.province, u.city].filter(Boolean).join(' ') || '—'}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={
                          'rounded-full px-2 py-0.5 text-xs ' +
                          (banned ? 'bg-red-50 text-red-700' : 'bg-emerald-50 text-emerald-700')
                        }
                      >
                        {banned ? '已封禁' : '正常'}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <button
                        type="button"
                        disabled={operatingId !== null}
                        onClick={() => (banned ? void applyBan(u, false) : setConfirmBan(u))}
                        className={
                          'rounded border px-2 py-0.5 text-xs transition-colors disabled:opacity-50 ' +
                          (banned
                            ? 'border-emerald-300 text-emerald-600 hover:bg-emerald-50'
                            : 'border-red-300 text-red-600 hover:bg-red-50')
                        }
                      >
                        {banned ? '解禁' : '封禁'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {!loading && !error && data && data.total > 0 && (
        <Pager page={data.pageNum} pages={data.pages} total={data.total} unit="人" loading={loading} onChange={setPage} />
      )}

      {confirmBan && (
        <ConfirmDialog
          title="确认封禁"
          message={`确定封禁「${confirmBan.nickName || '该用户'}」吗？封禁后其无法再发送弹幕。`}
          confirmText="封禁"
          danger
          onCancel={() => setConfirmBan(null)}
          onConfirm={() => applyBan(confirmBan, true)}
        />
      )}
    </section>
  );
}
