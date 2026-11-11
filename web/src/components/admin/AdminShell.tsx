'use client';

/**
 * 后台主界面壳：**左侧竖向导航**（可折叠成只显示图标的窄轨）+ 右侧内容区。
 *
 * 为什么从顶部 Tab 条改成左侧导航：
 *   ① 顶部条占的是**垂直空间** —— 现场笔记本 768p 上，光是「顶部条 + 内容区上内边距」
 *      就要吃掉约 100px，而垂直空间恰恰是控制台最缺的（要一屏放下）；
 *   ② 8 个入口横排在 1024px 宽屏上已经开始换行 / 挤在一起，竖排则完全不受入口数量影响；
 *   ③ 左侧导航是后台类产品的通用心智模型，扫视成本更低。
 *
 * 折叠：窄轨 56px 只留图标（配 hover / focus 气泡提示），宽轨 208px 图标 + 文案。
 * 折叠状态记在本机 `wedding-admin-nav-collapsed`，**只影响 md 及以上**（窄屏是抽屉，
 * 抽屉里始终显示文案，因为窄屏点开就是想看全名）。
 *
 * 无障碍：
 *   - 导航用 `<nav aria-label>` + 按钮 `aria-current="page"`；
 *   - 图标统一 `aria-hidden`（见 NavIcons），语义由按钮文案 / `aria-label` 承担；
 *   - 折叠后文案用 `md:hidden` 保留在 DOM 里（不是条件渲染）——既让读屏仍能读到完整名，
 *     也让既有的端到端脚本（按按钮文本找入口）不受折叠状态影响；
 *   - 所有可点元素 `focus-visible` 有 2px 焦点环，触控目标 ≥ 40px 高。
 *
 * Tab 顺序（2026-11-08 起 5 项）：概览 / 媒体库 / 邀请函 / 大屏控制 / 小程序。
 *
 * 「回执」已并入「邀请函」：回执就是请柬收上来的东西，跟模板/照片/地点同属一场婚礼的
 * 邀请函内容；单开一条导航会让「改请柬」和「看谁来了」分成两页。现在邀请函页顶部有
 * 一级页签「编辑与预览 / 出席回执」（`data-invite-page`）。
 *
 * 「抽奖活动」「弹幕管理」「用户」三个入口已并入「小程序」（它们都是小程序侧的产物：
 * 抽奖在小程序里抽、弹幕由小程序发、用户就是小程序登录进来的宾客），
 * 在小程序页里以**子导航**切换，见 MiniTab。
 *
 * 「互动游戏」一度单开一页，现已<u>并入大屏控制</u>，成为其中一张 **互动控制台**卡：
 * 摇一摇与三款环节型玩法都是现场环节的一部分，司仪不该为了开一局问答而在两个页面之间
 * 来回切 —— 仪式不会等他切回来。于是左导航收成「婚礼现场」与「小程序」两条主线。
 *
 * 内容区仍按当前 Tab 条件渲染（非 display:none 保活，切走即释放列表内存）。
 */
import { useCallback, useEffect, useState } from 'react';
import OverviewTab from './OverviewTab';
import MediaLibraryTab from './MediaLibraryTab';
import MiniTab from './MiniTab';
import InviteTab from './InviteTab';
import ScreenControlTab from './ScreenControlTab';
import Toast from './Toast';
import { useToast } from './useToast';
import {
  IconBrand,
  IconCollapse,
  IconExpand,
  IconInvite,
  IconLogout,
  IconMedia,
  IconMenu,
  IconMini,
  IconOverview,
  IconScreen,
} from './NavIcons';

export type AdminTab =
  | 'overview'
  | 'mediaLibrary'
  | 'invite'
  | 'screen'
  | 'mini';

interface TabDef {
  key: AdminTab;
  label: string;
  Icon: (props: { className?: string }) => JSX.Element;
}

const TABS: TabDef[] = [
  { key: 'overview', label: '概览', Icon: IconOverview },
  { key: 'mediaLibrary', label: '媒体库', Icon: IconMedia },
  // 邀请函：模板 / 照片 / 文案 / 音乐 / 地点 + **出席回执**（2026-11-08 并入，见 InviteTab 的一级页签）
  { key: 'invite', label: '邀请函', Icon: IconInvite },
  { key: 'screen', label: '大屏控制', Icon: IconScreen },
  // 小程序：本场所有「宾客用手机参与」的东西都在这里（功能开关 / 抽奖 / 弹幕 / 用户）
  { key: 'mini', label: '小程序', Icon: IconMini },
];

/** 内容区：最大宽度 + 响应式内边距（侧栏不参与，故只约束右侧内容） */
const CONTAINER_CLASS = 'mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8';

/**
 * 通栏 Tab：不吃 max-w-7xl 的居中收边。
 *
 * 大屏控制要在一屏里塞 7 张卡 + 预览，1920 屏下 7xl（1280px）会让两侧各剩
 * ~300px 纯空白——那正是「显示面积浪费」的最大一笔。这类「控制台型」页面
 * 就该顶到内容区边缘（只留少量内边距），其余内容型页面维持居中收边。
 */
const FULL_BLEED_TABS = new Set<AdminTab>(['screen']);

/** 折叠状态本机记忆键 */
const COLLAPSE_KEY = 'wedding-admin-nav-collapsed';

function readCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

interface AdminShellProps {
  onLogout: () => void;
}

export default function AdminShell({ onLogout }: AdminShellProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [collapsed, setCollapsed] = useState(false);
  /** 窄屏抽屉开关（md 及以上永远常驻，不参与） */
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { toasts, showToast } = useToast();

  // 折叠状态在 mount 后再读：SSR 首帧按展开渲染，避免水合不一致
  useEffect(() => {
    setCollapsed(readCollapsed());
  }, []);

  const toggleCollapsed = useCallback(() => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0');
      } catch {
        // 隐私模式下写不进去也不影响本次会话
      }
      return next;
    });
  }, []);

  const pick = useCallback((key: AdminTab) => {
    setActiveTab(key);
    setDrawerOpen(false);
  }, []);

  const current = TABS.find((t) => t.key === activeTab) ?? TABS[0];

  return (
    <div className="min-h-screen bg-gray-50 md:flex">
      <Toast toasts={toasts} />

      {/* 窄屏顶栏：只在大屏隐藏时才出现，高度压到 44px（原来整条 Tab 条约 55px） */}
      <div className="sticky top-0 z-20 flex h-11 items-center gap-2 border-b border-gray-200 bg-white px-3 md:hidden">
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-label="打开导航"
          aria-expanded={drawerOpen}
          className="flex h-9 w-9 items-center justify-center rounded-md text-gray-600 transition-colors hover:bg-gray-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
        >
          <IconMenu className="h-5 w-5" />
        </button>
        <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-gray-800">
          <current.Icon className="h-4 w-4 shrink-0 text-rose-600" />
          <span className="truncate">{current.label}</span>
        </span>
      </div>

      {/* 窄屏抽屉遮罩 */}
      {drawerOpen ? (
        <button
          type="button"
          aria-label="关闭导航"
          onClick={() => setDrawerOpen(false)}
          className="fixed inset-0 z-30 bg-black/30 md:hidden"
        />
      ) : null}

      <aside
        data-testid="admin-sidebar"
        data-collapsed={collapsed ? '1' : '0'}
        className={
          // 窄屏：固定定位抽屉；md 及以上：常驻在流式布局里，撑满一屏高度并 sticky
          'fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-gray-200 bg-white ' +
          'transition-transform duration-200 ease-out ' +
          (drawerOpen ? 'translate-x-0 shadow-xl' : '-translate-x-full') +
          ' md:static md:z-auto md:h-screen md:shrink-0 md:translate-x-0 md:shadow-none ' +
          'md:sticky md:top-0 md:transition-[width] ' +
          // 窄轨 60px：nav 左右各 8px 内边距 → 图标按钮正好 44×44（WCAG 触控目标下限）
          (collapsed ? 'md:w-[60px]' : 'md:w-52')
        }
      >
        {/*
          顶部区：品牌 + **折叠开关**。
          开关放顶部而不是底栏：底栏要留给「退出登录」这种低频但重要的出口，
          而折叠开关是「布局偏好」，和品牌同属「这一栏本身怎么显示」的语义，放一起更好找。
        */}
        <div className="shrink-0 border-b border-gray-100">
          <div
            className={
              'flex h-14 items-center ' +
              (collapsed ? 'md:justify-center md:px-0' : 'gap-2.5 px-4')
            }
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
              <IconBrand className="h-5 w-5" />
            </span>
            <span
              className={
                'min-w-0 leading-tight ' + (collapsed ? 'md:hidden' : '')
              }
            >
              <span className="block truncate text-sm font-semibold text-gray-900">
                婚礼大屏工具
              </span>
              <span className="block truncate text-[11px] text-gray-400">管理控制台</span>
            </span>
          </div>

          {/* 折叠开关：收起后居中、展开时靠右，图标即语义（箭头方向），文案走 aria-label */}
          <div className={'flex px-2 pb-2 ' + (collapsed ? 'justify-center' : 'justify-end')}>
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={collapsed ? '展开导航' : '收起导航'}
              aria-expanded={!collapsed}
              title={collapsed ? '展开导航' : '收起导航（只显示图标）'}
              data-testid="nav-collapse-toggle"
              className="flex h-8 w-8 items-center justify-center rounded-md text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
            >
              {collapsed ? (
                <IconExpand className="h-4 w-4" />
              ) : (
                <IconCollapse className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {/* 导航项 */}
        <nav
          className="flex flex-1 flex-col gap-1 overflow-y-auto p-2 md:overflow-visible"
          aria-label="后台导航"
        >
          {TABS.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                data-tab={tab.key}
                onClick={() => pick(tab.key)}
                aria-current={active ? 'page' : undefined}
                aria-label={tab.label}
                className={
                  'group relative flex h-11 w-full shrink-0 items-center rounded-md text-sm transition-colors ' +
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 ' +
                  (collapsed ? 'md:justify-center md:px-0' : 'gap-3 px-3') +
                  ' ' +
                  (active
                    ? 'bg-rose-600 font-medium text-white'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900')
                }
              >
                {/* 激活态左侧强调条（折叠时也保留，作为「我在哪」的锚点） */}
                {active ? (
                  <span
                    aria-hidden
                    className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r bg-white/90 md:bg-rose-600"
                  />
                ) : null}
                <tab.Icon className="h-5 w-5 shrink-0" />
                <span className={'truncate ' + (collapsed ? 'md:hidden' : '')}>
                  {tab.label}
                </span>
                {/*
                  折叠态的气泡提示：鼠标悬停 / 键盘聚焦时出现。
                  文案走 CSS `content: attr(data-label)` 而不是写进 DOM —— 否则按钮的
                  textContent 会变成「大屏控制大屏控制」，既让读屏念两遍，
                  也会打断既有端到端脚本（`button.textContent.trim() === '大屏控制'` 找入口）。
                */}
                {collapsed ? (
                  <span
                    aria-hidden
                    data-label={tab.label}
                    className="nav-tip pointer-events-none absolute left-full z-50 ml-2 hidden whitespace-nowrap rounded-md bg-gray-900 px-2 py-1 text-xs font-normal text-white shadow-lg md:group-hover:block md:group-focus-visible:block"
                  />
                ) : null}
              </button>
            );
          })}
        </nav>

        {/* 底栏：只留退出登录（折叠开关已挪到顶部品牌区下方） */}
        <div className="shrink-0 border-t border-gray-100 p-2">
          <button
            type="button"
            onClick={onLogout}
            aria-label="退出登录"
            className={
              'flex h-11 w-full items-center rounded-md text-sm text-gray-600 transition-colors ' +
              'hover:bg-gray-100 hover:text-gray-900 focus-visible:outline-none ' +
              'focus-visible:ring-2 focus-visible:ring-rose-400 ' +
              (collapsed ? 'md:justify-center md:px-0' : 'gap-3 px-3')
            }
          >
            <IconLogout className="h-5 w-5 shrink-0" />
            <span className={collapsed ? 'md:hidden' : ''}>退出登录</span>
          </button>
        </div>
      </aside>

      <main
        className={
          'min-w-0 flex-1 py-4 ' +
          (FULL_BLEED_TABS.has(activeTab) ? 'w-full px-3' : CONTAINER_CLASS)
        }
        data-full-bleed={FULL_BLEED_TABS.has(activeTab) ? '1' : '0'}
      >
        {activeTab === 'overview' && <OverviewTab showToast={showToast} />}
        {activeTab === 'mediaLibrary' && <MediaLibraryTab showToast={showToast} />}
        {activeTab === 'invite' && <InviteTab showToast={showToast} />}
        {activeTab === 'screen' && <ScreenControlTab showToast={showToast} />}
        {activeTab === 'mini' && <MiniTab showToast={showToast} />}
      </main>
    </div>
  );
}
