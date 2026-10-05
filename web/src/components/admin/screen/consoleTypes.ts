'use client';

/**
 * 控制台各卡片共享的上下文（SC1-FE-1~4）。
 *
 * 把「状态 / 忙碌态 / 统一操作包裹 / 配置补丁 / toast」打包下发，避免 6 张卡片
 * 各自重复一长串 props。由 `ScreenControlTab` 组装、`ScreenConsoleGrid` 传递。
 */

import type { ShowToast } from '../useToast';
import type { ScreenCfgPatch } from '@/lib/screenConsole';
import type { PublicScreen, ScreenLiveState, ScreenStatusDto } from '@/types/models';

/** 媒体库挑选弹窗的品类（图片 / 音乐 / 视频复用同一弹窗） */
export type MediaPickerKind = 'image' | 'audio' | 'video';

/**
 * 三张控制台卡片右上角「导入 …」按钮的统一文案与样式。
 *
 * <p>三处必须一字不差：以前分别是「导入照片 / 导入到歌单 / ＋ 从媒体库导入视频」，
 * 连按钮样式都两张是主色、一张是灰描边 —— 同一种操作长得不一样，现场操作者要重新认一遍。
 */
export const IMPORT_LABEL: Record<MediaPickerKind, string> = {
  image: '导入图片',
  audio: '导入歌曲',
  video: '导入视频',
};

/** 「导入 …」按钮的统一 class（改一处即三处同步） */
export const IMPORT_BTN_CLASS =
  'rounded-md bg-rose-600 px-2.5 py-1 text-xs text-white transition-colors hover:bg-rose-700 disabled:opacity-60';

/**
 * 运维工具句柄（原「页头快捷」下放进现场快捷卡：刷新 / 复制地址 / 缓存 / 清理 / 密码）。
 *
 * <p>为什么走 ctx 而不是在卡片里各写一遍：这五个动作共用了 `ScreenControlTab` 里的
 * 缓存忙碌态、清理勾选态与**弹层开关**（密码弹窗、清理二次确认）。弹层必须留在
 * `ConsoleFitScale` 之外（transform 会成为 fixed 的包含块，放进去定位会错乱），
 * 所以这里只下发「触发回调」，弹层由父级持有。
 */
export interface ConsoleTools {
  /** 缓存同步 / 清理的进行中标记（null = 空闲） */
  cacheBusy: 'sync' | 'clear' | null;
  /** 缓存进度文案（空 = 大屏没回报过缓存状态，不显示） */
  cacheText: string;
  /** 「连本机一起清理」勾选态 */
  clearLocal: boolean;
  setClearLocal: (next: boolean) => void;
  /** ⟳ 刷新状态 */
  onRefresh: () => void;
  /** 📋 复制大屏地址 */
  onCopyUrl: () => void;
  /** 📦 缓存大屏资源 */
  onCacheSync: () => void;
  /** 🧹 清理缓存 —— 只负责**发起**（开二次确认弹层），真正清理在弹层确认后由父级执行 */
  onRequestClear: () => void;
  /** 🔒 打开大屏密码弹层 */
  onOpenPassword: () => void;
  /** 大屏密码是否已启用（按钮描边配色） */
  passwordSet: boolean;
}

export interface ConsoleCtx {
  /** 大屏状态（WS code 20 / HTTP status） */
  status: ScreenStatusDto | null;
  /** 大屏上报的媒体实时态（WS code 17），为 null 表示暂无（进度条据此显隐） */
  live: ScreenLiveState | null;
  /** 上次收到 live 的时间戳（毫秒；距今 > 6s 视为「已停」，隐藏进度条） */
  liveAt: number;
  /** 照片墙当前张（0 起；-1 = 未上报）。code 9 实时值优先，否则回落 status.photoIndex */
  photoIndex: number;
  /** 照片墙是否暂停自动轮播（权威快照派生：切走 Tab 再回来也不会显示错） */
  photoPaused: boolean;
  /** 照片墙是否被「停止」整层隐藏（权威快照派生） */
  photoHidden: boolean;
  /** 音乐是否处于「推送指定曲目」状态（权威快照派生） */
  musicPushed: boolean;
  /** 生效的展示配置（`/admin/api/setting/public` 的 config.screen） */
  screenCfg: PublicScreen | null;
  /** 当前操作 key（各卡片按 key 禁用按钮） */
  busy: string | null;
  /** 统一「操作中」包裹（出错请自行 catch 并 toast） */
  run: <T>(key: string, action: () => Promise<T>) => Promise<T>;
  /** 主动刷新一次状态 */
  refresh: () => Promise<void>;
  /** 打 `screen` 段补丁（默认 300ms 防抖；immediate=true 立即下发） */
  applyPatch: (patch: ScreenCfgPatch, immediate?: boolean) => Promise<void>;
  /** 全局 toast */
  showToast: ShowToast;
  /** 运维工具（见 {@link ConsoleTools}） */
  tools: ConsoleTools;
}
