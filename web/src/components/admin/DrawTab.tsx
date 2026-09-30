'use client';

/**
 * 开奖 Tab（P2-03）：活动选择 → 手动开奖 / 重新开奖（清空重抽）/ 重置（可选清参与记录）。
 * 全部高危操作走 ConfirmDialog 二次确认；开奖后同步刷新活动列表与中奖名单。
 */
import { useCallback, useEffect, useState } from 'react';
import { drawActivity, getActivityList, getWinnerList, resetActivity } from '@/lib/adminApi';
import type { ActivityAdminDto, WinnerAdminDto } from '@/types/models';
import ConfirmDialog from './ConfirmDialog';
import { ListEmpty, ListError, ListLoading } from './ListStates';
import type { ShowToast } from './useToast';

interface DrawTabProps {
  showToast: ShowToast;
}

/** 待确认的高危动作类型 */
type PendingAction = 'draw' | 'redraw' | 'reset' | 'resetAll';

const CONFIRM_TEXT: Record<PendingAction, { title: string; message: string; confirmText: string }> = {
  draw: { title: '确认开奖', message: '确定现在开奖？系统将按奖品名额随机抽取中奖者。', confirmText: '开奖' },
  redraw: {
    title: '确认重新开奖',
    message: '重新开奖会把当前中奖名单清空后重抽，确定继续？',
    confirmText: '重新开奖',
  },
  reset: {
    title: '确认重置',
    message: '重置会清空中奖名单，参与记录保留。确定？',
    confirmText: '重置',
  },
  resetAll: {
    title: '确认重置并清空参与',
    message: '重置并清空该活动全部参与记录，此操作不可恢复。确定？',
    confirmText: '重置并清空',
  },
};

export default function DrawTab({ showToast }: DrawTabProps) {
  const [activities, setActivities] = useState<ActivityAdminDto[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [winners, setWinners] = useState<WinnerAdminDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [winnersLoading, setWinnersLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [acting, setActing] = useState(false);

  const loadWinners = useCallback(async (activityId: number) => {
    setWinnersLoading(true);
    try {
      const res = await getWinnerList(activityId, 1, 200);
      setWinners(res.code === 200 ? res.data?.records ?? [] : []);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '中奖名单加载失败', 'error');
    } finally {
      setWinnersLoading(false);
    }
  }, [showToast]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getActivityList();
      if (res.code !== 200) {
        setError(res.msg || '加载失败，请稍后重试');
        return;
      }
      const list = res.data ?? [];
      setActivities(list);
      setSelectedId((cur) => {
        const next = cur !== null && list.some((a) => a.id === cur) ? cur : list[0]?.id ?? null;
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (selectedId !== null) void loadWinners(selectedId);
    else setWinners([]);
  }, [selectedId, loadWinners]);

  const current = activities.find((a) => a.id === selectedId) ?? null;

  async function perform(action: PendingAction) {
    if (!current || acting) return;
    setActing(true);
    try {
      const res =
        action === 'draw'
          ? await drawActivity(current.id, false)
          : action === 'redraw'
            ? await drawActivity(current.id, true)
            : await resetActivity(current.id, action === 'resetAll');
      if (res.code !== 200) {
        showToast(res.msg || '操作失败', 'error');
      } else {
        showToast(res.msg || '操作成功');
        await load();
        await loadWinners(current.id);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
    } finally {
      setActing(false);
      setPending(null);
    }
  }

  return (
    <section>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-gray-900">开奖</h2>
        <select
          value={selectedId ?? ''}
          onChange={(e) => setSelectedId(e.target.value ? Number(e.target.value) : null)}
          disabled={loading || activities.length === 0}
          className="w-64 rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400 disabled:bg-gray-50"
        >
          {activities.length === 0 && <option value="">（暂无活动）</option>}
          {activities.map((a) => (
            <option key={a.id} value={a.id}>
              {a.activityName}（{a.code}）
            </option>
          ))}
        </select>
      </div>

      {loading && <ListLoading rows={3} />}
      {!loading && error && <ListError message={error} onRetry={() => void load()} />}
      {!loading && !error && !current && (
        <ListEmpty text="还没有活动，请先在「活动与奖品」创建。" />
      )}

      {!loading && !error && current && (
        <>
          <div className="rounded-md border border-gray-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-sm font-semibold text-gray-900">{current.activityName}</span>
                <span
                  className={
                    'ml-2 rounded-full px-2 py-0.5 text-xs ' +
                    (current.drawn ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700')
                  }
                >
                  {current.drawn ? '已开奖' : '未开奖'}
                </span>
              </div>
              <div className="text-xs text-gray-400">
                参与 {current.joinCount} 人 · 中奖 {current.winCount} 人 · 奖品 {current.prizeCount} 项
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {!current.drawn ? (
                <button
                  type="button"
                  disabled={acting}
                  onClick={() => setPending('draw')}
                  className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
                >
                  开奖
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => setPending('redraw')}
                    className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
                  >
                    重新开奖
                  </button>
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => setPending('reset')}
                    className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
                  >
                    重置（保留参与）
                  </button>
                  <button
                    type="button"
                    disabled={acting}
                    onClick={() => setPending('resetAll')}
                    className="rounded-md border border-red-200 px-4 py-1.5 text-sm text-red-600 transition-colors hover:bg-red-50 disabled:opacity-60"
                  >
                    重置并清空参与
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="mt-5">
            <p className="mb-2 text-sm font-medium text-gray-900">
              当前中奖名单
              {!winnersLoading && (
                <span className="ml-2 text-sm font-normal text-gray-500">共 {winners.length} 人</span>
              )}
            </p>
            {winnersLoading && <ListLoading rows={3} />}
            {!winnersLoading && winners.length === 0 && (
              <ListEmpty text="暂无中奖记录。点上方「开奖」生成名单。" />
            )}
            {!winnersLoading && winners.length > 0 && (
              <ul className="space-y-2">
                {winners.map((w) => (
                  <li
                    key={w.id}
                    className="flex items-center gap-3 rounded-md border border-gray-200 bg-white p-2.5"
                  >
                    {w.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- 头像为外链 URL，无需 next/image
                      <img
                        src={w.avatarUrl}
                        alt={w.userName}
                        loading="lazy"
                        className="h-8 w-8 shrink-0 rounded-full object-cover"
                      />
                    ) : (
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs text-gray-500">
                        {(w.userName || '嘉').slice(0, 1)}
                      </span>
                    )}
                    <span className="min-w-0 flex-1 truncate text-sm text-gray-900">
                      {w.userName || '（无昵称）'}
                    </span>
                    <span className="shrink-0 text-xs text-gray-500">{w.prizeName}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}

      {pending && (
        <ConfirmDialog
          title={CONFIRM_TEXT[pending].title}
          message={CONFIRM_TEXT[pending].message}
          confirmText={CONFIRM_TEXT[pending].confirmText}
          danger
          onCancel={() => setPending(null)}
          onConfirm={() => void perform(pending)}
        />
      )}
    </section>
  );
}
