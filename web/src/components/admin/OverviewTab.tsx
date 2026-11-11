'use client';

/** 概览 Tab（P2-01）：8 张统计卡片 + 当前活动摘要 + 数据备份；进 Tab 自动加载，支持手动刷新 */
import { useCallback, useEffect, useState } from 'react';
import {
  backupDatabase,
  formatDateTime,
  getActivityList,
  getOverview,
  listDbBackups,
} from '@/lib/adminApi';
import type { ActivityAdminDto, AdminOverviewDto, DbBackupVo } from '@/types/models';
import { ListError, ListLoading } from './ListStates';
import type { ShowToast } from './useToast';

interface OverviewTabProps {
  showToast: ShowToast;
}

type Tone = 'blue' | 'rose' | 'green' | 'gold' | 'warn';

/** 8 项指标：key 与后端 AdminOverviewDto 字段一一对应 */
const CARDS: Array<{ key: keyof AdminOverviewDto; label: string; icon: string; tone: Tone }> = [
  { key: 'activityCount', label: '活动数', icon: '🎯', tone: 'blue' },
  { key: 'joinCount', label: '参与人次', icon: '🙋', tone: 'blue' },
  { key: 'winCount', label: '中奖记录', icon: '🏆', tone: 'rose' },
  { key: 'gotCount', label: '已核销领奖', icon: '✅', tone: 'green' },
  { key: 'bulletCount', label: '弹幕条数', icon: '💬', tone: 'gold' },
  { key: 'imageCount', label: '图片张数', icon: '🖼️', tone: 'gold' },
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

export default function OverviewTab({ showToast }: OverviewTabProps) {
  const [data, setData] = useState<AdminOverviewDto | null>(null);
  const [activities, setActivities] = useState<ActivityAdminDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 数据备份：最近备份列表 + 备份中状态 */
  const [backups, setBackups] = useState<DbBackupVo[]>([]);
  const [backupBusy, setBackupBusy] = useState(false);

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

  const loadBackups = useCallback(async () => {
    const res = await listDbBackups();
    if (res.code === 200) setBackups(res.data ?? []);
  }, []);

  const doBackup = useCallback(async () => {
    setBackupBusy(true);
    try {
      const res = await backupDatabase();
      if (res.code !== 200 || !res.data) {
        showToast(res.msg || '备份失败，请稍后重试', 'error');
        return;
      }
      const vo = res.data;
      if (vo.kind === 'unsupported') {
        showToast('当前是 MySQL 数据源：请用数据库自有备份（mysqldump 等），平台不代劳', 'error');
        return;
      }
      if (vo.kind === 'failed') {
        showToast('备份失败：请查看服务端日志', 'error');
        return;
      }
      showToast(`备份完成：${vo.filename}（${formatBytes(vo.size ?? 0)}）`);
      await loadBackups();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '备份失败，请稍后重试', 'error');
    } finally {
      setBackupBusy(false);
    }
  }, [loadBackups, showToast]);

  useEffect(() => {
    void load();
    void loadBackups();
  }, [load, loadBackups]);

  const current = activities[0];

  /** 字节 → 人话（备份文件动辄几十 MB，列字节数没法看） */
  function formatBytes(n: number): string {
    if (n >= 1048576) return `${(n / 1048576).toFixed(1)}MB`;
    if (n >= 1024) return `${(n / 1024).toFixed(0)}KB`;
    return `${n}B`;
  }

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
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {CARDS.map((card) => (
              <div key={card.key} className={'rounded-lg border p-3 ' + TONE_CLASS[card.tone]}>
                <div className="flex items-center gap-1.5 text-xs text-gray-500">
                  <span aria-hidden="true">{card.icon}</span>
                  {card.label}
                </div>
                <div className="mt-1 text-2xl font-semibold text-gray-900">{data[card.key]}</div>
              </div>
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
          <div className="mt-5 rounded-md border border-gray-200 bg-white p-4" data-testid="db-backup-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-medium text-gray-900">数据备份</p>
                <p className="mt-0.5 text-xs text-gray-400">
                  sqlite 单文件库的在线一致性备份，存在服务器 <code className="rounded bg-gray-100 px-1">data/backup/</code>，自动保留最近 10 份。
                </p>
              </div>
              <button
                type="button"
                data-testid="db-backup-now"
                onClick={() => void doBackup()}
                disabled={backupBusy}
                className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
              >
                {backupBusy ? '备份中…' : '立即备份'}
              </button>
            </div>
            {backups.length > 0 ? (
              <ul className="mt-3 divide-y divide-gray-100">
                {backups.map((b) => (
                  <li key={b.filename} className="flex items-center justify-between gap-2 py-1.5 text-xs">
                    <span className="font-mono text-gray-600">{b.filename}</span>
                    <span className="shrink-0 text-gray-400">
                      {formatBytes(b.size ?? 0)} · {formatDateTime(b.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-gray-400">还没有备份。建议婚礼前手动备一份，现场改配置前也备一份。</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
