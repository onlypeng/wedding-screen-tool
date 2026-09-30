'use client';

/**
 * 视频播放选项弹窗（docs/08 §7.3，SC2-FE-1）。
 *
 * 「播放方式 + 5 个联动开关」集中在这里调，**每项改动即时下发**（`patchScreenCfg({...}, true)`）：
 *   方式：整屏铺满（full）/ 居中窗口（window）——双击选片播放用它；
 *   ① 音乐让位 videoAutoPause；② 图片让位 videoPhotoYield；③ 暂停恢复 videoPauseRestore；
 *   ④ 图片暂停恢复 videoPhotoPauseRestore；⑤ 全屏静效 videoPauseEffect。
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
  { key: 'videoAutoPause', label: '音乐让位', hint: '推视频自动暂停背景音乐，收起后恢复' },
  { key: 'videoPhotoYield', label: '图片让位', hint: '视频占屏期间暂停照片墙轮播' },
  { key: 'videoPauseRestore', label: '暂停恢复', hint: '视频暂停定格时背景音乐填回' },
  { key: 'videoPhotoPauseRestore', label: '图片暂停恢复', hint: '视频暂停定格时照片墙填回' },
  { key: 'videoPauseEffect', label: '全屏静效', hint: '整屏视频时暂停背景粒子，省 GPU' },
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
      <div className="flex flex-col gap-4">
        <div>
          <div className="mb-1.5 text-xs text-gray-500">播放方式（双击选片 / 走带播放用它）</div>
          <div className="flex overflow-hidden rounded-md border border-gray-300">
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
                  'flex-1 px-3 py-1.5 text-sm transition-colors disabled:opacity-60 ' +
                  (mode === m ? 'bg-rose-600 text-white' : 'text-gray-600 hover:bg-gray-100')
                }
              >
                {m === 'full' ? '整屏铺满' : '居中窗口'}
              </button>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-gray-400">
            整屏铺满 z30 · 居中窗口 z20；窗口默认循环、整屏默认不循环（可在卡片里切换）
          </p>
        </div>

        <div className="flex flex-col gap-2">
          {SWITCHES.map((sw) => {
            const on = Boolean(screenCfg?.[sw.key]);
            return (
              <label
                key={sw.key}
                className="flex items-center justify-between gap-3 rounded-md border border-gray-100 px-3 py-2"
              >
                <span className="min-w-0">
                  <span className="block text-sm text-gray-700">{sw.label}</span>
                  <span className="block text-[11px] text-gray-400">{sw.hint}</span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={sw.label}
                  disabled={busy}
                  onClick={() => void onPatch({ [sw.key]: !on })}
                  className={
                    'relative h-5 w-10 shrink-0 rounded-full transition-colors disabled:opacity-60 ' +
                    (on ? 'bg-rose-500' : 'bg-gray-300')
                  }
                >
                  <span
                    className={
                      'absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ' +
                      (on ? 'left-[22px]' : 'left-0.5')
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
