'use client';

/**
 * 现场快捷卡（docs/08 §1.1 ② / §8.1 SC1-FE-2）。
 *
 * 四组高频操作：
 *   1. 弹幕 —— 开关（**关闭需二次确认**）/ 清空 / 恢复默认（已是默认时禁用）；
 *   2. 公告 —— 推送 / 关闭 / 位置（change 即下发）；
 *   3. 中奖 —— 同一按钮按 `winnersShowing` 换字（展示 ⇄ 关闭）+ 活动来源；
 *   4. 背景 —— 6 种动态 + 纯色取色 + 应用（`screen.background/backgroundColor` 即时下发）。
 */

import { useCallback, useEffect, useState } from 'react';
import ConfirmDialog from '../ConfirmDialog';
import {
  getActivityList,
  getWinnerList,
  screenAnnounce,
  screenBulletReset,
  screenBulletSwitch,
  screenClearBullet,
  screenShowWinners,
} from '@/lib/adminApi';
import type { WinnerPushItem } from '@/lib/adminApi';
import type { ActivityAdminDto } from '@/types/models';
import type { ConsoleCtx } from './consoleTypes';

/** 背景样式选项（docs/08 §4.1：none/stars/hearts/petals/bokeh/snow） */
const BACKGROUND_OPTIONS = [
  { value: 'stars', label: '彩色星星' },
  { value: 'hearts', label: '粉色爱心' },
  { value: 'petals', label: '樱花花瓣' },
  { value: 'bokeh', label: '暖色光斑' },
  { value: 'snow', label: '白色飘雪' },
  { value: 'none', label: '纯色背景' },
];

/** 公告快捷短语（照参考实现，只做省事输入） */
const ANNOUNCE_PHRASES = [
  '请各位亲友入座，婚礼即将开始',
  '典礼即将开始，请安静入座',
  '请新郎新娘登场',
  '请各位来宾移步合影区，拍摄全家福',
  '敬酒环节开始，请各位来宾入席',
  '婚礼圆满礼成，感谢各位的光临',
];

const POSITION_OPTIONS = [
  { value: 'bottom', label: '公告 · 底部横幅' },
  { value: 'top', label: '公告 · 顶部横幅' },
  { value: 'center', label: '公告 · 屏幕正中' },
];

interface QuickDeckCardProps {
  ctx: ConsoleCtx;
}

export default function QuickDeckCard({ ctx }: QuickDeckCardProps) {
  const { status, screenCfg, busy, run, refresh, applyPatch, showToast } = ctx;

  const [announceText, setAnnounceText] = useState('');
  const [confirmBulletOff, setConfirmBulletOff] = useState(false);
  const [activities, setActivities] = useState<ActivityAdminDto[]>([]);
  const [winnerActivity, setWinnerActivity] = useState('');
  const [bg, setBg] = useState('stars');
  const [bgColor, setBgColor] = useState('#000000');

  // 背景草稿跟随生效配置
  useEffect(() => {
    if (screenCfg) {
      setBg(screenCfg.background || 'stars');
      setBgColor(screenCfg.backgroundColor || '#000000');
    }
  }, [screenCfg]);

  useEffect(() => {
    void (async () => {
      try {
        const res = await getActivityList();
        if (res.code === 200) setActivities(res.data ?? []);
      } catch {
        // 活动列表拉取失败不影响其余操作
      }
    })();
  }, []);

  const bulletOn = status?.bulletEnabled ?? false;
  const atDefault = !!status && status.bulletEnabled === status.bulletEnabledDefault;

  // ---------------------------------------------------------------- 弹幕
  const applyBullet = useCallback(
    async (next: boolean) => {
      try {
        await run('bullet', async () => {
          const res = await screenBulletSwitch(next);
          if (res.code !== 200) {
            showToast(res.msg || '切换失败', 'error');
            return;
          }
          showToast(next ? '弹幕已开放' : '弹幕已静默');
          await refresh();
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '切换失败，请重试', 'error');
      }
      setConfirmBulletOff(false);
    },
    [run, showToast, refresh],
  );

  const clearBullet = useCallback(async () => {
    try {
      await run('clear', async () => {
        const res = await screenClearBullet();
        if (res.code !== 200) showToast(res.msg || '清屏失败', 'error');
        else showToast(res.msg || '已清空大屏弹幕');
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '清屏失败，请重试', 'error');
    }
  }, [run, showToast]);

  const resetBullet = useCallback(async () => {
    try {
      await run('bulletReset', async () => {
        const res = await screenBulletReset();
        if (res.code !== 200) showToast(res.msg || '恢复默认失败', 'error');
        else {
          showToast(res.msg || '已恢复默认');
          await refresh();
        }
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '恢复默认失败，请重试', 'error');
    }
  }, [run, showToast, refresh]);

  // ---------------------------------------------------------------- 公告
  const sendAnnounce = useCallback(
    async (close: boolean) => {
      const text = close ? '' : announceText.trim();
      if (!close && !text) {
        showToast('请先填写公告内容', 'error');
        return;
      }
      try {
        await run('announce', async () => {
          const res = await screenAnnounce(text);
          if (res.code !== 200) showToast(res.msg || '发布失败', 'error');
          else {
            showToast(close ? '已关闭公告' : '公告已发布');
            if (close) setAnnounceText('');
            await refresh();
          }
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '发布失败，请重试', 'error');
      }
    },
    [announceText, run, showToast, refresh],
  );

  const changeAnnouncePos = useCallback(
    async (position: string) => {
      try {
        await applyPatch({ announcePosition: position }, true);
        showToast('公告位置已更新');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '更新失败，请重试', 'error');
      }
    },
    [applyPatch, showToast],
  );

  // ---------------------------------------------------------------- 中奖
  const toggleWinners = useCallback(async () => {
    const showing = status?.winnersShowing ?? false;
    try {
      await run('winners', async () => {
        if (showing) {
          const res = await screenShowWinners([]);
          if (res.code !== 200) showToast(res.msg || '关闭失败', 'error');
          else {
            showToast('已关闭大屏中奖名单');
            await refresh();
          }
          return;
        }
        const activityId = winnerActivity ? Number(winnerActivity) : null;
        const listRes = await getWinnerList(activityId, 1, 200);
        if (listRes.code !== 200) {
          showToast(listRes.msg || '读取中奖名单失败', 'error');
          return;
        }
        const items: WinnerPushItem[] = (listRes.data?.records ?? []).map((w) => ({
          userName: w.userName,
          prizeName: w.prizeName,
          avatarUrl: w.avatarUrl || null,
        }));
        if (!items.length) {
          showToast('该活动暂无中奖记录，无法展示', 'error');
          return;
        }
        const pushRes = await screenShowWinners(items);
        if (pushRes.code !== 200) showToast(pushRes.msg || '展示失败', 'error');
        else {
          showToast(`已推送 ${items.length} 条中奖名单`);
          await refresh();
        }
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
    }
  }, [status, winnerActivity, run, showToast, refresh]);

  // ---------------------------------------------------------------- 背景
  const applyBackground = useCallback(async () => {
    try {
      await applyPatch(
        { background: bg, backgroundColor: bg === 'none' ? bgColor : bgColor },
        true,
      );
      showToast('背景已应用');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '应用失败，请重试', 'error');
    }
  }, [bg, bgColor, applyPatch, showToast]);

  return (
    <div className="card flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4" data-card="quick">
      <div className="flex items-center gap-2">
        <span aria-hidden="true">⚡</span>
        <h3 className="text-sm font-semibold text-gray-800">现场快捷</h3>
      </div>

      {/* 弹幕 */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-8 shrink-0 text-xs text-gray-400">弹幕</span>
        <button
          type="button"
          role="switch"
          aria-checked={bulletOn}
          disabled={busy === 'bullet'}
          onClick={() => (bulletOn ? setConfirmBulletOff(true) : void applyBullet(true))}
          className={
            'relative h-5 w-10 rounded-full transition-colors disabled:opacity-60 ' +
            (bulletOn ? 'bg-emerald-500' : 'bg-gray-300')
          }
        >
          <span
            className={
              'absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ' +
              (bulletOn ? 'left-[22px]' : 'left-0.5')
            }
          />
        </button>
        <span className="text-xs text-gray-600">{bulletOn ? '开放中' : '已静默'}</span>
        <button
          type="button"
          onClick={() => void clearBullet()}
          disabled={busy === 'clear'}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
        >
          清空弹幕
        </button>
        <button
          type="button"
          onClick={() => void resetBullet()}
          disabled={busy === 'bulletReset' || atDefault}
          title={atDefault ? '当前已是默认值' : '恢复到配置文件里的初始弹幕开关'}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          恢复默认
        </button>
      </div>

      {/* 公告 */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-8 shrink-0 text-xs text-gray-400">公告</span>
        <input
          value={announceText}
          onChange={(e) => setAnnounceText(e.target.value)}
          maxLength={120}
          placeholder="公告内容，如：请各位亲友入座"
          className="min-w-[10rem] flex-1 rounded border border-gray-300 px-2.5 py-1.5 text-sm"
        />
        <select
          value=""
          onChange={(e) => {
            if (e.target.value) setAnnounceText(e.target.value);
          }}
          className="rounded border border-gray-300 px-2 py-1.5 text-xs text-gray-600"
          title="公告快捷短语"
        >
          <option value="">快捷短语 ▾</option>
          {ANNOUNCE_PHRASES.map((p) => (
            <option key={p} value={p}>
              {p.length > 10 ? `${p.slice(0, 10)}…` : p}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void sendAnnounce(false)}
          disabled={busy === 'announce'}
          className="rounded-md bg-rose-600 px-2.5 py-1 text-xs text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
        >
          推送
        </button>
        <button
          type="button"
          onClick={() => void sendAnnounce(true)}
          disabled={busy === 'announce'}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
        >
          关闭
        </button>
        <select
          value={screenCfg?.announcePosition || 'bottom'}
          onChange={(e) => void changeAnnouncePos(e.target.value)}
          className="rounded border border-gray-300 px-2 py-1.5 text-xs text-gray-600"
          title="公告在大屏上显示的位置，改完立即生效"
        >
          {POSITION_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      {/* 中奖 */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-8 shrink-0 text-xs text-gray-400">中奖</span>
        <button
          type="button"
          onClick={() => void toggleWinners()}
          disabled={busy === 'winners'}
          className="rounded-md border border-rose-200 px-2.5 py-1 text-xs text-rose-600 transition-colors hover:bg-rose-50 disabled:opacity-60"
        >
          {status?.winnersShowing ? '🏆 关闭中奖' : '🏆 展示中奖'}
        </button>
        <select
          value={winnerActivity}
          onChange={(e) => setWinnerActivity(e.target.value)}
          className="rounded border border-gray-300 px-2 py-1.5 text-xs text-gray-600"
          title="中奖名单来源"
        >
          <option value="">全部活动</option>
          {activities.map((act) => (
            <option key={act.id} value={act.id}>
              {act.activityName}（{act.code}）
            </option>
          ))}
        </select>
      </div>

      {/* 背景 */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="w-8 shrink-0 text-xs text-gray-400">背景</span>
        <select
          value={bg}
          onChange={(e) => setBg(e.target.value)}
          className="rounded border border-gray-300 px-2 py-1.5 text-xs text-gray-600"
          title="大屏动态背景样式；选「纯色背景」后出现取色器"
        >
          {BACKGROUND_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        {bg === 'none' ? (
          <input
            type="color"
            value={bgColor}
            onChange={(e) => setBgColor(e.target.value)}
            title="点击选择纯色背景颜色"
            className="h-8 w-10 rounded border border-gray-300"
          />
        ) : null}
        <button
          type="button"
          onClick={() => void applyBackground()}
          className="rounded-md bg-rose-600 px-2.5 py-1 text-xs text-white transition-colors hover:bg-rose-700"
        >
          应用背景
        </button>
        <span className="text-xs text-gray-400">当前：{screenCfg?.background || '—'}</span>
      </div>

      {confirmBulletOff ? (
        <ConfirmDialog
          title="静默观众弹幕？"
          message="关闭后观众将无法发送弹幕，大屏上正在飘的弹幕也会立即清空。确定静默吗？"
          confirmText="静默弹幕"
          danger
          onCancel={() => setConfirmBulletOff(false)}
          onConfirm={() => void applyBullet(false)}
        />
      ) : null}
    </div>
  );
}
