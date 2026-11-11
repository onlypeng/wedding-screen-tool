'use client';

/**
 * 大屏控制 Tab（docs/08 §7，SC1-FE-1~4 + SC2-FE + SC3-FE）。
 *
 * 职责：
 *   ① 状态源 —— {@link useScreenConsole}：WS code 20 为主 + 轮询降级（§1.3 / §10 R6）；
 *   ② 配置源 —— `GET /admin/api/setting/public` → `config.screen`，经
 *      {@link patchScreenCfg} 打补丁（默认 300ms 防抖，`immediate` 立即下发）；
 *   ③ 运维工具 —— ⟳刷新状态 / 📋复制大屏地址 / 📦缓存大屏资源 / 🧹清理缓存 / 🔒大屏密码；
 *      **已下放到「现场快捷」卡内**（原在页头独占一行，占约 34px 垂直空间）；
 *      弹层（密码 / 清理二次确认）仍由本组件持有并渲染在缩放容器之外；
 *   ④ 网格（6 个槽位）—— 预览 → 现场快捷 → **环节编排+互动（合并卡）** → 图片 → 音乐 → 视频。
 *
 * 组装 {@link ConsoleCtx} 下发各卡片，避免每张卡片各带一长串 props。
 *
 * 布局（2026-10-27 用户拍板**恢复固定布局**；同日二次改造：去掉等比缩放 + 上 4 列）：
 *   固定网格（{@link ScreenConsoleGrid}）+ {@link CardSlot}，卡片顺序与占位固定：
 *   预览 → 现场快捷 → 环节编排 → 图片 → 音乐 → 视频 → 互动。
 *   **可调网格（拖拽换位 / 列档 / 行档 / 布局编辑模式）已整套下线**——三轮反馈下来
 *   用户要的是「稳定、不会被自己调乱」的固定版式。
 *   保留两项增强：每卡 ⤢ 弹出独立窗口（{@link ConsolePopup}）、预览关闭后收成横条。
 *
 * <h3>★ 为什么不再用 ConsoleFitScale 等比缩放（2026-10-27 用户第二次反馈）</h3>
 *   原设计把整块网格 `transform: scale(k)` 缩到一屏放下。实测 1920×1080：
 *   控制台自然高 1418px、可用高 1035px ⇒ k=0.73 ⇒ **网格实际只画到 1233px 宽，
 *   两侧各 448px 纯空白（屏宽的 36% 白白浪费）**；同时 12px 的按钮字被压成 8.8px，
 *   现场看着费劲。这就是「明明能放 4 列却只有 3 列 + 两边大空白 + 字太小」三件事
 *   的同一个根因：**缩放用的是高度预算，代价却记在宽度和字号上**。
 *
 *   现在改为：**网格按原尺寸渲染、宽度铺满内容区**，高度不够就让页面滚动
 *   （4 列 2 行后自然高 ~1000px，1080p 一屏正好，1600×900 只需滚一点点）。
 *   好处是字号恢复真实像素、卡片等比变大、宽度用满；代价是小屏要滚——这是用户
 *   明确选择的方向（「空间浪费 / 字看着费劲」优先于「绝对不滚动」）。
 *
 *   ⚠️ 缩放下线后，弹层 portal 到 body 这条规矩**仍然保留**：将来若再加 transform
 *   包装，fixed 包含块的坑会立刻回来，别为了省事把 portal 去掉。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  getSiteSetting,
  screenCacheClear,
  screenCacheSync,
} from '@/lib/adminApi';
import { patchScreenCfg, flushPendingScreenCfg, type ScreenCfgPatch } from '@/lib/screenConsole';
import { clearLocalCache } from '@/lib/screenCache';
import ConfirmDialog from './ConfirmDialog';
import { ListError, ListLoading } from './ListStates';
import type { ShowToast } from './useToast';
import type { PublicScreen, ScreenCacheProgress } from '@/types/models';
import { useScreenConsole } from './screen/useScreenConsole';
import ConsolePopup from './screen/ConsolePopup';
import CardSlot from './screen/CardSlot';
import ScreenConsoleGrid from './screen/ScreenConsoleGrid';
import PreviewCard from './screen/PreviewCard';
import QuickDeckCard from './screen/QuickDeckCard';
import CueDeckCard from './screen/CueDeckCard';
import ImageConsoleCard from './screen/ImageConsoleCard';
import InteractConsoleCard from './screen/InteractConsoleCard';
import MusicConsoleCard from './screen/MusicConsoleCard';
import VideoConsoleCard from './screen/VideoConsoleCard';
import ScreenPasswordModal from './screen/ScreenPasswordModal';
import type { ConsoleCtx } from './screen/consoleTypes';

interface ScreenControlTabProps {
  showToast: ShowToast;
}

/** 弹出窗口的标题（与卡片名一致；独立窗口的标题栏用） */
const CARD_TITLES: Record<string, string> = {
  preview: '预览',
  quick: '现场快捷',
  cue: '环节编排',
  cueInteract: '环节编排 · 互动',
  image: '图片控制台',
  music: '音乐控制台',
  video: '视频控制台',
  interact: '互动控制台',
};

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
  const { status, live, liveAt, photoIndex, photoPaused, photoHidden, musicPushed, loading, error, polling, refresh, busy, run } =
    useScreenConsole();

  const [screenCfg, setScreenCfg] = useState<PublicScreen | null>(null);
  const [cfgError, setCfgError] = useState<string | null>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [cacheBusy, setCacheBusy] = useState<'sync' | 'clear' | null>(null);
  /** 「连本机一起清理」勾选态（不持久化，与参考一致） */
  const [clearLocal, setClearLocal] = useState(false);
  /** 「清理缓存」二次确认弹层开关（F1：破坏性操作需二次确认，对齐参考 confirmDo） */
  const [confirmClear, setConfirmClear] = useState(false);
  /** 当前弹出为独立窗口的卡片 id（一次只开一个） */
  const [popupId, setPopupId] = useState<string | null>(null);
  /**
   * 预览开启态（2026-10-27）：由 PreviewCard 的 `onOpenChange` 回报。
   * 关掉预览后这张卡只剩一条状态条 ⇒ 槽位改成通栏横条 + 不吃 stretch，
   * 把整格空间让出来（用户反馈「关闭了但占用范围还在」）。
   * 初值 true 与 PreviewCard 的默认 `open=true` 一致，避免首帧闪一下布局。
   */
  const [previewOpen, setPreviewOpen] = useState(true);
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

  /**
   * 切走本 Tab 时把「还没下发的配置补丁」立刻冲刷掉。
   *
   * 音量这类高频操作走 300ms 防抖，用户拖完滑杆马上切 Tab 的话，补丁还挂在防抖窗口里；
   * 虽然模块级定时器最终也会发，但「我明明调了却没生效」的观感就出在这一瞬间。
   * 卸载即冲刷（幂等：没有挂起补丁时什么都不做），重开时读到的必然是已落库的值。
   */
  useEffect(() => () => void flushPendingScreenCfg(), []);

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
          showToast(next ? '大屏已静音（所有声音）' : '大屏已恢复出声');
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
    photoPaused,
    photoHidden,
    musicPushed,
    screenCfg,
    busy,
    run,
    refresh,
    applyPatch,
    showToast,
    // 原「页头快捷」下放进现场快捷卡（省掉整条页头的垂直空间）；
    // 弹层开关仍在父级，避免被 ConsoleFitScale 的 transform 变成 fixed 包含块
    tools: {
      cacheBusy,
      cacheText,
      clearLocal,
      setClearLocal,
      onRefresh: () => void doRefresh(),
      onCopyUrl: () => void copyScreenUrl(),
      onCacheSync: () => void doCacheSync(),
      onRequestClear: () => setConfirmClear(true),
      onOpenPassword: () => setPasswordOpen(true),
      passwordSet: Boolean(status?.screenPasswordSet),
    },
  };

  /**
   * 卡片公共定义（固定布局与弹出窗口共用同一份元素）。
   * 普通函数而非 useMemo——ctx 每个渲染都是新对象，memo 依赖恒失效只会造成
   * 「假命中」的错觉；React 对同类型同 key 的子树只做 reconcile，不会重挂卡片。
   *
   * `cueInteract` = 环节编排 + 互动控制台合成的一张卡（用户 2026-10-30
   * 「把游戏互动浓缩和环节编排放到一个控制台，高度中间线平均分开」）。
   * 两半的等高与「中间线」由 globals.css 的 `.console-split`（`grid-template-rows: 1fr 1fr`）
   * 负责；这里只负责把两张卡各自的 DOM 原样塞进上下两个 half，卡片组件零改动。
   */
  const buildCards = (): Record<string, ReactNode> => {
    const cue = <CueDeckCard ctx={ctx} />;
    const interact = <InteractConsoleCard ctx={ctx} />;
    return {
      preview: (
        <PreviewCard
          status={status}
          polling={polling}
          photoIndex={photoIndex}
          masterMute={Boolean(screenCfg?.masterMute)}
          onToggleMasterMute={(next) => void toggleMasterMute(next)}
          busy={busy === 'masterMute'}
          onOpenChange={setPreviewOpen}
        />
      ),
      quick: <QuickDeckCard ctx={ctx} />,
      cue,
      interact,
      /*
       * 2026-11-03（第二轮）：合并卡**一个标题、一张卡的边框**，两半只当区内两块。
       * 用户要求「合并标题 + 节省空间 + 不要单独变宽」：
       *   · 标题行只在最外层一条（🎭 环节编排 · 互动），两半各自的 h3/emoji 由
       *     globals.css 的 `.console-split [data-split-half] h3 { display:none }` 隐掉；
       *   · 两半的 `.card` 被剥掉边框/内边距/背景（`border:0;padding:0;background:transparent`），
       *     否则就是「卡里套两张卡」——一层边框 2px + 内边距 12px × 2 全是白花的空间；
       *   · 中间用一条虚线分隔，仍然保持用户要的「上下各 50%」。
       */
      cueInteract: (
        <div className="card console-split-card" data-card="cueInteract" data-testid="cue-interact-split">
          <div className="flex items-center gap-2">
            <span aria-hidden="true">🎭</span>
            <h3 className="text-sm font-semibold text-gray-800">环节编排 · 互动</h3>
            <span className="flex-1" />
          </div>
          <div className="console-split">
            <div data-split-half="cue">{cue}</div>
            <div data-split-half="interact">{interact}</div>
          </div>
        </div>
      ),
      image: <ImageConsoleCard ctx={ctx} />,
      music: <MusicConsoleCard ctx={ctx} />,
      video: <VideoConsoleCard ctx={ctx} />,
    };
  };

  const cardNodes = buildCards();

  return (
    <section className="console-dense flex flex-col gap-2" data-testid="screen-control-tab">
      {/*
        布局固定（2026-10-27）：不再有「调整布局 / 拖拽 / 列行档」这套控件。
        只留一行极简提示——⤢ 是 hover 才出现的，不给提示没人知道卡片能弹出。
      */}
      <div className="flex items-center gap-2" data-testid="layout-toolbar" data-mode="fixed">
        <span className="text-xs text-gray-400">固定布局</span>
        <span className="ml-auto text-[11px] text-gray-300">
          悬停卡片右侧 ⤢ 可弹出独立窗口 · 关闭预览后该卡收成横条
        </span>
      </div>

      {/*
        网格按原尺寸渲染、宽度铺满（等比缩放下线，原因见文件头）。每张卡套 CardSlot：
        右侧 24px 让位条给 ⤢，与卡片本体零重叠（不挡「导入图片/导入歌曲/刷新」）。
        预览关掉时（previewOpen=false）该槽只加 self-start，收成状态条那么高的矮条，
        行高交给同行另外两张（通栏档已删，3 列下跨满会反而把整页撑高）。
      */}
      <ScreenConsoleGrid>
        <CardSlot
          id="preview"
          popupTitle="预览"
          onPopup={setPopupId}
          selfStart={!previewOpen}
        >
          {cardNodes.preview}
        </CardSlot>
        <CardSlot id="quick" popupTitle="现场快捷" onPopup={setPopupId}>
          {cardNodes.quick}
        </CardSlot>
        {/*
          环节编排 + 互动控制台合成一张卡（2026-10-30），**与其他卡同宽（各 1 格）**。
          早年它跨 2 格（`span="double"`）是为了补 4 列末行的空档，但用户 2026-11-03
          明确「不要单独变宽，要与其他控制台宽度一致」⇒ 回到 1 格，`double` 档随之删除。
          现在 6 张卡在 3 列下正好 2 × 3 填满（4 列下会空 2 格，所以 4 列牌坊一并拆掉）。
        */}
        <CardSlot id="cueInteract" popupTitle="环节编排 · 互动" onPopup={setPopupId}>
          {cardNodes.cueInteract}
        </CardSlot>
        {/*
          三张媒体卡**等宽**（各占 1 格）——2026-10-28 用户明确要求
          「音乐视频图片控制台宽度一致」。
          4 列下第二行只有这 3 张 ⇒ 右下角空 1 格（结构性，7 张变 6 张也躲不掉：
          第一行被 preview/quick/合并卡 填满，媒体组必须整体在第二行）。
          3 列下正好 2 × 3 全填满。
        */}
        <CardSlot id="image" popupTitle="图片控制台" onPopup={setPopupId}>
          {cardNodes.image}
        </CardSlot>
        <CardSlot id="music" popupTitle="音乐控制台" onPopup={setPopupId}>
          {cardNodes.music}
        </CardSlot>
        <CardSlot id="video" popupTitle="视频控制台" onPopup={setPopupId}>
          {cardNodes.video}
        </CardSlot>
      </ScreenConsoleGrid>

      {/*
        控制台弹出窗口：portal 到 body（见 ConsolePopup 文件头）。
      */}
      {popupId && cardNodes[popupId] ? (
        <ConsolePopup title={CARD_TITLES[popupId] ?? popupId} onClose={() => setPopupId(null)}>
          {cardNodes[popupId]}
        </ConsolePopup>
      ) : null}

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
            // 返回 Promise：弹窗的防连点守卫据此判断「处理中」何时结束
            return doCacheClear();
          }}
        />
      ) : null}
    </section>
  );
}
