'use client';

/**
 * 回执管理面板（RSVP，docs/05 N6 本轮补全的读侧）。
 *
 * 数据来自邀请函 H5 的宾客提交（免注册，一人一条、重复覆盖）——
 * 管理台只读 + 导出，不提供代填代改：回执是宾客的意愿，
 * 后台改一个人的出席意向，数据就不再可信。
 *
 * 布局：汇总四卡（确认组数/到场人数/待定/缺席）+ 意向筛选 + 分页表格 + CSV 导出。
 */
import { useCallback, useEffect, useState } from 'react';
import { exportRsvpCsv, getRsvpPage, getRsvpSummary } from '@/lib/adminApi';
import type { InviteRsvpItem, InviteRsvpStat } from '@/types/models';
import { ListEmpty, ListError, ListLoading, Pager } from './ListStates';
import type { ShowToast } from './useToast';

/** 意向筛选（空 = 全部；值与后端 attend 三态一一对应） */
const ATTEND_TABS: Array<{ key: string; label: string }> = [
  { key: '', label: '全部' },
  { key: 'yes', label: '如约出席' },
  { key: 'unsure', label: '需要考虑' },
  { key: 'no', label: '遗憾错过' },
];

const ATTEND_LABEL: Record<string, string> = {
  yes: '如约出席',
  unsure: '需要考虑',
  no: '遗憾错过',
};

const ATTEND_BADGE: Record<string, string> = {
  yes: 'bg-emerald-50 text-emerald-700',
  unsure: 'bg-amber-50 text-amber-700',
  no: 'bg-gray-100 text-gray-500',
};

const PAGE_SIZE = 20;

/** 毫秒时间戳 → yyyy-MM-dd HH:mm（后端给 ts 而不是 ISO 字符串，见 InviteRsvpManageDto） */
function fmtTs(ts: number | null): string {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function RsvpPanel({ showToast }: { showToast: ShowToast }) {
  const [stat, setStat] = useState<InviteRsvpStat | null>(null);
  const [rows, setRows] = useState<InviteRsvpItem[]>([]);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [attend, setAttend] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (targetPage: number, targetAttend: string) => {
    setLoading(true);
    setError(null);
    try {
      const [statRes, pageRes] = await Promise.all([
        getRsvpSummary(),
        getRsvpPage(targetPage, PAGE_SIZE, targetAttend || undefined),
      ]);
      // 汇总失败不阻断列表（与概览页「活动摘要失败不打断」同一取舍）
      if (statRes.code === 200) setStat(statRes.data);
      if (pageRes.code !== 200) {
        setError(pageRes.msg || '加载失败，请稍后重试');
        return;
      }
      setRows(pageRes.data.records ?? []);
      setPages(pageRes.data.pages || 1);
      setTotal(pageRes.data.total || 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(1, '');
  }, [load]);

  const pickAttend = (next: string) => {
    if (next === attend) return;
    setAttend(next);
    setPage(1);
    void load(1, next);
  };

  const onExport = async () => {
    try {
      const name = await exportRsvpCsv();
      showToast(`已导出 ${name}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出失败，请稍后重试');
    }
  };

  return (
    /*
     * 2026-11-08：回执已并入「邀请函」页（一级页签），不再是独立导航页 ——
     * 宽度不再自己收 max-w-5xl（那会在页头的通栏下缩成一条窄带），交给外层卡片。
     */
    <section className="w-full" data-testid="rsvp-panel">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-gray-900">出席回执</h2>
          <p className="mt-0.5 text-xs text-gray-400">
            宾客在邀请函里提交的出席意向；改意向请让宾客自己在请柬上修改
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="rsvp-refresh"
            onClick={() => {
              void load(page, attend);
              showToast('已刷新');
            }}
            className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100"
          >
            刷新
          </button>
          <button
            type="button"
            data-testid="rsvp-export"
            onClick={() => void onExport()}
            className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700"
          >
            导出 CSV
          </button>
        </div>
      </div>

      {/* 汇总四卡：确认组数与到场人数是订酒席的依据，单独突出 */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border border-emerald-100 bg-emerald-50 p-3">
          <div className="text-xs text-gray-500">确认出席</div>
          <div className="mt-1 text-2xl font-semibold text-gray-900" data-testid="rsvp-stat-confirmed">
            {stat?.confirmed ?? '—'}
            <span className="ml-1 text-sm font-normal text-gray-500">组</span>
          </div>
        </div>
        <div className="rounded-lg border border-blue-100 bg-blue-50 p-3">
          <div className="text-xs text-gray-500">预计到场</div>
          <div className="mt-1 text-2xl font-semibold text-gray-900" data-testid="rsvp-stat-people">
            {stat?.people ?? '—'}
            <span className="ml-1 text-sm font-normal text-gray-500">人</span>
          </div>
        </div>
        <div className="rounded-lg border border-amber-100 bg-amber-50 p-3">
          <div className="text-xs text-gray-500">待定</div>
          <div className="mt-1 text-2xl font-semibold text-gray-900" data-testid="rsvp-stat-unsure">
            {stat?.unsure ?? '—'}
            <span className="ml-1 text-sm font-normal text-gray-500">组</span>
          </div>
        </div>
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
          <div className="text-xs text-gray-500">遗憾错过</div>
          <div className="mt-1 text-2xl font-semibold text-gray-900" data-testid="rsvp-stat-absent">
            {stat?.absent ?? '—'}
            <span className="ml-1 text-sm font-normal text-gray-500">组</span>
          </div>
        </div>
      </div>

      {/* 意向筛选 */}
      <div className="mt-5 flex flex-wrap items-center gap-2" role="tablist" aria-label="按出席意向筛选">
        {ATTEND_TABS.map((tab) => (
          <button
            key={tab.key || 'all'}
            type="button"
            role="tab"
            aria-selected={attend === tab.key}
            data-testid={`rsvp-filter-${tab.key || 'all'}`}
            onClick={() => pickAttend(tab.key)}
            className={
              'rounded-full border px-3 py-1 text-sm transition-colors ' +
              (attend === tab.key
                ? 'border-rose-600 bg-rose-600 text-white'
                : 'border-gray-300 text-gray-600 hover:bg-gray-100')
            }
          >
            {tab.label}
          </button>
        ))}
        <span className="ml-auto text-xs text-gray-400">共 {total} 条回执</span>
      </div>

      {loading && <div className="mt-4"><ListLoading rows={4} /></div>}
      {!loading && error && <div className="mt-4"><ListError message={error} onRetry={() => void load(page, attend)} /></div>}

      {!loading && !error && rows.length === 0 && (
        <div className="mt-4">
          <ListEmpty
            text={
              attend
                ? `没有「${ATTEND_LABEL[attend] ?? attend}」的回执，换个筛选看看`
                : '还没有宾客提交回执。请柬里提交后，这里会实时出现'
            }
          />
        </div>
      )}

      {!loading && !error && rows.length > 0 && (
        <div className="mt-4 overflow-x-auto rounded-md border border-gray-200 bg-white">
          <table className="w-full min-w-[640px] text-sm" data-testid="rsvp-table">
            <thead>
              <tr className="border-b border-gray-100 text-left text-xs text-gray-500">
                <th className="px-4 py-2 font-medium">称呼</th>
                <th className="px-4 py-2 font-medium">出席意向</th>
                <th className="px-4 py-2 font-medium">人数</th>
                <th className="px-4 py-2 font-medium">祝福</th>
                <th className="px-4 py-2 font-medium">最近修改</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-gray-50 last:border-0" data-testid="rsvp-row">
                  <td className="px-4 py-2.5 text-gray-900">{row.name?.trim() || '（未留称呼）'}</td>
                  <td className="px-4 py-2.5">
                    <span className={'rounded-full px-2 py-0.5 text-xs ' + (ATTEND_BADGE[row.attend] ?? 'bg-gray-100 text-gray-500')}>
                      {ATTEND_LABEL[row.attend] ?? row.attend}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-gray-700">
                    {row.attend === 'no' ? '—' : `${row.count ?? '—'} 人`}
                  </td>
                  <td className="max-w-[220px] truncate px-4 py-2.5 text-gray-600" title={row.note ?? ''}>
                    {row.note?.trim() || '—'}
                  </td>
                  <td className="px-4 py-2.5 text-gray-500">{fmtTs(row.updateTime)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!loading && !error && rows.length > 0 && (
        <Pager page={page} pages={pages} total={total} unit="条" loading={loading} onChange={setPage} />
      )}
    </section>
  );
}
