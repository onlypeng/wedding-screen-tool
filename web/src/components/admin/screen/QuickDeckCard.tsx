'use client';

/**
 * 现场快捷卡（docs/08 §1.1 ② / §8.1 SC1-FE-2）。
 *
 * <p>版式：**两列栅格**（标签列 2rem + 内容列 1fr），顺序按现场操作自上而下：
 *   1. 弹幕 —— 开关（**关闭需二次确认**）/ 清空 / 恢复默认（已是默认时禁用）；
 *   2. 公告 —— 位置（change 即下发）+ 快捷短语；
 *   3. 公告内容 —— 手动输入；
 *   4. 公告动作 —— 自动关闭 + 推送 / 关闭（与上面的输入框**同一列**，左边缘对齐）；
 *   5. 中奖 —— 活动来源 + 「展示 ⇄ 关闭」同一枚按钮换字；
 *   6. 背景 —— 样式（+ 纯色取色）+ 应用 + 当前生效值；
 *   7. 工具 —— 原「页头快捷」下放：⟳刷新 / 📋复制地址 / 📦缓存资源 / 🧹清理缓存（+连本机）/ 🔒密码。
 *
 * <p><b>摇一摇为什么从这里搬走了</b>：它在这里只占了「一行现场开关 + 一行轮次控制」，
 * 却要把「站点 / 现场 / 开轮模式」三层语义全挤进一个 title 里解释。现在它和大屏上的三款
 * 环节型玩法合成一张「互动控制台」卡 —— 相关操作在一处说完，本卡只留真正的一键项（弹幕 / 公告 / 中奖）。
 *
 * <p>为什么是栅格而不是「每行一个 flex + w-8 占位」：后者要靠每行自己记得写占位元素才对齐，
 * 漏一处（比如公告的「自动关闭」那行）内容就顶到最左边，整块看着参差。栅格把「内容从哪开始」
 * 变成结构约束，所有行左边缘天然一致 —— 也顺手统一了控件高度（原来 select 是 py-1.5、
 * 按钮是 py-1，同一行里高矮不齐）。
 *
 * <p>第 7 行为什么不留在页头：页头独占一条约 34px 的横向行，而这五个都是低频动作；
 * 下放后页头整条去掉，控制台自然高直接从 704 降到 618px（768p 都不用缩放就能一屏放下）。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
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

/** 背景样式选项（与 BackgroundFx 的 BACKGROUND_KINDS 对齐，二期新增 4 种） */
const BACKGROUND_OPTIONS = [
  { value: 'stars', label: '彩色星星' },
  { value: 'hearts', label: '粉色爱心' },
  { value: 'petals', label: '樱花花瓣' },
  { value: 'bokeh', label: '暖色光斑' },
  { value: 'snow', label: '白色飘雪' },
  { value: 'aurora', label: '梦幻极光' },
  { value: 'fireflies', label: '林间萤火' },
  { value: 'confetti', label: '彩带纷飞' },
  { value: 'bubbles', label: '气泡上浮' },
  // 亮界面（白天 / 户外）：整体明显更亮，且不刷白底（大屏正文是白字）
  { value: 'dawn', label: '晨曦暖光' },
  { value: 'sakuraLight', label: '浅樱日光' },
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

/** 公告「自动关闭」设置的本机记忆键（后端 `screen` 配置段没有这个字段，见下方说明） */
const AUTO_CLOSE_KEY = 'wedding-admin-announce-autoclose';

/** 自动关闭秒数的合法区间（1s ~ 10min） */
const AUTO_CLOSE_MIN = 1;
const AUTO_CLOSE_MAX = 600;

function readAutoClose(): { on: boolean; sec: number } {
  if (typeof window === 'undefined') return { on: false, sec: 15 };
  try {
    const raw = window.localStorage.getItem(AUTO_CLOSE_KEY);
    if (!raw) return { on: false, sec: 15 };
    const p = JSON.parse(raw) as { on?: boolean; sec?: number };
    const sec = Math.min(AUTO_CLOSE_MAX, Math.max(AUTO_CLOSE_MIN, Number(p?.sec) || 15));
    return { on: Boolean(p?.on), sec };
  } catch {
    return { on: false, sec: 15 };
  }
}

/** 行标签（左列） */
const LABEL_CLASS = 'text-xs text-gray-400';
/** 下拉 / 输入：统一 py-1，与按钮同高（原来下拉 py-1.5，同一行里比按钮高一点） */
const SELECT_CLASS = 'rounded border border-gray-300 px-2 py-1 text-xs text-gray-600';
/** 次要按钮 */
const BTN_CLASS =
  'rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60';
/** 主按钮 */
const BTN_PRIMARY_CLASS =
  'rounded-md bg-rose-600 px-2.5 py-1 text-xs text-white transition-colors hover:bg-rose-700 disabled:opacity-60';

interface QuickDeckCardProps {
  ctx: ConsoleCtx;
}

export default function QuickDeckCard({ ctx }: QuickDeckCardProps) {
  const { status, screenCfg, busy, run, refresh, applyPatch, showToast, tools } = ctx;

  const [announceText, setAnnounceText] = useState('');
  const [confirmBulletOff, setConfirmBulletOff] = useState(false);
  const [activities, setActivities] = useState<ActivityAdminDto[]>([]);
  const [winnerActivity, setWinnerActivity] = useState('');
  const [bg, setBg] = useState('stars');
  const [bgColor, setBgColor] = useState('#000000');

  /**
   * 公告「显示指定时长后自动关闭」。
   *
   * 为什么只存本机：后端 `SiteConfigProp.Screen` 只有 `announcePosition`，没有时长字段，
   * 加字段要改 Java 并重启现场服务；而这是「我这台机器推公告的习惯」，本来也适合记本机。
   * 代价是**倒计时活在当前页面里** —— 切走 Tab 组件会卸载，计时器随之消失
   * （真实倒计时需要后端在推公告时带 `durationSec` 自行关闭，那是另一个改动）。
   */
  const [autoClose, setAutoClose] = useState(false);
  const [autoSec, setAutoSec] = useState(15);
  const autoTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const saved = readAutoClose();
    setAutoClose(saved.on);
    setAutoSec(saved.sec);
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(AUTO_CLOSE_KEY, JSON.stringify({ on: autoClose, sec: autoSec }));
    } catch {
      // 隐私模式写不进去，不影响本次会话
    }
  }, [autoClose, autoSec]);

  const cancelAutoClose = useCallback(() => {
    if (autoTimerRef.current !== null) {
      window.clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
  }, []);

  // 卸载时清掉在途计时器，避免组件没了还在发关闭请求
  useEffect(() => () => cancelAutoClose(), [cancelAutoClose]);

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

  /** 只发一次「关闭公告」（手动关闭与定时自动关闭共用） */
  const closeAnnounce = useCallback(async () => {
    try {
      await run('announce', async () => {
        const res = await screenAnnounce('');
        if (res.code !== 200) return;
        setAnnounceText('');
        await refresh();
      });
    } catch {
      // 自动关闭失败不打扰现场（不弹错误 toast），下一次推送会重新计时
    }
  }, [run, refresh]);

  // ---------------------------------------------------------------- 公告
  const sendAnnounce = useCallback(
    async (close: boolean) => {
      const text = close ? '' : announceText.trim();
      if (!close && !text) {
        showToast('请先填写公告内容', 'error');
        return;
      }
      // 手动关闭 / 重新推送：都要作废上一次的自动关闭倒计时
      cancelAutoClose();
      try {
        await run('announce', async () => {
          const res = await screenAnnounce(text);
          if (res.code !== 200) {
            showToast(res.msg || '发布失败', 'error');
            return;
          }
          showToast(close ? '已关闭公告' : '公告已发布');
          if (close) setAnnounceText('');
          await refresh();
          if (!close && autoClose && autoSec > 0) {
            const sec = autoSec;
            autoTimerRef.current = window.setTimeout(() => {
              autoTimerRef.current = null;
              void (async () => {
                await closeAnnounce();
                showToast(`公告已自动关闭（${sec}s）`);
              })();
            }, sec * 1000);
          }
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '发布失败，请重试', 'error');
      }
    },
    [announceText, run, showToast, refresh, autoClose, autoSec, cancelAutoClose, closeAnnounce],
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
      // 背景样式与纯色底色一起下发：只发样式的话，「纯色背景」这一档永远只能用上一次的颜色
      await applyPatch({ background: bg, backgroundColor: bgColor }, true);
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

      <div className="grid grid-cols-[2rem_minmax(0,1fr)] items-center gap-x-2 gap-y-3">
        {/* 弹幕：开关 + 清空 + 恢复默认 */}
        <span className={LABEL_CLASS}>弹幕</span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={bulletOn}
            disabled={busy === 'bullet'}
            aria-label="观众弹幕开关"
            title={bulletOn ? '点击关闭观众弹幕（需二次确认）' : '点击开放观众弹幕'}
            onClick={() => (bulletOn ? setConfirmBulletOff(true) : void applyBullet(true))}
            data-testid="bullet-switch"
            data-on={bulletOn ? '1' : '0'}
            className={
              'relative h-5 w-10 shrink-0 rounded-full transition-colors disabled:opacity-60 ' +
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
          <span className="text-xs text-gray-600" data-testid="bullet-state">
            {bulletOn ? '开放中' : '已静默'}
          </span>
          <button
            type="button"
            onClick={() => void clearBullet()}
            disabled={busy === 'clear'}
            data-testid="bullet-clear"
            className={BTN_CLASS}
          >
            清空弹幕
          </button>
          <button
            type="button"
            onClick={() => void resetBullet()}
            data-testid="bullet-reset"
            disabled={busy === 'bulletReset' || atDefault}
            title={atDefault ? '当前已是默认值' : '恢复到配置文件里的初始弹幕开关'}
            className={BTN_CLASS + ' disabled:opacity-40'}
          >
            恢复默认
          </button>
        </div>

        {/* 公告：位置 + 快捷短语 */}
        <span className={LABEL_CLASS}>公告</span>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={screenCfg?.announcePosition || 'bottom'}
            onChange={(e) => void changeAnnouncePos(e.target.value)}
            className={SELECT_CLASS}
            title="公告在大屏上显示的位置，改完立即生效"
            data-testid="announce-position"
          >
            {POSITION_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <select
            value=""
            onChange={(e) => {
              if (e.target.value) setAnnounceText(e.target.value);
            }}
            className={SELECT_CLASS}
            title="公告快捷短语"
            data-testid="announce-phrase"
          >
            <option value="">快捷短语 ▾</option>
            {ANNOUNCE_PHRASES.map((p) => (
              <option key={p} value={p}>
                {p.length > 10 ? `${p.slice(0, 10)}…` : p}
              </option>
            ))}
          </select>
        </div>

        {/* 公告内容（下一行的自动关闭 / 推送 / 关闭与它同一列 → 左边缘对齐） */}
        <span aria-hidden="true" />
        <input
          value={announceText}
          onChange={(e) => setAnnounceText(e.target.value)}
          maxLength={120}
          placeholder="手动输入公告内容，如：请各位亲友入座"
          className="w-full rounded border border-gray-300 px-2.5 py-1.5 text-sm"
          data-testid="announce-input"
        />

        <span aria-hidden="true" />
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1 text-xs text-gray-500" htmlFor="announce-auto-close">
            <input
              id="announce-auto-close"
              type="checkbox"
              checked={autoClose}
              onChange={(e) => setAutoClose(e.target.checked)}
              className="rounded border-gray-300"
              data-testid="announce-autoclose"
            />
            <span className="whitespace-nowrap">自动关闭</span>
            <input
              type="number"
              min={AUTO_CLOSE_MIN}
              max={AUTO_CLOSE_MAX}
              value={autoSec}
              disabled={!autoClose}
              onChange={(e) =>
                setAutoSec(
                  Math.min(AUTO_CLOSE_MAX, Math.max(AUTO_CLOSE_MIN, Number(e.target.value) || AUTO_CLOSE_MIN)),
                )
              }
              aria-label="公告自动关闭秒数"
              title="公告推送后显示这么多秒，然后自动关闭（1~600 秒）"
              className="w-12 rounded border border-gray-300 px-1 py-0.5 text-xs text-gray-700 disabled:opacity-40"
              data-testid="announce-autoclose-sec"
            />
            <span className="whitespace-nowrap">秒</span>
          </label>
          <button
            type="button"
            onClick={() => void sendAnnounce(false)}
            disabled={busy === 'announce'}
            className={BTN_PRIMARY_CLASS}
            data-testid="announce-push"
          >
            推送
          </button>
          <button
            type="button"
            onClick={() => void sendAnnounce(true)}
            disabled={busy === 'announce'}
            className={BTN_CLASS}
            data-testid="announce-close"
          >
            关闭
          </button>
        </div>

        {/* 中奖：活动来源 + 展示/关闭 */}
        <span className={LABEL_CLASS}>中奖</span>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={winnerActivity}
            onChange={(e) => setWinnerActivity(e.target.value)}
            className={SELECT_CLASS}
            title="中奖名单来源"
            data-testid="winner-activity"
          >
            <option value="">全部活动</option>
            {activities.map((act) => (
              <option key={act.id} value={act.id}>
                {act.activityName}（{act.code}）
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => void toggleWinners()}
            disabled={busy === 'winners'}
            className="rounded-md border border-rose-200 px-2.5 py-1 text-xs text-rose-600 transition-colors hover:bg-rose-50 disabled:opacity-60"
            data-testid="winners-toggle"
          >
            {status?.winnersShowing ? '🏆 关闭中奖' : '🏆 展示中奖'}
          </button>
        </div>

        {/* 背景：样式 + 取色 + 应用 + 当前值 */}
        <span className={LABEL_CLASS}>背景</span>
        <div className="flex flex-wrap items-center gap-2">
          {/*
            「样式 + 取色 + 应用」绑成一个**不可换行**的小组：窄卡片（≈360px）里这三个
            加起来的宽度已经接近上限，若让它们各自参与换行，「应用背景」会被挤到下一行、
            与样式下拉错开。当前应用值是纯提示，允许它自己换到第二行。
          */}
          <span className="flex items-center gap-2 whitespace-nowrap">
            <select
              value={bg}
              onChange={(e) => setBg(e.target.value)}
              className={SELECT_CLASS}
              title="大屏动态背景样式；选「纯色背景」后出现取色器"
              data-testid="bg-select"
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
                className="h-7 w-9 shrink-0 rounded border border-gray-300"
              />
            ) : null}
            <button
              type="button"
              onClick={() => void applyBackground()}
              className={BTN_PRIMARY_CLASS}
              data-testid="bg-apply"
            >
              应用背景
            </button>
          </span>
          <span className="text-xs text-gray-400">
            当前应用：
            {BACKGROUND_OPTIONS.find((o) => o.value === (screenCfg?.background || 'stars'))?.label ||
              screenCfg?.background ||
              '—'}
          </span>
        </div>
      </div>

      {/*
        运维工具（原「页头快捷」下放）：刷新状态 / 复制地址 / 缓存资源 / 清理缓存 / 大屏密码。
        放在本卡底部并压成一行小按钮 —— 这些是低频动作，不值得在页头独占 34px。
        注意：它不在上面的栅格内，但 `w-8 + gap-2` 与栅格的内容列起点一致（都是 2.5rem），
        所以按钮与上面的控件仍然对齐。
      */}
      <div className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-2">
        <span className={LABEL_CLASS}>工具</span>
        <button
          type="button"
          onClick={tools.onRefresh}
          className={BTN_CLASS}
          title="重新拉取一次大屏实时状态"
          data-testid="tools-refresh"
        >
          ⟳ 刷新
        </button>
        <button
          type="button"
          onClick={tools.onCopyUrl}
          className={BTN_CLASS}
          title="把大屏地址复制到剪贴板，粘到现场机器上打开"
          data-testid="tools-copy-url"
        >
          📋 复制地址
        </button>
        <button
          type="button"
          onClick={tools.onCacheSync}
          disabled={tools.cacheBusy === 'sync'}
          className={BTN_CLASS}
          title="通知在线大屏把照片墙 / 音乐 / 视频等资源预取进浏览器缓存（幂等，只补差额）"
          data-testid="cache-sync-btn"
        >
          📦 缓存资源
        </button>
        <button
          type="button"
          onClick={tools.onRequestClear}
          disabled={tools.cacheBusy === 'clear'}
          className={BTN_CLASS}
          title="清空所有在线大屏的本地资源缓存"
          data-testid="cache-clear-btn"
        >
          🧹 清理缓存
        </button>
        <label
          className="flex items-center gap-1 text-xs text-gray-500"
          title="勾选后连同本机（管理台浏览器）那份缓存一起清"
        >
          <input
            type="checkbox"
            checked={tools.clearLocal}
            onChange={(e) => tools.setClearLocal(e.target.checked)}
            className="rounded border-gray-300"
            data-testid="cache-clear-local"
          />
          连本机
        </label>
        <button
          type="button"
          onClick={tools.onOpenPassword}
          className={
            'rounded-md border px-2.5 py-1 text-xs transition-colors ' +
            (tools.passwordSet
              ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
              : 'border-gray-300 text-gray-600 hover:bg-gray-100')
          }
          title={tools.passwordSet ? '大屏已启用访问密码，点此修改或关闭' : '给大屏加一道访问密码'}
          data-testid="tools-password"
        >
          🔒 密码{tools.passwordSet ? ' · 已启用' : ''}
        </button>
        {tools.cacheText ? (
          <span
            className={
              'rounded-full px-2 py-0.5 text-[11px] ' +
              (tools.cacheText.startsWith('同步中')
                ? 'bg-amber-100 text-amber-700'
                : 'bg-emerald-100 text-emerald-700')
            }
            data-testid="cache-state"
          >
            {tools.cacheText}
          </span>
        ) : null}
      </div>

      {confirmBulletOff ? (
        <ConfirmDialog
          title="静默观众弹幕？"
          message="关闭后观众将无法发送弹幕，大屏上正在飘的弹幕也会立即清空。确定静默吗？"
          confirmText="静默弹幕"
          danger
          onCancel={() => setConfirmBulletOff(false)}
          onConfirm={() => applyBullet(false)}
        />
      ) : null}
    </div>
  );
}
