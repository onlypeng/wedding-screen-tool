'use client';

/**
 * 中奖名单 Tab（P2-04）：活动筛选 + 分页；标记已领取/取消、撤销单条、CSV 导出。
 * - 关键词与「只看待领取」为本地筛选（现场一边筛一边核销，点了立刻变）；
 * - 撤销走二次确认（撤销后该用户恢复「已加入未开奖」语义，可再抽）；
 * - 导出经 fetch + Blob 带 Authorization 头下载（详见 adminApi.exportWinnersCsv）。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  exportWinnersCsv,
  formatDateTime,
  getActivityList,
  getWinnerList,
  markWinnerGot,
  revokeWinner,
} from '@/lib/adminApi';
import type { ActivityAdminDto, PageResultDto, WinnerAdminDto } from '@/types/models';
import ConfirmDialog from './ConfirmDialog';
import { ListEmpty, ListError, ListLoading, Pager } from './ListStates';
import type { ShowToast } from './useToast';

interface WinnersTabProps {
  showToast: ShowToast;
}

const PAGE_SIZE = 10;

export default function WinnersTab({ showToast }: WinnersTabProps) {
  const [activities, setActivities] = useState<ActivityAdminDto[]>([]);
  const [activityId, setActivityId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PageResultDto<WinnerAdminDto> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [keyword, setKeyword] = useState('');
  const [onlyPending, setOnlyPending] = useState(false);
  const [pendingIds, setPendingIds] = useState<Set<number>>(new Set());
  const [markingAll, setMarkingAll] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState<WinnerAdminDto | null>(null);

  const loadActivities = useCallback(async () => {
    try {
      const res = await getActivityList();
      setActivities(res.code === 200 ? res.data ?? [] : []);
    } catch {
      // 活动筛选是辅助信息，失败不打断主列表
      setActivities([]);
    }
  }, []);

  const loadWinners = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getWinnerList(activityId, page, PAGE_SIZE);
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
  }, [activityId, page]);

  useEffect(() => {
    void loadActivities();
  }, [loadActivities]);

  useEffect(() => {
    void loadWinners();
  }, [loadWinners]);

  const records = useMemo(() => data?.records ?? [], [data]);

  /** 本地筛选：关键词匹配昵称/奖品，可选只看待领取 */
  const filtered = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return records.filter((w) => {
      if (onlyPending && w.isGet) return false;
      if (kw) {
        const hay = `${w.userName || ''} ${w.prizeName || ''}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }, [records, keyword, onlyPending]);

  const gotCount = records.filter((w) => w.isGet).length;
  const total = records.length;
  const pendingInFiltered = filtered.filter((w) => !w.isGet);

  function changeFilter(next: number | null) {
    setActivityId(next);
    setPage(1);
  }

  async function toggleGot(winner: WinnerAdminDto, next: boolean) {
    if (pendingIds.has(winner.id)) return;
    setPendingIds((prev) => new Set(prev).add(winner.id));
    try {
      const res = await markWinnerGot(winner.id, next);
      if (res.code !== 200) {
        showToast(res.msg || '设置失败', 'error');
      } else {
        showToast(res.msg || (next ? '已标记为已领取' : '已取消领取标记'));
        await loadWinners();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '设置失败，请重试', 'error');
    } finally {
      setPendingIds((prev) => {
        const next_ = new Set(prev);
        next_.delete(winner.id);
        return next_;
      });
    }
  }

  async function markAllPending() {
    if (markingAll || pendingInFiltered.length === 0) {
      if (pendingInFiltered.length === 0) showToast('当前筛选结果里没有待领取的记录', 'error');
      return;
    }
    setMarkingAll(true);
    let ok = 0;
    try {
      for (const w of pendingInFiltered) {
        const res = await markWinnerGot(w.id, true);
        if (res.code === 200) ok += 1;
      }
      await loadWinners();
      showToast(`已标记 ${ok} 条为已领取`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '批量标记失败，请重试', 'error');
    } finally {
      setMarkingAll(false);
    }
  }

  async function handleRevoke(winner: WinnerAdminDto) {
    try {
      const res = await revokeWinner(winner.id);
      if (res.code !== 200) {
        showToast(res.msg || '撤销失败', 'error');
      } else {
        showToast(res.msg || '已撤销');
        await Promise.all([loadWinners(), loadActivities()]);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '撤销失败，请重试', 'error');
    } finally {
      setConfirmRevoke(null);
    }
  }

  async function handleExport() {
    if (exporting) return;
    setExporting(true);
    try {
      const name = await exportWinnersCsv(activityId);
      showToast(`已开始下载「${name}」`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出失败，请重试', 'error');
    } finally {
      setExporting(false);
    }
  }

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-gray-900">中奖名单</h2>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activityId ?? ''}
            onChange={(e) => changeFilter(e.target.value ? Number(e.target.value) : null)}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400"
          >
            <option value="">全部活动</option>
            {activities.map((a) => (
              <option key={a.id} value={a.id}>
                {a.activityName}（{a.code}）
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={exporting}
            onClick={() => void handleExport()}
            className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
          >
            {exporting ? '导出中…' : '导出 CSV'}
          </button>
        </div>
      </div>

      {!loading && !error && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索昵称 / 奖品（本地筛选）"
            className="w-56 rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
          />
          <label className="flex items-center gap-1.5 text-sm text-gray-600">
            <input
              type="checkbox"
              checked={onlyPending}
              onChange={(e) => setOnlyPending(e.target.checked)}
              className="h-4 w-4 rounded border-gray-300"
            />
            只看待领取
          </label>
          <button
            type="button"
            disabled={markingAll || pendingInFiltered.length === 0}
            onClick={() => void markAllPending()}
            className="rounded-md border border-emerald-300 px-3 py-1.5 text-sm text-emerald-600 transition-colors hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {markingAll
              ? '标记中…'
              : pendingInFiltered.length
                ? `全部标记已领（${pendingInFiltered.length}）`
                : '全部标记已领'}
          </button>
          <span className="ml-auto text-sm text-gray-500">
            本页 {total} 条 · 已核销 {gotCount} · 待领取 {total - gotCount}
          </span>
        </div>
      )}

      {loading && <ListLoading rows={4} />}
      {!loading && error && <ListError message={error} onRetry={() => void loadWinners()} />}
      {!loading && !error && filtered.length === 0 && (
        <ListEmpty
          text={
            records.length === 0
              ? '暂无中奖记录。开奖后这里会出现名单。'
              : '当前筛选条件下没有记录 —— 换个关键词，或取消「只看待领取」。'
          }
        />
      )}

      {!loading && !error && filtered.length > 0 && (
        <ul className="space-y-2">
          {filtered.map((w) => (
            <li
              key={w.id}
              className={
                'flex items-center gap-3 rounded-md border bg-white p-3 ' +
                (w.isGet ? 'border-gray-200' : 'border-l-4 border-l-amber-400 border-gray-200')
              }
            >
              {w.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- 头像为外链 URL，无需 next/image
                <img
                  src={w.avatarUrl}
                  alt={w.userName}
                  loading="lazy"
                  className="h-10 w-10 shrink-0 rounded-full object-cover"
                />
              ) : (
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-gray-100 text-sm text-gray-500">
                  {(w.userName || '嘉').slice(0, 1)}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-gray-900">
                  {w.userName || '（无昵称）'}
                  <span className="ml-2 text-xs font-normal text-gray-500">{w.prizeName}</span>
                </p>
                <p className="truncate text-xs text-gray-400">
                  {formatDateTime(w.date)} · {w.openid}
                </p>
              </div>
              <span
                className={
                  'shrink-0 rounded-full px-2 py-0.5 text-xs ' +
                  (w.isGet ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700')
                }
              >
                {w.isGet ? '已领取' : '待领取'}
              </span>
              <div className="flex shrink-0 gap-1.5">
                <button
                  type="button"
                  disabled={pendingIds.has(w.id)}
                  onClick={() => void toggleGot(w, !w.isGet)}
                  className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-50"
                >
                  {w.isGet ? '取消领取' : '标记已领'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRevoke(w)}
                  className="rounded border border-red-200 px-2 py-1 text-xs text-red-600 transition-colors hover:bg-red-50"
                >
                  撤销
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {!loading && !error && data && data.total > 0 && (
        <Pager
          page={data.pageNum}
          pages={data.pages}
          total={data.total}
          unit="人"
          loading={loading}
          onChange={setPage}
        />
      )}

      {confirmRevoke && (
        <ConfirmDialog
          title="撤销中奖记录"
          message={`撤销后该中奖记录会被删除，用户恢复「已加入未开奖」语义可再次抽奖（名额需重新开奖才能回收）。确定撤销「${confirmRevoke.userName || '该用户'}」的记录？`}
          confirmText="撤销"
          danger
          onCancel={() => setConfirmRevoke(null)}
          onConfirm={() => void handleRevoke(confirmRevoke)}
        />
      )}
    </section>
  );
}
