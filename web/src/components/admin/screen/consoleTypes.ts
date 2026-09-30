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

export interface ConsoleCtx {
  /** 大屏状态（WS code 20 / HTTP status） */
  status: ScreenStatusDto | null;
  /** 大屏上报的媒体实时态（WS code 17），为 null 表示暂无（进度条据此显隐） */
  live: ScreenLiveState | null;
  /** 上次收到 live 的时间戳（毫秒；距今 > 6s 视为「已停」，隐藏进度条） */
  liveAt: number;
  /** 照片墙当前张（0 起；-1 = 未上报）。code 9 实时值优先，否则回落 status.photoIndex */
  photoIndex: number;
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
}
