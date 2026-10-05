'use client';

/**
 * 图片样式弹窗（docs/08 §7.3，SC1-FE-3）。
 *
 * 版式（**2 列 × 4 行，每格「上一行标题 + 下一行控件」**，控件尺寸一律等高满宽）：
 *
 * | 列 1 | 列 2 |
 * | --- | --- |
 * | 显示方式 | 相框 |
 * | 切换动画 | 动画时长 |
 * | 切换节奏 | 遮罩 |
 * | 遮罩颜色 | 遮罩透明度 |
 *
 * 两条联动（现场操作者不用自己想「这时候遮罩还有没有用」）：
 *   - **铺满联动遮罩**：显示方式选「智能聚焦」= 照片铺满整屏，遮罩会被照片整块盖住 →
 *     遮罩自动置为「关闭」并把三个遮罩控件置灰；
 *   - **全屏自动关闭遮罩**：相框选「全屏」时同理自动关闭遮罩。
 *   两者都只是**锁定**：解锁后自动回到用户原先选的那一种，不会被悄悄改掉。
 *   （大屏端也按同一口径硬判，见 `ImagesCarousel#needsMask`——旧配置照样不会露出遮罩。）
 *
 * 下发：`setting/public {screen:{template,effect,fit,mask,maskOpacity,maskColor,
 * intervalSeconds,transitionMs}}`，点「✓ 生效」一次性送达。
 */

import { useState } from 'react';
import Modal from './Modal';
import {
  INTERVAL_SEC_MAX,
  INTERVAL_SEC_MIN,
  MASK_OPACITY_MAX,
  MASK_OPACITY_MIN,
  TRANSITION_MS_MAX,
  TRANSITION_MS_MIN,
  clampIntervalSec,
  clampMaskOpacity,
  clampTransitionMs,
} from '@/lib/screenConsole';
import type { PublicScreen } from '@/types/models';

/**
 * 相框选项：12 个，**一个平铺列表**（不再分「基础 / 装饰」两组）。
 *
 * <p>现场操作者只关心「照片长什么样」，不关心实现分组 —— 分两组反而要多点一次、
 * 还得先判断某个相框算哪一类。这里合成一条，按「从简到繁」排：
 * 无边框 → 加边框/相纸 → 换质感 → 换形状。
 *
 * <p>命名上避开与字段名「相框」撞车：`frame` 叫**白边相框**、`full` 叫**全屏（无边框）**。
 * `heart` / `circle` 是**形状蒙版**（照片会被裁成爱心 / 圆形），其余 10 个都不裁切前景。
 */
const TEMPLATE_OPTIONS = [
  { value: 'full', label: '全屏（无边框）' },
  { value: 'frame', label: '白边相框' },
  { value: 'polaroid', label: '拍立得' },
  { value: 'kenburns', label: '缓慢推近（无边框）' },
  { value: 'film', label: '胶片' },
  { value: 'magazine', label: '杂志' },
  { value: 'shadow', label: '悬浮投影' },
  { value: 'gold', label: '金色画框' },
  { value: 'neon', label: '霓虹发光' },
  { value: 'vintage', label: '复古' },
  { value: 'heart', label: '爱心（形状裁切）' },
  { value: 'circle', label: '圆形（形状裁切）' },
];

const EFFECT_OPTIONS = [
  { value: 'fade', label: '淡入淡出' },
  { value: 'slide', label: '滑动' },
  { value: 'cube', label: '立方体' },
  { value: 'flip', label: '翻转' },
  { value: 'coverflow', label: '封面流' },
  { value: 'reveal', label: '擦除揭幕' },
  { value: 'iris', label: '镜头光圈' },
  { value: 'blinds', label: '百叶窗' },
  { value: 'curtain', label: '双开幕布' },
  { value: 'bounce', label: '弹性缩放' },
  { value: 'stack', label: '堆叠推进' },
  { value: 'random', label: '随机（每张不同）' },
];

/**
 * 显示方式：只有两种。
 *
 * - `face` **智能聚焦**：照片铺满整个画面；比例与屏幕不一致时先自动识别主体，
 *   主体是人时按人脸定位（`crop` 等历史值也归到它）；
 * - `contain` **完整显示**：照片完整显示、不做任何裁剪。
 */
const DISPLAY_OPTIONS = [
  { value: 'face', label: '智能聚焦（铺满）' },
  { value: 'contain', label: '完整显示（不裁剪）' },
];

/** 遮罩：夹在照片与背景之间的一层效果 */
const MASK_OPTIONS = [
  { value: 'off', label: '关闭' },
  { value: 'solid', label: '纯色' },
  { value: 'frost', label: '磨砂玻璃' },
  { value: 'gradient', label: '图片主色渐变' },
  { value: 'blur', label: '照片模糊' },
  { value: 'mirror', label: '镜像反射' },
  { value: 'tile', label: '平铺马赛克' },
];

const MASK_VALUES = MASK_OPTIONS.map((o) => o.value);

/** 动画时长预设（毫秒）。0 = 不做过渡，直接切换 */
const DURATION_PRESETS = [0, 200, 500, 800, 1200, TRANSITION_MS_MAX];
const DURATION_LABEL: Record<number, string> = { 0: '0 毫秒（直接切换）' };

/** 控件统一样式：**等高 + 满宽**，三种控件看起来一样大 */
const CTRL_CLASS =
  'h-9 w-full rounded border border-gray-300 px-2.5 text-sm text-gray-800 ' +
  'disabled:cursor-not-allowed disabled:border-gray-200 disabled:bg-gray-50 disabled:text-gray-400';

/** 把历史 / 未知的显示方式值归一到下拉里存在的两项 */
function normalizeDisplay(value: string | undefined): string {
  const v = value ?? '';
  if (v === 'face' || v === 'smart' || v === 'focus' || v === 'crop') return 'face';
  return 'contain';
}

/** 生效补丁：只回传样式相关字段 */
export interface ImageCfgPatch {
  template: string;
  effect: string;
  fit: string;
  mask: string;
  maskOpacity: number;
  maskColor: string;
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
  // 动画时长允许 0（= 直接切换），所以不能用 `> 0` 兜底，否则存的 0 会被读成 1000
  const baseDuration = Number.isFinite(screenCfg?.transitionMs) ? Number(screenCfg?.transitionMs) : 1000;

  const [template, setTemplate] = useState(screenCfg?.template || 'full');
  const [effect, setEffect] = useState(screenCfg?.effect || 'fade');
  const [display, setDisplay] = useState(normalizeDisplay(screenCfg?.fit));
  const [mask, setMask] = useState(
    MASK_VALUES.includes(screenCfg?.mask ?? '') ? (screenCfg?.mask as string) : 'blur',
  );
  const [maskOpacity, setMaskOpacity] = useState<number>(clampMaskOpacity(screenCfg?.maskOpacity ?? 60));
  const [maskColor, setMaskColor] = useState(screenCfg?.maskColor || '#101018');
  const [intervalSeconds, setIntervalSeconds] = useState<number>(
    clampIntervalSec(baseInterval),
  );
  const [durationMs, setDurationMs] = useState<number>(clampTransitionMs(baseDuration));

  // 存的时长若不是预设值（例：旧配置的 1370），补一个同名选项，避免一打开就被悄悄改成别的数
  const durationOptions = DURATION_PRESETS.includes(durationMs)
    ? DURATION_PRESETS
    : [...DURATION_PRESETS, durationMs].sort((a, b) => a - b);

  /**
   * 联动锁定：照片铺满（智能聚焦）或相框为全屏时，遮罩没有可见空间。
   *
   * 只**锁定**、不改用户的选择——解锁后自动回到原值，不会被「顺手改掉」。
   */
  const maskLocked = display === 'face' || template === 'full';
  const effectiveMask = maskLocked ? 'off' : mask;

  const apply = () => {
    onApply({
      template,
      effect,
      fit: display,
      mask: effectiveMask,
      maskOpacity: clampMaskOpacity(maskOpacity),
      maskColor,
      intervalSeconds: clampIntervalSec(intervalSeconds),
      transitionMs: clampTransitionMs(durationMs),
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
      <div className="grid grid-cols-2 gap-x-3 gap-y-3">
        {/* 第 1 行：显示方式 | 相框 */}
        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">显示方式</span>
          <select
            value={display}
            onChange={(e) => setDisplay(e.target.value)}
            className={CTRL_CLASS}
            data-field="fit"
          >
            {DISPLAY_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">相框</span>
          <select
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            className={CTRL_CLASS}
            data-field="template"
          >
            {TEMPLATE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        {/* 第 2 行：切换动画 | 动画时长 */}
        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">切换动画</span>
          <select
            value={effect}
            onChange={(e) => setEffect(e.target.value)}
            className={CTRL_CLASS}
            data-field="effect"
          >
            {EFFECT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">动画时长</span>
          <select
            value={String(durationMs)}
            onChange={(e) => setDurationMs(Number(e.target.value))}
            className={CTRL_CLASS}
            data-field="transitionMs"
          >
            {durationOptions.map((v) => (
              <option key={v} value={v}>
                {DURATION_LABEL[v] ?? `${v} 毫秒`}
              </option>
            ))}
          </select>
        </label>

        {/* 第 3 行：切换节奏 | 遮罩 */}
        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">切换节奏（秒）</span>
          <input
            type="number"
            min={INTERVAL_SEC_MIN}
            max={INTERVAL_SEC_MAX}
            value={intervalSeconds}
            onChange={(e) =>
              setIntervalSeconds(e.target.value === '' ? INTERVAL_SEC_MIN : Number(e.target.value))
            }
            className={CTRL_CLASS}
            data-field="intervalSeconds"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">遮罩</span>
          <select
            value={effectiveMask}
            onChange={(e) => setMask(e.target.value)}
            disabled={maskLocked}
            className={CTRL_CLASS}
            data-field="mask"
          >
            {MASK_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>

        {/* 第 4 行：遮罩颜色 | 遮罩透明度 */}
        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">遮罩颜色</span>
          <input
            type="color"
            value={maskColor}
            onChange={(e) => setMaskColor(e.target.value)}
            disabled={maskLocked || effectiveMask !== 'solid'}
            className={
              'h-9 w-full cursor-pointer rounded border border-gray-300 p-0.5 disabled:cursor-not-allowed disabled:border-gray-200 disabled:opacity-40'
            }
            data-field="maskColor"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">遮罩透明度</span>
          {/* 滑杆也直接给 h-9：轨道/滑块仍画在中间（视觉不变），
              但 8 个控件的盒子尺寸**完全一致**，符合「组件大小追求一致」 */}
          <input
            type="range"
            min={MASK_OPACITY_MIN}
            max={MASK_OPACITY_MAX}
            value={maskOpacity}
            disabled={maskLocked || effectiveMask === 'off'}
            onChange={(e) => setMaskOpacity(Number(e.target.value))}
            className="h-9 w-full accent-rose-600 disabled:cursor-not-allowed disabled:opacity-40"
            data-field="maskOpacity"
          />
        </label>
      </div>
    </Modal>
  );
}
