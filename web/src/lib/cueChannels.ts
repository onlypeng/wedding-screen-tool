/**
 * 环节 / 仪式「设置项」的纯数据定义与归一（docs/08 §4.2）。
 *
 * <p>五个设置项（音乐 / 视频 / 图片 / 背景 / 公告）形状完全一致，所以管理台里五行也长得一样：
 * 每行两个下拉（开始时做什么 / 结束时做什么），「开始」选了「选择资源…」才在下方展开二级列表。
 * 放在 lib 而不是组件文件里：默认值要给 `publicConfig`（服务端配置兜底）与几个弹窗共用，
 * 从「客户端组件」里 import 常量会把 React 一起拖进纯逻辑模块。
 */

import type { PublicCueChannel, PublicCueChannels, PublicCueStart } from '@/types/models';

/** 设置项的稳定标识（与后端 {@code channels} 的字段名一致） */
export type CueItemKey = 'music' | 'video' | 'image' | 'background' | 'announce';

/** 设置项顺序（即界面行顺序） */
export const CUE_ITEM_KEYS: CueItemKey[] = ['music', 'video', 'image', 'background', 'announce'];

/** 设置项的展示信息 */
export const CUE_ITEM_META: Record<CueItemKey, { icon: string; label: string }> = {
  music: { icon: '🎵', label: '音乐' },
  video: { icon: '📹', label: '视频' },
  image: { icon: '🖼️', label: '图片' },
  background: { icon: '🌈', label: '背景' },
  announce: { icon: '📢', label: '公告' },
};

/** 开始侧的动作选项：不干预（默认）/ 暂停 / 停止 / 选择资源 */
export const CUE_START_ACTIONS = [
  { value: '', label: '不干预' },
  { value: 'pause', label: '暂停' },
  { value: 'stop', label: '停止' },
  { value: 'resource', label: '选择资源…' },
];

/**
 * 仪式**结束侧**的动作选项。
 *
 * <p>比开始侧多一档「恢复仪式前」，且它是默认——不特意配置时，退出仪式就把各项还原回进来之前。
 * 「选择资源…」同样在列：退出仪式换一组照片 / 换一首曲子是现场真会用的操作。
 *
 * <p>（普通环节已经不展示结束列：每条环节都以「开启仪式时」的样子为起点，见 `CueEditorModal`。）
 */
export const CUE_END_ACTIONS_CEREMONY = [
  { value: 'restore', label: '恢复仪式前' },
  { value: '', label: '不干预' },
  { value: 'pause', label: '暂停' },
  { value: 'stop', label: '停止' },
  { value: 'resource', label: '选择资源…' },
];

/** 背景样式选项（与 BackgroundFx 的 BACKGROUND_KINDS 对齐） */
export const CUE_BACKGROUND_OPTIONS = [
  { value: '', label: '不指定' },
  { value: 'stars', label: '彩色星星' },
  { value: 'hearts', label: '粉色爱心' },
  { value: 'petals', label: '樱花花瓣' },
  { value: 'bokeh', label: '暖色光斑' },
  { value: 'snow', label: '白色飘雪' },
  { value: 'aurora', label: '梦幻极光' },
  { value: 'fireflies', label: '林间萤火' },
  { value: 'confetti', label: '彩带纷飞' },
  { value: 'bubbles', label: '气泡上浮' },
  // 亮界面（白天 / 户外）
  { value: 'dawn', label: '晨曦暖光' },
  { value: 'sakuraLight', label: '浅樱日光' },
  { value: 'none', label: '纯色背景' },
];

/** 空「一侧」设置（开始 / 结束共用同一形状） */
export function emptyStart(): PublicCueStart {
  return { mode: '', targets: [], loop: true, persist: true, durationSec: 30 };
}

/** 空设置项（两侧都空） */
export function emptyChannel(): PublicCueChannel {
  return { start: emptyStart(), end: emptyStart() };
}

/** 空五项 */
export function emptyChannels(): PublicCueChannels {
  return {
    music: emptyChannel(),
    video: emptyChannel(),
    image: emptyChannel(),
    background: emptyChannel(),
    announce: emptyChannel(),
  };
}

function normalizeSide(raw: Partial<PublicCueStart> | undefined | null): PublicCueStart {
  const base = emptyStart();
  if (!raw || typeof raw !== 'object') return base;
  return {
    mode: String(raw.mode ?? ''),
    targets: Array.isArray(raw.targets) ? raw.targets.map((t) => String(t)) : [],
    loop: raw.loop !== false,
    persist: raw.persist !== false,
    durationSec: Number.isFinite(Number(raw.durationSec)) ? Number(raw.durationSec) : 30,
  };
}

/**
 * 把后端给的（可能缺字段 / 是 null 的）五项补齐成完整形状。
 *
 * <p>必须做：老配置里根本没有 {@code channels}，直接读 `channels.music.start.mode` 会当场炸掉
 * 整个弹窗——「点开设置就白屏」是最不该出现的失败方式。
 *
 * <p>结束侧同样走 {@link normalizeSide}：两侧形状相同，老配置里的 `end` 只有 `{mode}`
 * 一个字段，缺的 targets/loop 等必须补齐，否则一进「选择资源」就读到 undefined。
 */
export function normalizeChannels(raw?: Partial<PublicCueChannels> | null): PublicCueChannels {
  const base = emptyChannels();
  if (!raw) return base;
  CUE_ITEM_KEYS.forEach((key) => {
    const value = raw[key];
    if (value && typeof value === 'object') {
      base[key] = {
        start: normalizeSide(value.start),
        end: normalizeSide(value.end),
      };
    }
  });
  return base;
}
