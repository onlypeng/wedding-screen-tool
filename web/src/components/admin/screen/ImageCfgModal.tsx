'use client';

/**
 * 图片样式弹窗（docs/08 §7.3，SC1-FE-3）。
 *
 * 照片墙的「模板 / 动画 / 节奏 / 填充 / 过渡时长」集中在这里调，点「✓ 生效」一次性下发：
 * `setting/public {screen:{template,effect,fit,intervalSeconds,transitionMs}}`。
 *
 * 要点：
 *   - 节奏给常用预设（3/5/8/10 秒）+「自定义」，选自定义才浮出内联秒数输入（**2–60 秒**）；
 *   - 过渡时长（`transitionMs`）输入毫秒，保存前按 [200,5000] 夹取（见 `clampTransitionMs`）；
 *   - 大屏端对未知值均有回落，这里只负责把合法值送出去。
 */

import { useState } from 'react';
import Modal from './Modal';
import { INTERVAL_SEC_MAX, INTERVAL_SEC_MIN, TRANSITION_MS_MAX, TRANSITION_MS_MIN, clampIntervalSec, clampTransitionMs } from '@/lib/screenConsole';
import type { PublicScreen } from '@/types/models';

const TEMPLATE_OPTIONS = [
  { value: 'full', label: '全屏' },
  { value: 'frame', label: '相框' },
  { value: 'polaroid', label: '拍立得' },
  { value: 'kenburns', label: '缓慢推近' },
];

const EFFECT_OPTIONS = [
  { value: 'fade', label: '淡入淡出' },
  { value: 'slide', label: '滑动' },
  { value: 'cube', label: '立方体' },
  { value: 'flip', label: '翻转' },
  { value: 'coverflow', label: '封面流' },
  { value: 'random', label: '随机' },
];

const FIT_OPTIONS = [
  { value: 'auto', label: '自动（竖图模糊铺底）' },
  { value: 'cover', label: '铺满裁切' },
  { value: 'contain', label: '完整留白' },
  { value: 'blur', label: '模糊铺底' },
];

const INTERVAL_PRESETS = [3, 5, 8, 10];

/** 生效补丁：只回传样式相关字段 */
export interface ImageCfgPatch {
  template: string;
  effect: string;
  fit: string;
  intervalSeconds: number;
  transitionMs: number;
}

interface ImageCfgModalProps {
  screenCfg: PublicScreen | null;
  busy: boolean;
  onClose: () => void;
  onApply: (patch: ImageCfgPatch) => void;
}

export default function ImageCfgModal({ screenCfg, busy, onClose, onApply }: ImageCfgModalProps) {
  const baseInterval =
    screenCfg?.intervalSeconds && screenCfg.intervalSeconds > 0 ? screenCfg.intervalSeconds : 5;
  const baseTransition =
    screenCfg?.transitionMs && screenCfg.transitionMs > 0 ? screenCfg.transitionMs : 1000;

  const [template, setTemplate] = useState(screenCfg?.template || 'full');
  const [effect, setEffect] = useState(screenCfg?.effect || 'fade');
  const [fit, setFit] = useState(screenCfg?.fit || 'auto');
  const [preset, setPreset] = useState<number | 'custom'>(
    INTERVAL_PRESETS.includes(baseInterval) ? baseInterval : 'custom',
  );
  const [customInterval, setCustomInterval] = useState<number>(baseInterval);
  const [transitionMs, setTransitionMs] = useState<number>(baseTransition);

  const intervalSeconds = preset === 'custom' ? clampIntervalSec(customInterval) : preset;

  const apply = () => {
    onApply({
      template,
      effect,
      fit,
      intervalSeconds,
      transitionMs: clampTransitionMs(transitionMs),
    });
  };

  return (
    <Modal
      title="图片样式"
      subtitle="改完点「✓ 生效」即时应用"
      size="md"
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={apply}
            disabled={busy}
            className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            {busy ? '下发中…' : '✓ 生效'}
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">模板</span>
          <select
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
          >
            {TEMPLATE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">切换动画</span>
          <select
            value={effect}
            onChange={(e) => setEffect(e.target.value)}
            className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
          >
            {EFFECT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">照片填充</span>
          <select
            value={fit}
            onChange={(e) => setFit(e.target.value)}
            className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
          >
            {FIT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">切换节奏（秒）</span>
          <div className="flex items-center gap-2">
            <select
              value={String(preset)}
              onChange={(e) =>
                setPreset(e.target.value === 'custom' ? 'custom' : Number(e.target.value))
              }
              className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
            >
              {INTERVAL_PRESETS.map((v) => (
                <option key={v} value={v}>
                  {v} 秒
                </option>
              ))}
              <option value="custom">自定义</option>
            </select>
            {preset === 'custom' ? (
              <input
                type="number"
                min={INTERVAL_SEC_MIN}
                max={INTERVAL_SEC_MAX}
                value={customInterval}
                onChange={(e) => setCustomInterval(Number(e.target.value) || INTERVAL_SEC_MIN)}
                className="w-24 rounded border border-gray-300 px-2.5 py-1.5 text-sm"
              />
            ) : null}
          </div>
        </label>

        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-xs text-gray-500">
            过渡时长（毫秒，{TRANSITION_MS_MIN}–{TRANSITION_MS_MAX}）
          </span>
          <input
            type="number"
            min={TRANSITION_MS_MIN}
            max={TRANSITION_MS_MAX}
            step={100}
            value={transitionMs}
            onChange={(e) => setTransitionMs(Number(e.target.value) || TRANSITION_MS_MIN)}
            className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
          />
          <span className="text-[11px] text-gray-400">
            越界会自动夹到 {TRANSITION_MS_MIN}–{TRANSITION_MS_MAX} 毫秒
          </span>
        </label>
      </div>
    </Modal>
  );
}
