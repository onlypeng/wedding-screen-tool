'use client';

/**
 * 概览 Tab（P2-01）。
 *
 * 两组指标 + 当前活动摘要：上排是**婚礼现场**真正会被问到的数字
 * （来多少人、墙上多少张、曲库几首），下排是互动与用户。
 * 2026-11-11 按用户要求扩充指标，并去掉「数据备份」卡（备份不是日常动作，
 * 需要时用服务器上的 data/backup 即可）。
 */
import { useCallback, useEffect, useState } from 'react';
import { formatDateTime, getActivityList, getOverview } from '@/lib/adminApi';
import type { ActivityAdminDto, AdminOverviewDto } from '@/types/models';
import { ListError, ListLoading } from './ListStates';
import type { ShowToast } from './useToast';

interface OverviewTabProps {
  showToast: ShowToast;
}

type Tone = 'blue' | 'rose' | 'green' | 'gold' | 'warn';

interface CardDef {
  key: keyof AdminOverviewDto;
  label: string;
  icon: string;
  tone: Tone;
  /** 悬停说明（这几个指标的口径不是一眼能猜到的） */
  hint?: string;
}

/** 婚礼现场：回执与素材 */
const SITE_CARDS: CardDef[] = [
  { key: 'rsvpTotal', label: '出席回执', icon: '💌', tone: 'blue', hint: '邀请函里提交的回执条数（一人一条）' },
  { key: 'rsvpPeople', label: '出席人数', icon: '👨‍👩‍👧', tone: 'green', hint: '确认出席的人数合计（订酒席看这个）' },
  { key: 'screenImageCount', label: '照片墙上墙', icon: '🖼️', tone: 'gold', hint: '标了「进大屏照片墙」的图片数' },
  { key: 'imageCount', label: '图片总数', icon: '🏞️', tone: 'gold', hint: '媒体库图片总数' },
  { key: 'musicCount', label: '曲库音乐', icon: '🎵', tone: 'blue', hint: '媒体库音乐条数' },
  { key: 'videoCount', label: '视频库', icon: '🎬', tone: 'blue', hint: '媒体库视频条数' },
];

/** 互动与用户 */
const INTERACT_CARDS: CardDef[] = [
  { key: 'activityCount', label: '活动数', icon: '🎯', tone: 'blue' },
  { key: 'joinCount', label: '参与人次', icon: '🙋', tone: 'blue' },
  { key: 'winCount', label: '中奖记录', icon: '🏆', tone: 'rose' },
  { key: 'gotCount', label: '已核销领奖', icon: '✅', tone: 'green' },
  { key: 'prizeCount', label: '奖品总数', icon: '🎁', tone: 'rose', hint: '所有活动的奖品条目之和' },
  { key: 'bulletCount', label: '弹幕条数', icon: '💬', tone: 'gold' },
  { key: 'userCount', label: '用户数', icon: '👥', tone: 'blue' },
  { key: 'bannedUserCount', label: '已封禁用户', icon: '🚫', tone: 'warn' },
];

const TONE_CLASS: Record<Tone, string> = {
  blue: 'border-blue-100 bg-blue-50',
  rose: 'border-rose-100 bg-rose-50',
  green: 'border-emerald-100 bg-emerald-50',
  gold: 'border-amber-100 bg-amber-50',
  warn: 'border-orange-100 bg-orange-50',
};

function StatCard({ card, value }: { card: CardDef; value: number }) {
  return (
    <div
      className={'rounded-lg border p-3 ' + TONE_CLASS[card.tone]}
      data-overview-card={card.key}
      title={card.hint}
    >
      <div className="flex items-center gap-1.5 text-xs text-gray-500">
        <span aria-hidden="true">{card.icon}</span>
        {card.label}
      </div>
      <div className="mt-1 text-2xl font-semibold text-gray-900">{value}</div>
    </div>
  );
}

export default function OverviewTab({ showToast }: OverviewTabProps) {
  const [data, setData] = useState<AdminOverviewDto | null>(null);
  const [activities, setActivities] = useState<ActivityAdminDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [overviewRes, activityRes] = await Promise.all([getOverview(), getActivityList()]);
      if (overviewRes.code !== 200) {
        setError(overviewRes.msg || '加载失败，请稍后重试');
        return;
      }
      setData(overviewRes.data);
      // 活动摘要失败不打断概览（只读展示）
      setActivities(activityRes.code === 200 ? activityRes.data ?? [] : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const current = activities[0];

  /** 后端多写字段、前端少读字段时不要在卡片上出现 `undefined` */
  const num = (key: keyof AdminOverviewDto): number => {
    const v = data?.[key];
    return typeof v === 'number' ? v : 0;
  };

  return (
    <section className="mx-auto max-w-5xl">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-gray-900">概览</h2>
        <button
          type="button"
          onClick={() => {
            void load();
            showToast('已刷新');
          }}
          className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100"
        >
          刷新
        </button>
      </div>

      {loading && <ListLoading rows={2} />}
      {!loading && error && <ListError message={error} onRetry={() => void load()} />}

      {!loading && !error && data && (
        <>
          <p className="mb-2 text-xs font-medium text-gray-400">婚礼现场</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {SITE_CARDS.map((card) => (
              <StatCard key={card.key} card={card} value={num(card.key)} />
            ))}
          </div>

          <p className="mb-2 mt-5 text-xs font-medium text-gray-400">互动与用户</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {INTERACT_CARDS.map((card) => (
              <StatCard key={card.key} card={card} value={num(card.key)} />
            ))}
          </div>

          <div className="mt-5 rounded-md border border-gray-200 bg-white p-4">
            <p className="text-sm font-medium text-gray-900">当前活动</p>
            {current ? (
              <div className="mt-1">
                <span className="text-sm font-medium text-gray-900">{current.activityName}</span>
                <span
                  className={
                    'ml-2 rounded-full px-2 py-0.5 text-xs ' +
                    (current.drawn
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-700')
                  }
                >
                  {current.drawn ? '已开奖' : '未开奖'}
                </span>
                <p className="mt-1 text-xs text-gray-400">
                  code：{current.code} · 开奖时间：{formatDateTime(current.activityEndDate)} · 奖品{' '}
                  {current.prizeCount} 项 · 参与 {current.joinCount} 人 · 中奖 {current.winCount} 人
                </p>
              </div>
            ) : (
              <p className="mt-1 text-sm text-gray-500">还没有活动，去「活动与奖品」新建一个。</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
