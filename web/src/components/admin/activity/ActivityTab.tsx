'use client';

/**
 * 「抽奖活动」容器（三合一：活动与奖品 / 开奖 / 中奖名单 —— docs/11 §3.3 收敛）。
 *
 * 设计要点：
 * - **唯一对外导出**，`AdminShell` 用它替换原三个独立 Tab；
 * - **共享状态**：本容器只调用一次 `getActivityList`，把 `activities / loading / error /
 *   selectedId / onSelectActivity / reloadActivities / showToast` 下发三个 Section；
 *   三个 Section 不再各自拉活动列表、不再各自渲染活动选择器 —— 选择器全页只出现一次（本页顶部）；
 * - **折叠 + 懒加载**：默认仅展开①活动与奖品，②③折叠；`CollapsibleSection` 折叠期不渲染 children，
 *   因此折叠段的 `useEffect` 不触发，`getWinnerList` 等请求不会发出；
 * - **联动**：容器持有 `winnersVersion`，任一区变更中奖数据即 `notifyWinnersChanged()`，
 *   ①区增删改活动 / 奖品后 `reloadActivities()` 刷新活动列表；
 * - **摘要**：折叠标题的摘要只用「手头已有数据」（活动列表里的计数）渲染，绝不额外发请求。
 */
import { useCallback, useEffect, useState } from 'react';
import { getActivityList } from '@/lib/adminApi';
import type { ActivityAdminDto } from '@/types/models';
import type { ShowToast } from '../useToast';
import CollapsibleSection from './CollapsibleSection';
import ActivityPrizeSection from './ActivityPrizeSection';
import DrawSection from './DrawSection';
import WinnersSection from './WinnersSection';

interface ActivityTabProps {
  showToast: ShowToast;
}

export default function ActivityTab({ showToast }: ActivityTabProps) {
  /** 活动列表：本页只拉一次，供三个 Section 共享 */
  const [activities, setActivities] = useState<ActivityAdminDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 当前选中活动 id；null = 「全部活动」 */
  const [selectedId, setSelectedId] = useState<number | null>(null);
  /** 中奖数据版本号：任一区变更后自增，触发已展开的中奖相关区刷新 */
  const [winnersVersion, setWinnersVersion] = useState(0);

  const reloadActivities = useCallback(async () => {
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
      // 保持当前选择；若已失效则回落到第一个活动
      setSelectedId((cur) =>
        cur !== null && list.some((a) => a.id === cur) ? cur : list[0]?.id ?? null,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reloadActivities();
  }, [reloadActivities]);

  const notifyWinnersChanged = useCallback(() => {
    setWinnersVersion((v) => v + 1);
  }, []);

  const onSelectActivity = useCallback((id: number | null) => {
    setSelectedId(id);
  }, []);

  const current = activities.find((a) => a.id === selectedId) ?? null;

  // 摘要：仅用已加载的活动列表计算，不额外发请求
  const activitySummary =
    !loading && !error ? `${activities.length} 个活动` : undefined;
  const drawSummary = current
    ? `${current.activityName} · ${current.drawn ? '已开奖' : '未开奖'}`
    : !loading && !error && activities.length > 0
      ? '全部活动（请选择）'
      : undefined;
  const winnersSummary = current
    ? `${current.activityName} · 中奖 ${current.winCount} 人`
    : !loading && !error && activities.length > 0
      ? '全部活动'
      : undefined;

  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-gray-900">抽奖活动</h2>
        <label className="flex items-center gap-2 text-sm text-gray-600">
          <span className="shrink-0">当前活动</span>
          <select
            value={selectedId ?? ''}
            onChange={(e) => onSelectActivity(e.target.value ? Number(e.target.value) : null)}
            disabled={loading || activities.length === 0}
            className="w-64 max-w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400 disabled:bg-gray-50"
          >
            <option value="">全部活动</option>
            {activities.map((a) => (
              <option key={a.id} value={a.id}>
                {a.activityName}（{a.code}）
              </option>
            ))}
          </select>
        </label>
      </div>

      <CollapsibleSection index="①" title="活动与奖品" summary={activitySummary} defaultOpen>
        <ActivityPrizeSection
          activities={activities}
          loading={loading}
          error={error}
          reloadActivities={reloadActivities}
          showToast={showToast}
        />
      </CollapsibleSection>

      <CollapsibleSection index="②" title="开奖" summary={drawSummary}>
        <DrawSection
          activities={activities}
          loading={loading}
          error={error}
          selectedId={selectedId}
          reloadActivities={reloadActivities}
          winnersVersion={winnersVersion}
          notifyWinnersChanged={notifyWinnersChanged}
          showToast={showToast}
        />
      </CollapsibleSection>

      <CollapsibleSection index="③" title="中奖名单" summary={winnersSummary}>
        <WinnersSection
          activities={activities}
          selectedId={selectedId}
          reloadActivities={reloadActivities}
          winnersVersion={winnersVersion}
          notifyWinnersChanged={notifyWinnersChanged}
          showToast={showToast}
        />
      </CollapsibleSection>
    </section>
  );
}
