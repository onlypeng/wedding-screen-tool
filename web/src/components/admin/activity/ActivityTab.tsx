'use client';

/**
 * 「抽奖活动」容器（三合一：活动与奖品 / 开奖 / 中奖名单）。
 *
 * 设计要点：
 * - **唯一对外导出**，`MiniTab` 的「抽奖活动」子页用它；
 * - **共享状态**：本容器只调用一次 `getActivityList`，把 `activities / loading / error /
 *   selectedId / onSelectActivity / reloadActivities / showToast` 下发三个 Section；
 *   三个 Section 不再各自拉活动列表、不再各自渲染活动选择器 —— 选择器全页只出现一次（顶部工具条）；
 * - **三块常显，不折叠**（2026-11-09 用户要求：布局里不出现「展开 / 折叠」）：
 *   以前 ②③ 收在标题后面，页面只剩一行标题和大片空白，而且「开奖了没有 / 中奖几个人」
 *   这种关键状态被藏进要点击才能看到的地方。现在三块全部常显，只保留**不可点击**的区块标题
 *   （序号 + 标题 + 摘要），内容不用点、不用等挂载；
 * - **联动**：容器持有 `winnersVersion`，任一区变更中奖数据即 `notifyWinnersChanged()`，
 *   ①区增删改活动 / 奖品后 `reloadActivities()` 刷新活动列表；
 * - **摘要不额外发请求**：区块标题右侧的摘要只用「手头已有数据」（活动列表里的计数）渲染。
 */
import { useCallback, useEffect, useState } from 'react';
import { getActivityList } from '@/lib/adminApi';
import type { ActivityAdminDto } from '@/types/models';
import type { ShowToast } from '../useToast';
import SectionPanel from './SectionPanel';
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
  /** 中奖数据版本号：任一区变更后自增，触发中奖相关区刷新 */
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
  const activitySummary = !loading && !error ? `${activities.length} 个活动` : undefined;
  const drawSummary = current
    ? `${current.activityName} · ${current.drawn ? '已开奖' : '未开奖'} · 中奖 ${current.winCount} 人`
    : undefined;
  const winnersSummary = current
    ? `${current.activityName} · 中奖 ${current.winCount} 人`
    : '全部活动';

  return (
    <section className="flex flex-col gap-4" data-testid="activity-panel">
      {/*
        页头 h2 只留给读屏：子导航已经把「抽奖活动」高亮出来了，
        再在内容区重复一个大标题等于白占一行高度（改造前就是这样）。
      */}
      <h2 className="sr-only">抽奖活动</h2>

      {/*
        工具条：活动选择 + 规模摘要。
        「当前活动」是这一页唯一的全局开关（三个区块都跟着它变），所以放在最上面独占一行；
        右侧那串数字让「参与多少 / 中奖多少 / 几个奖品」不用滚进任何一个区块就能看到。
      */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-gray-200 bg-white px-4 py-3">
        <label className="flex flex-wrap items-center gap-2 text-sm text-gray-600">
          <span className="shrink-0 font-medium text-gray-700">当前活动</span>
          <select
            value={selectedId ?? ''}
            onChange={(e) => onSelectActivity(e.target.value ? Number(e.target.value) : null)}
            disabled={loading || activities.length === 0}
            data-activity-select="1"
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

        <p className="text-xs text-gray-500">
          {loading
            ? '正在加载活动…'
            : error
              ? '活动列表加载失败'
              : current
                ? `参与 ${current.joinCount} 人 · 中奖 ${current.winCount} 人 · 奖品 ${current.prizeCount} 项`
                : `${activities.length} 个活动`}
        </p>
      </div>

      <SectionPanel id="prize" index="①" title="活动与奖品" summary={activitySummary}>
        <ActivityPrizeSection
          activities={activities}
          loading={loading}
          error={error}
          reloadActivities={reloadActivities}
          showToast={showToast}
        />
      </SectionPanel>

      <SectionPanel id="draw" index="②" title="开奖" summary={drawSummary}>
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
      </SectionPanel>

      <SectionPanel id="winners" index="③" title="中奖名单" summary={winnersSummary}>
        <WinnersSection
          activities={activities}
          selectedId={selectedId}
          reloadActivities={reloadActivities}
          winnersVersion={winnersVersion}
          notifyWinnersChanged={notifyWinnersChanged}
          showToast={showToast}
        />
      </SectionPanel>
    </section>
  );
}
