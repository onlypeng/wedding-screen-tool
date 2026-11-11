'use client';

/**
 * 「抽奖活动」③中奖名单区（三合一重构：由原 WinnersTab 逐行搬入）。
 *
 * 变化点（仅共享状态与外壳，业务逻辑不变）：
 * - 活动列表 / 当前筛选活动改由父容器下发（props.activities / selectedId，
 *   `selectedId=null` 即「全部活动」），本区**不再**自拉活动列表、**不再**渲染活动选择器；
 * - 常显（不再折叠）：进入本页即按当前范围拉一次名单；
 * - 核销 / 撤销 / 批量标记后 `notifyWinnersChanged()` 触发跨区刷新，
 *   撤销还会 `reloadActivities()` 同步活动计数。
 *
 * 保留：关键词与「只看待领取」本地筛选、分页大小（10）、CSV 导出（带 Authorization）、
 * 撤销二次确认、401 由全局处理。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  exportWinnersCsv,
  formatDateTime,
  getWinnerList,
  markWinnerGot,
  revokeWinner,
} from '@/lib/adminApi';
import type { ActivityAdminDto, PageResultDto, WinnerAdminDto } from '@/types/models';
import ConfirmDialog from '../ConfirmDialog';
import { ListEmpty, ListError, ListLoading, Pager } from '../ListStates';
import type { ShowToast } from '../useToast';

interface WinnersSectionProps {
  /** 由容器共享的活动列表 */
  activities: ActivityAdminDto[];
  /** 容器共享的当前选中活动 id；null 表示「全部活动」 */
  selectedId: number | null;
  /** 通知容器重新拉取活动列表（撤销后活动计数变化） */
  reloadActivities: () => Promise<void>;
  /** 中奖数据版本号：变化即触发本区刷新（跨区联动） */
  winnersVersion: number;
  /** 通知其它区「中奖数据已变更」 */
  notifyWinnersChanged: () => void;
  showToast: ShowToast;
}

const PAGE_SIZE = 10;

export default function WinnersSection({
  activities,
  selectedId,
  reloadActivities,
  winnersVersion,
  notifyWinnersChanged,
  showToast,
}: WinnersSectionProps) {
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

  const loadWinners = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getWinnerList(selectedId, page, PAGE_SIZE);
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
  }, [selectedId, page]);

  // 记录上一次用于加载的 selectedId，用于识别「切换活动」这一事件。
  const lastSelectedIdRef = useRef<number | null>(selectedId);

  // 加载中奖列表。
  //
  // 关键：切换活动（含「全部活动」）时要回到第 1 页，但这里**不能**让页码复位与数据加载
  // 成为两个彼此独立的 effect —— 否则切换时加载 effect 会先带着旧页码发一次请求
  // （stale page），随后页码复位又发一次，实测产生 2 次 `win/list` 请求。
  // 用 ref 守卫把它放回同一处：
  //   - 若检测到 selectedId 变化且当前不在第 1 页：先 `setPage(1)` 并**直接 return，
  //     本次不发请求**，等下一次渲染 page===1 时再发唯一一次请求；
  //   - 其余情形（首次挂载、同活动下的翻页 / winnersVersion 变更）照常加载。
  useEffect(() => {
    if (selectedId !== lastSelectedIdRef.current) {
      lastSelectedIdRef.current = selectedId;
      if (page !== 1) {
        setPage(1);
        return; // 页码尚未复位，跳过本次请求
      }
    }
    void loadWinners();
  }, [loadWinners, winnersVersion, selectedId, page]);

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

  async function toggleGot(winner: WinnerAdminDto, next: boolean) {
    if (pendingIds.has(winner.id)) return;
    setPendingIds((prev) => new Set(prev).add(winner.id));
    try {
      const res = await markWinnerGot(winner.id, next);
      if (res.code !== 200) {
        showToast(res.msg || '设置失败', 'error');
      } else {
        showToast(res.msg || (next ? '已标记为已领取' : '已取消领取标记'));
        notifyWinnersChanged();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '设置失败，请重试', 'error');
    } finally {
      setPendingIds((prev) => {
        const nextSet = new Set(prev);
        nextSet.delete(winner.id);
        return nextSet;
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
      notifyWinnersChanged();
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
        await reloadActivities();
        notifyWinnersChanged();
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
      const name = await exportWinnersCsv(selectedId);
      showToast(`已开始下载「${name}」`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出失败，请重试', 'error');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-gray-500">
          {selectedId === null
            ? '范围：全部活动'
            : `范围：${activities.find((a) => a.id === selectedId)?.activityName ?? '当前活动'}`}
        </span>
        <button
          type="button"
          disabled={exporting}
          onClick={() => void handleExport()}
          className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
        >
          {exporting ? '导出中…' : '导出 CSV'}
        </button>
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
              /*
               * 窄屏（手机）下这行会挤：头像 40 + 姓名 + 状态 + 两个按钮，名字和 openid 被压成
               * 「李娜…」「2026-09…」。改成可换行 + 右组整块下沉：桌面仍是「左信息 / 右操作」一行，
               * 手机把状态与按钮整体换到第二行并靠右，姓名和时间就能完整显示。
               */
              className={
                'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border bg-white p-3 ' +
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
              <div className="min-w-[9rem] flex-1">
                <p className="truncate text-sm font-medium text-gray-900">
                  {w.userName || '（无昵称）'}
                  <span className="ml-2 text-xs font-normal text-gray-500">{w.prizeName}</span>
                </p>
                <p className="truncate text-xs text-gray-400">
                  {formatDateTime(w.date)} · {w.openid}
                </p>
              </div>
              <div className="ml-auto flex shrink-0 items-center gap-2">
                <span
                  className={
                    'rounded-full px-2 py-0.5 text-xs ' +
                    (w.isGet ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700')
                  }
                >
                  {w.isGet ? '已领取' : '待领取'}
                </span>
                <div className="flex gap-1.5">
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
          onConfirm={() => handleRevoke(confirmRevoke)}
        />
      )}
    </div>
  );
}
