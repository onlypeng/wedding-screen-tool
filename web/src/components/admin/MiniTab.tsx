'use client';

/**
 * 小程序 Tab：**本场所有「宾客用手机参与」的东西都收在这一页**。
 *
 * <p>为什么把抽奖活动 / 弹幕管理 / 用户三个入口从左侧导航收进来：它们在概念上
 * 都是<b>小程序的产物</b> —— 抽奖在小程序里抽、弹幕由小程序发出、用户就是小程序
 * 登录进来的宾客。此前四者平铺在左导航，现场要办一件「跟宾客有关」的事得在
 * 四条入口之间横跳；收成一个入口、页内用子导航切换，左导航就只剩
 * 「婚礼现场（媒体库 / 邀请函 / 大屏控制 / 互动游戏）」与「小程序」两条主线。
 *
 * <p><b>子导航而不是一页堆四块：</b>抽奖要开奖、弹幕要审核、用户要封禁，
 * 四块内容各自带表格与操作按钮，纵向堆在一起会变成一屏半的长页，
 * 现场「翻找 + 滚动」比「点一下切页」慢得多。
 *
 * <p>子页按需挂载（切走即卸载）：三个列表页各自轮询 / 带分页状态，
 * 常驻会把不在看的那个的请求也一起发出去。
 */
import { useState } from 'react';
import ActivityTab from './activity/ActivityTab';
import BulletsTab from './BulletsTab';
import MiniConfigPanel from './MiniConfigPanel';
import UsersTab from './UsersTab';
import type { ShowToast } from './useToast';

interface MiniTabProps {
  showToast: ShowToast;
}

type MiniSub = 'config' | 'activity' | 'bullets' | 'users';

interface SubDef {
  key: MiniSub;
  label: string;
  /** 窄屏下子导航换行时仍要能看出每个入口是干什么的，故每项带一句极短说明 */
  hint: string;
}

const SUBS: SubDef[] = [
  { key: 'config', label: '功能开关', hint: '玩法开关与小程序页文案' },
  { key: 'activity', label: '抽奖活动', hint: '奖品、开奖与中奖名单' },
  { key: 'bullets', label: '弹幕管理', hint: '宾客发的弹幕，可隐藏' },
  { key: 'users', label: '用户', hint: '登录进来的宾客，可封禁' },
];

export default function MiniTab({ showToast }: MiniTabProps) {
  const [sub, setSub] = useState<MiniSub>('config');

  return (
    <section className="mx-auto flex w-full max-w-6xl flex-col gap-4 pb-6">
      {/*
        页头与子导航**同一行**：此前两者各占一整行，屏幕纵向被两条「通栏」切成三段，
        内容区还没开始就先掉了两屏高度。现在标题在左、子导航在右（窄屏换行），
        横向空间用起来，纵向留给真正的内容。
        ★ 2026-11-08：与「邀请函」页统一为**吸顶页头** —— 抽奖/弹幕/用户三个子页都是
        长列表，翻到表格底部想换个子页时不必先滚回顶部。
      */}
      <div className="sticky top-0 z-20 -mx-1 -mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-gray-200 bg-gray-50/95 px-1 pb-3 pt-4 backdrop-blur">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-gray-900">小程序</h2>
          <p className="mt-1 text-xs text-gray-500">
            宾客用手机参与的一切：玩法开关、抽奖、弹幕，以及登录进来的宾客本人。
          </p>
        </div>

        {/*
          子导航：与左导航、邀请函页签同一套视觉语言（激活 = 实心玫红），压到 h-9 次级尺寸。
          `inline-flex` 而不是 `flex`：宽度跟着内容走，四个入口不需要占满整行。
          ★ 2026-11-08：**不再把说明文字塞进按钮** —— 原来每个按钮是「标签 + 一句说明」，
          四个连排后变成一条长文（「功能开关 玩法开关与小程序页文案 抽奖活动 奖品、开奖与
          中奖名单 …」），既挤又难扫；说明改挂 `title`，页面标题下那段话已经解释过本页。
          `data-sub` 仍是端到端脚本的稳定落点。
        */}
        <div
          role="tablist"
          aria-label="小程序子页面"
          data-testid="mini-subnav"
          className="inline-flex flex-wrap gap-1 rounded-lg border border-gray-200 bg-white p-1"
        >
          {SUBS.map((item) => {
            const active = sub === item.key;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={active}
                data-sub={item.key}
                title={item.hint}
                onClick={() => setSub(item.key)}
                className={
                  'flex h-9 items-center rounded-md px-3.5 text-sm transition-colors ' +
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 ' +
                  (active
                    ? 'bg-rose-600 font-medium text-white'
                    : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900')
                }
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {sub === 'config' && <MiniConfigPanel showToast={showToast} />}
      {sub === 'activity' && <ActivityTab showToast={showToast} />}
      {sub === 'bullets' && <BulletsTab showToast={showToast} />}
      {sub === 'users' && <UsersTab showToast={showToast} />}
    </section>
  );
}
