'use client';

/**
 * 视频播放选项弹窗（docs/08 §7.3，SC2-FE-1）。
 *
 * 「播放方式 + 5 个联动开关」集中在这里调，**每项改动即时下发**（`patchScreenCfg({...}, true)`）：
 *   方式：整屏铺满（full）/ 居中窗口（window）——双击选片播放用它；
 *   ① 音乐让位 videoAutoPause；② 图片让位 videoPhotoYield；③ 暂停恢复 videoPauseRestore；
 *   ④ 图片暂停恢复 videoPhotoPauseRestore；⑤ 全屏静效 videoPauseEffect。
 *
 * <p>版式刻意紧凑：开关排成**两列**，每张卡片只有标签 + 一行说明 + 开关；
 * 「播放方式」用两枚小号分段按钮而不是整行大按钮 —— 现场操作者是在投影边上的小屏上点，
 * 一屏能看全比好看重要。
 */

import { useState } from 'react';
import Modal from './Modal';
import type { ScreenCfgPatch } from '@/lib/screenConsole';
import type { PublicScreen } from '@/types/models';

interface VideoCfgModalProps {
  screenCfg: PublicScreen | null;
  busy: boolean;
  onClose: () => void;
  /** 立即下发一个 `screen` 段补丁（immediate=true） */
  onPatch: (patch: ScreenCfgPatch) => Promise<void>;
}

/** 5 个联动开关的字段定义（key → 文案/说明） */
const SWITCHES: ReadonlyArray<{
  key: keyof Pick<
    PublicScreen,
    | 'videoAutoPause'
    | 'videoPhotoYield'
    | 'videoPauseRestore'
    | 'videoPhotoPauseRestore'
    | 'videoPauseEffect'
  >;
  label: string;
  hint: string;
}> = [
  { key: 'videoAutoPause', label: '音乐让位', hint: '推视频时暂停背景音乐，收起后恢复' },
  { key: 'videoPhotoYield', label: '图片让位', hint: '视频占屏时暂停照片墙' },
  { key: 'videoPauseRestore', label: '暂停恢复', hint: '视频暂停定格时音乐填回' },
  { key: 'videoPhotoPauseRestore', label: '图片暂停恢复', hint: '视频定格时照片墙填回' },
  { key: 'videoPauseEffect', label: '全屏静效', hint: '整屏视频时暂停背景粒子' },
];

export default function VideoCfgModal({ screenCfg, busy, onClose, onPatch }: VideoCfgModalProps) {
  const [mode, setMode] = useState<'full' | 'window'>(
    screenCfg?.videoMode === 'window' ? 'window' : 'full',
  );

  return (
    <Modal
      title="视频播放选项"
      subtitle="改动即时下发"
      size="md"
      onClose={onClose}
      footer={
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-50"
        >
          完成
        </button>
      }
    >
      <div className="flex flex-col gap-3">
        {/* 播放方式：两枚小号分段按钮（不再占整行） */}
        <div className="flex items-center gap-2">
          <span className="w-16 shrink-0 text-xs text-gray-500">播放方式</span>
          <span className="inline-flex overflow-hidden rounded-md border border-gray-300">
            {(['full', 'window'] as const).map((m) => (
              <button
                key={m}
                type="button"
                disabled={busy}
                onClick={() => {
                  setMode(m);
                  void onPatch({ videoMode: m });
                }}
                className={
                  'px-2.5 py-1 text-xs transition-colors disabled:opacity-60 ' +
                  (mode === m ? 'bg-rose-600 text-white' : 'text-gray-600 hover:bg-gray-100')
                }
              >
                {m === 'full' ? '整屏铺满' : '居中窗口'}
              </button>
            ))}
          </span>
          <span className="min-w-0 flex-1 truncate text-[11px] text-gray-400">
            双击选片 / 走带按它播放
          </span>
        </div>

        {/* 5 个开关：两列 */}
        <div className="grid grid-cols-2 gap-2">
          {SWITCHES.map((sw) => {
            const on = Boolean(screenCfg?.[sw.key]);
            return (
              <label
                key={sw.key}
                title={sw.hint}
                className="flex items-center justify-between gap-2 rounded-md border border-gray-100 px-2 py-1.5"
              >
                <span className="min-w-0">
                  <span className="block truncate text-xs text-gray-700">{sw.label}</span>
                  <span className="block truncate text-[10px] text-gray-400">{sw.hint}</span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={sw.label}
                  disabled={busy}
                  onClick={() => void onPatch({ [sw.key]: !on })}
                  className={
                    'relative h-4 w-8 shrink-0 rounded-full transition-colors disabled:opacity-60 ' +
                    (on ? 'bg-rose-500' : 'bg-gray-300')
                  }
                >
                  <span
                    className={
                      'absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all ' +
                      (on ? 'left-[18px]' : 'left-0.5')
                    }
                  />
                </button>
              </label>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
