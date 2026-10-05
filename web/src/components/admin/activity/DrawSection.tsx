'use client';

/**
 * 「抽奖活动」②开奖区（三合一重构：由原 DrawTab 逐行搬入）。
 *
 * 变化点（仅共享状态与外壳，业务逻辑不变）：
 * - 活动列表 / 当前选中活动改由父容器下发（props.activities / selectedId），
 *   本区**不再**自拉活动列表、**不再**渲染活动选择器；
 * - 折叠期不挂载 → `getWinnerList` 不发；展开后才拉取当前活动的中奖预览；
 * - 开奖 / 重新开奖 / 重置成功后：`reloadActivities()` 刷新活动列表，
 *   并 `notifyWinnersChanged()` 触发 ③中奖名单（若已展开）同步刷新。
 *
 * 全部高危操作走 ConfirmDialog 二次确认（文案语义不变）。
 */
import { useCallback, useEffect, useState } from 'react';
import { drawActivity, getWinnerList, resetActivity } from '@/lib/adminApi';
import type { ActivityAdminDto, WinnerAdminDto } from '@/types/models';
import ConfirmDialog from '../ConfirmDialog';
import { ListEmpty, ListError, ListLoading } from '../ListStates';
import type { ShowToast } from '../useToast';

interface DrawSectionProps {
  /** 由容器共享的活动列表 */
  activities: ActivityAdminDto[];
  /** 容器加载态 */
  loading: boolean;
  /** 容器加载错误 */
  error: string | null;
  /** 容器共享的当前选中活动 id */
  selectedId: number | null;
  /** 通知容器重新拉取活动列表 */
  reloadActivities: () => Promise<void>;
  /** 中奖数据版本号：变化即触发本区预览刷新（跨区联动） */
  winnersVersion: number;
  /** 通知 ③中奖名单等其它区「中奖数据已变更」 */
  notifyWinnersChanged: () => void;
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

export default function DrawSection({
  activities,
  loading,
  error,
  selectedId,
  reloadActivities,
  winnersVersion,
  notifyWinnersChanged,
  showToast,
}: DrawSectionProps) {
  const [winners, setWinners] = useState<WinnerAdminDto[]>([]);
  const [winnersLoading, setWinnersLoading] = useState(false);
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [acting, setActing] = useState(false);

  const loadWinners = useCallback(
    async (activityId: number) => {
      setWinnersLoading(true);
      try {
        const res = await getWinnerList(activityId, 1, 200);
        setWinners(res.code === 200 ? res.data?.records ?? [] : []);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '中奖名单加载失败', 'error');
      } finally {
        setWinnersLoading(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    if (selectedId !== null) void loadWinners(selectedId);
    else setWinners([]);
  }, [selectedId, winnersVersion, loadWinners]);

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
        await reloadActivities();
        notifyWinnersChanged();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
    } finally {
      setActing(false);
      setPending(null);
    }
  }

  return (
    <div>
      {loading && <ListLoading rows={3} />}
      {!loading && error && <ListError message={error} onRetry={() => void reloadActivities()} />}
      {!loading && !error && !current && (
        <ListEmpty text="还没有活动（或在顶部选择「全部活动」），请先在①「活动与奖品」创建 / 选择。" />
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
            <p className="mb-2 text-sm font-semibold text-gray-900">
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
          onConfirm={() => perform(pending)}
        />
      )}
    </div>
  );
}
