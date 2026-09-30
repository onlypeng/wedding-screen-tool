'use client';

/**
 * 后台主界面壳：顶部 Tab 条（9 Tab）+ 退出登录；内容区按当前 Tab 条件渲染
 *（非 display:none 保活，切走即释放列表内存）。
 *
 * Tab 顺序（docs/11 §3.3 统一媒体库收敛）：概览 / 活动与奖品 / 开奖 / 中奖名单 /
 * 弹幕管理 / 媒体库 / 用户 / 邀请函 / 大屏控制。旧「图片墙」「曲库」两 Tab 已合并进
 * 「媒体库」（能力不减）；旧「设置」Tab 早前已移除（弹幕开关并入大屏控制）。
 */
import { useState } from 'react';
import OverviewTab from './OverviewTab';
import ActivityPrizeTab from './ActivityPrizeTab';
import DrawTab from './DrawTab';
import WinnersTab from './WinnersTab';
import BulletsTab from './BulletsTab';
import MediaLibraryTab from './MediaLibraryTab';
import UsersTab from './UsersTab';
import InviteTab from './InviteTab';
import ScreenControlTab from './ScreenControlTab';
import Toast from './Toast';
import { useToast } from './useToast';

export type AdminTab =
  | 'overview'
  | 'activity'
  | 'draw'
  | 'winners'
  | 'bullets'
  | 'mediaLibrary'
  | 'users'
  | 'invite'
  | 'screen';

const TABS: Array<{ key: AdminTab; label: string }> = [
  { key: 'overview', label: '概览' },
  { key: 'activity', label: '活动与奖品' },
  { key: 'draw', label: '开奖' },
  { key: 'winners', label: '中奖名单' },
  { key: 'bullets', label: '弹幕管理' },
  { key: 'mediaLibrary', label: '媒体库' },
  { key: 'users', label: '用户' },
  { key: 'invite', label: '邀请函' },
  { key: 'screen', label: '大屏控制' },
];

interface AdminShellProps {
  onLogout: () => void;
}

export default function AdminShell({ onLogout }: AdminShellProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const { toasts, showToast } = useToast();

  return (
    <div className="min-h-screen bg-gray-50">
      <Toast toasts={toasts} />

      <header className="sticky top-0 z-10 border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-1 overflow-x-auto">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                aria-current={activeTab === tab.key}
                className={
                  'shrink-0 rounded-md px-3 py-1.5 text-sm transition-colors ' +
                  (activeTab === tab.key
                    ? 'bg-rose-600 font-medium text-white'
                    : 'text-gray-600 hover:bg-gray-100')
                }
              >
                {tab.label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="shrink-0 rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100"
          >
            退出登录
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6">
        {activeTab === 'overview' && <OverviewTab showToast={showToast} />}
        {activeTab === 'activity' && <ActivityPrizeTab showToast={showToast} />}
        {activeTab === 'draw' && <DrawTab showToast={showToast} />}
        {activeTab === 'winners' && <WinnersTab showToast={showToast} />}
        {activeTab === 'bullets' && <BulletsTab showToast={showToast} />}
        {activeTab === 'mediaLibrary' && <MediaLibraryTab showToast={showToast} />}
        {activeTab === 'users' && <UsersTab showToast={showToast} />}
        {activeTab === 'invite' && <InviteTab showToast={showToast} />}
        {activeTab === 'screen' && <ScreenControlTab showToast={showToast} />}
      </main>
    </div>
  );
}
