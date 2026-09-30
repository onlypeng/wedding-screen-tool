'use client';

/**
 * 大屏控制 Tab（docs/08 §7，SC1-FE-1~4 + SC2-FE + SC3-FE）。
 *
 * 职责：
 *   ① 状态源 —— {@link useScreenConsole}：WS code 20 为主 + 轮询降级（§1.3 / §10 R6）；
 *   ② 配置源 —— `GET /admin/api/setting/public` → `config.screen`，经
 *      {@link patchScreenCfg} 打补丁（默认 300ms 防抖，`immediate` 立即下发）；
 *   ③ 页头快捷 —— ⟳刷新状态 / 📋复制大屏地址 / 📦缓存大屏资源 / 🧹清理缓存 / 🔒大屏密码；
 *   ④ 网格（6 张真实卡）—— 预览 → 现场快捷 → 环节编排 → 图片 → 音乐 → 视频。
 *
 * 组装 {@link ConsoleCtx} 下发各卡片，避免每张卡片各带一长串 props。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getSiteSetting,
  screenCacheClear,
  screenCacheSync,
} from '@/lib/adminApi';
import { patchScreenCfg, type ScreenCfgPatch } from '@/lib/screenConsole';
import { clearLocalCache } from '@/lib/screenCache';
import ConfirmDialog from './ConfirmDialog';
import { ListError, ListLoading } from './ListStates';
import type { ShowToast } from './useToast';
import type { PublicScreen, ScreenCacheProgress } from '@/types/models';
import { useScreenConsole } from './screen/useScreenConsole';
import ScreenConsoleGrid from './screen/ScreenConsoleGrid';
import PreviewCard from './screen/PreviewCard';
import QuickDeckCard from './screen/QuickDeckCard';
import CueDeckCard from './screen/CueDeckCard';
import ImageConsoleCard from './screen/ImageConsoleCard';
import MusicConsoleCard from './screen/MusicConsoleCard';
import VideoConsoleCard from './screen/VideoConsoleCard';
import ScreenPasswordModal from './screen/ScreenPasswordModal';
import type { ConsoleCtx } from './screen/consoleTypes';

interface ScreenControlTabProps {
  showToast: ShowToast;
}

/** 解析 `status.cacheState`（大屏经 code 17 回报、服务端规整后的 5 字段 JSON 串） */
function parseCacheState(raw?: string): ScreenCacheProgress | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ScreenCacheProgress;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export default function ScreenControlTab({ showToast }: ScreenControlTabProps) {
  const { status, live, liveAt, photoIndex, loading, error, polling, refresh, busy, run } =
    useScreenConsole();

  const [screenCfg, setScreenCfg] = useState<PublicScreen | null>(null);
  const [cfgError, setCfgError] = useState<string | null>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [cacheBusy, setCacheBusy] = useState<'sync' | 'clear' | null>(null);
  /** 「连本机一起清理」勾选态（不持久化，与参考一致） */
  const [clearLocal, setClearLocal] = useState(false);
  /** 「清理缓存」二次确认弹层开关（F1：破坏性操作需二次确认，对齐参考 confirmDo） */
  const [confirmClear, setConfirmClear] = useState(false);

  /** 缓存同步后短时轮询状态，把大屏回报的 cacheState 进度显示出来 */
  const cachePollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopCachePoll = useCallback(() => {
    if (cachePollRef.current) {
      clearInterval(cachePollRef.current);
      cachePollRef.current = null;
    }
  }, []);
  const startCachePoll = useCallback(() => {
    stopCachePoll();
    let ticks = 0;
    cachePollRef.current = setInterval(() => {
      ticks += 1;
      void refresh();
      if (ticks >= 20) stopCachePoll();
    }, 1000);
  }, [refresh, stopCachePoll]);
  useEffect(() => () => stopCachePoll(), [stopCachePoll]);

  const loadCfg = useCallback(async () => {
    try {
      const res = await getSiteSetting();
      if (res.code === 200 && res.data?.config?.screen) {
        setScreenCfg(res.data.config.screen);
        setCfgError(null);
      } else {
        setCfgError(res.msg || '加载展示配置失败');
      }
    } catch (err) {
      setCfgError(err instanceof Error ? err.message : '加载展示配置失败，请稍后重试');
    }
  }, []);

  useEffect(() => {
    void loadCfg();
  }, [loadCfg]);

  /** 下发 `screen` 段补丁并回填生效配置 */
  const applyPatch = useCallback(async (patch: ScreenCfgPatch, immediate = false) => {
    const res = await patchScreenCfg(patch, immediate);
    if (!res) return;
    if (res.code === 200 && res.data?.config?.screen) {
      setScreenCfg(res.data.config.screen);
      return;
    }
    throw new Error(res.msg || '保存配置失败');
  }, []);

  const doRefresh = useCallback(async () => {
    await refresh();
    showToast('已刷新大屏状态');
  }, [refresh, showToast]);

  const copyScreenUrl = useCallback(async () => {
    const url = `${window.location.origin}/screen`;
    try {
      await navigator.clipboard.writeText(url);
      showToast('大屏地址已复制到剪贴板');
    } catch {
      // 非安全上下文 / 无权限：退化为提示手抄
      showToast(`大屏地址：${url}`, 'error');
    }
  }, [showToast]);

  /** 📦 缓存大屏资源：通知在线大屏预取（code 15），随后短时轮询读进度 */
  const doCacheSync = useCallback(async () => {
    setCacheBusy('sync');
    try {
      const res = await screenCacheSync();
      if (res.code !== 200) {
        showToast(res.msg || '缓存指令下发失败', 'error');
        return;
      }
      showToast(res.msg || '已通知大屏缓存资源');
      startCachePoll();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
    } finally {
      setCacheBusy(null);
    }
  }, [showToast, startCachePoll]);

  /**
   * 🧹 清理缓存：先把在线大屏的本地资源缓存清空（code 16），再看勾选态决定是否连同本机。
   *
   * <p>本机缓存**由 {@code #cacheClearLocal} 勾选态决定**（未勾选 = 只清大屏；勾选 = 连本机一起清），
   * 与参考 {@code admin.js:7361-7371} 的 {@code #cacheClearBtn} 一致。**「预览窗让给本机、避免双倍流量」
   * 只适用于 cache-SYNC（下载），clear 路径不做此判定**——clear 只是删同一个桶、幂等零流量。
   *
   * <ul>
   *   <li>未勾选 → 只清大屏，本机不动；</li>
   *   <li>勾选 → 额外删本机这份缓存（同源同一份桶），toast 固定追加「；本机缓存已清」；
   *       不可用/失败时如实展示降级提示。</li>
   * </ul>
   *
   * 二次确认由调用处 {@link ConfirmDialog} 负责（取消则什么都不做）。
   */
  const doCacheClear = useCallback(async () => {
    const alsoLocal = clearLocal;
    setCacheBusy('clear');
    try {
      const res = await screenCacheClear();
      if (res.code !== 200) {
        showToast(res.msg || '清理指令下发失败', 'error');
        return;
      }
      const baseMsg = res.msg || '已通知大屏清理缓存';
      if (alsoLocal) {
        const localMsg = await clearLocalCache();
        // 删除成功 / 本就无缓存，都等价「已清」→ 统一对齐参考文案；降级/失败则原样展示
        const cleared = localMsg === '本机缓存已清' || localMsg === '本机无缓存（无需清理）';
        showToast(`${baseMsg}；${cleared ? '本机缓存已清' : localMsg}`);
      } else {
        showToast(baseMsg);
      }
      stopCachePoll();
      await refresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
    } finally {
      setCacheBusy(null);
    }
  }, [clearLocal, showToast, stopCachePoll, refresh]);

  const toggleMasterMute = useCallback(
    async (next: boolean) => {
      try {
        await run('masterMute', async () => {
          await applyPatch({ masterMute: next }, true);
          showToast(next ? '大屏音乐已静默' : '大屏音乐已恢复出声');
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
      }
    },
    [run, applyPatch, showToast],
  );

  const savePassword = useCallback(
    async (password: string) => {
      try {
        await run('password', async () => {
          await applyPatch({ password }, true);
          setPasswordOpen(false);
          showToast(password ? '大屏密码已更新' : '已关闭大屏密码保护');
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '保存失败，请重试', 'error');
      }
    },
    [run, applyPatch, showToast],
  );

  /** 缓存进度文案（读 status.cacheState：同步中 / 完成 / 空） */
  const cacheText = useMemo(() => {
    const p = parseCacheState(status?.cacheState);
    if (!p) return '';
    if (p.total === 0) return '空';
    if (p.caching) return `同步中 ${p.cached}/${p.total}`;
    return `完成 ${p.cached}/${p.total}`;
  }, [status?.cacheState]);

  if (loading && !status) return <ListLoading />;
  if (error && !status) return <ListError message={error} onRetry={() => void refresh()} />;
  if (cfgError && !screenCfg) return <ListError message={cfgError} onRetry={() => void loadCfg()} />;

  const ctx: ConsoleCtx = {
    status,
    live,
    liveAt,
    photoIndex,
    screenCfg,
    busy,
    run,
    refresh,
    applyPatch,
    showToast,
  };

  return (
    <section className="flex flex-col gap-4" data-testid="screen-control-tab">
      {/* 页头快捷 */}
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-2 text-base font-semibold text-gray-900">大屏控制台</h2>
        <button
          type="button"
          onClick={() => void doRefresh()}
          className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100"
        >
          ⟳ 刷新状态
        </button>
        <button
          type="button"
          onClick={() => void copyScreenUrl()}
          className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100"
        >
          📋 复制大屏地址
        </button>
        <button
          type="button"
          onClick={() => void doCacheSync()}
          disabled={cacheBusy === 'sync'}
          title="通知在线大屏把照片墙 / 音乐 / 视频等资源预取进浏览器缓存（幂等，只补差额）"
          className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
          data-testid="cache-sync-btn"
        >
          📦 缓存大屏资源
        </button>
        <button
          type="button"
          onClick={() => setConfirmClear(true)}
          disabled={cacheBusy === 'clear'}
          title="清空所有在线大屏的本地资源缓存"
          className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
          data-testid="cache-clear-btn"
        >
          🧹 清理缓存
        </button>
        <label
          className="flex items-center gap-1.5 text-sm text-gray-600"
          title="清单按「大屏专用库 + 当前歌单 + 环节绑定资源」取；本机与大屏同源、缓存是同一份"
        >
          <input
            type="checkbox"
            checked={clearLocal}
            onChange={(event) => setClearLocal(event.target.checked)}
            data-testid="cache-clear-local"
          />
          连本机一起清理
        </label>
        {cacheText ? (
          <span
            className={
              'rounded-full px-2 py-1 text-xs ' +
              (cacheText.startsWith('同步中')
                ? 'bg-amber-100 text-amber-700'
                : 'bg-emerald-100 text-emerald-700')
            }
            data-testid="cache-state"
          >
            {cacheText}
          </span>
        ) : null}
        <button
          type="button"
          onClick={() => setPasswordOpen(true)}
          className={
            'rounded-md border px-3 py-1.5 text-sm transition-colors ' +
            (status?.screenPasswordSet
              ? 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
              : 'border-gray-300 text-gray-600 hover:bg-gray-100')
          }
        >
          🔒 大屏密码{status?.screenPasswordSet ? ' · 已启用' : ''}
        </button>
        <span className="ml-auto text-xs text-gray-400">
          {polling ? '实时通道异常 · 5s 轮询中' : '实时通道正常'}
        </span>
      </div>

      {/* 3 列卡片网格：预览 → 现场快捷 → 环节编排 → 图片 → 音乐 → 视频 */}
      <ScreenConsoleGrid>
        <PreviewCard
          status={status}
          polling={polling}
          photoIndex={photoIndex}
          masterMute={Boolean(screenCfg?.masterMute)}
          onToggleMasterMute={(next) => void toggleMasterMute(next)}
          busy={busy === 'masterMute'}
        />
        <QuickDeckCard ctx={ctx} />
        <CueDeckCard ctx={ctx} />
        <ImageConsoleCard ctx={ctx} />
        <MusicConsoleCard ctx={ctx} />
        <VideoConsoleCard ctx={ctx} />
      </ScreenConsoleGrid>

      {passwordOpen ? (
        <ScreenPasswordModal
          status={status}
          busy={busy === 'password'}
          onClose={() => setPasswordOpen(false)}
          onSave={(pwd) => void savePassword(pwd)}
        />
      ) : null}

      {/* 🧹 清理缓存二次确认（文案严格对齐参考 admin.js 的 #cacheClearBtn） */}
      {confirmClear ? (
        <ConfirmDialog
          title="清理缓存"
          message={
            clearLocal
              ? '清理所有大屏的本地缓存资源，并连本机（管理台浏览器）一起清理？清理后大屏回到在线播放。'
              : '清理所有大屏的本地缓存资源？清理后大屏回到在线播放。'
          }
          confirmText="清理"
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => {
            setConfirmClear(false);
            void doCacheClear();
          }}
        />
      ) : null}
    </section>
  );
}
