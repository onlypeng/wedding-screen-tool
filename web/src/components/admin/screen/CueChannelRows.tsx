'use client';

/**
 * 环节 / 仪式共用的「设置项」编辑区（docs/08 §4.2）。
 *
 * <p>五个设置项（音乐 / 视频 / 图片 / 背景 / 公告）形状一致：每项是一段「一侧设置」，
 * 取值为「不干预（默认）/ 暂停 / 停止 / 选择资源…」（仪式结束侧多一档「恢复仪式前」）；
 * 选了「选择资源…」才在该行下方展开二级面板挑资源与参数（多选、循环、公告常驻/时长、背景样式）。
 *
 * <p>两处差异由 props 控制：
 * <ul>
 *   <li>{@code showEnd=false}——**普通环节不展示「结束时」列**：每条环节都以「开启仪式时」的
 *       样子为起点（服务端在切入前把现场拉回仪式基线），所以环节不需要配「结束时」收尾；</li>
 *   <li>{@code ceremony=true}——仪式结束侧多一档「恢复仪式前」。</li>
 * </ul>
 *
 * <p>为什么抽成一个组件：环节编排与仪式设置里的这几行**完全一样**。两处各写一遍必然漂移
 * ——一处加了选项、另一处忘了，用户看到的就是「同一个设置在两个弹窗里行为不一样」。
 */

import { useCallback, useState } from 'react';
import MediaPickerModal from './MediaPickerModal';
import type { MediaPickerResult } from './MediaPickerModal';
import {
  CUE_BACKGROUND_OPTIONS,
  CUE_END_ACTIONS_CEREMONY,
  CUE_ITEM_KEYS,
  CUE_ITEM_META,
  CUE_START_ACTIONS,
} from '@/lib/cueChannels';
import type { CueItemKey } from '@/lib/cueChannels';
import { imageThumbSrc } from '@/lib/adminApi';
import type { MediaMetaDto, PublicCueChannels, PublicCueStart } from '@/types/models';

/** 设置项的两侧 */
type CueSide = 'start' | 'end';

interface CueChannelRowsProps {
  value: PublicCueChannels;
  onChange: (next: PublicCueChannels) => void;
  /** 曲库（音乐资源） */
  audios: MediaMetaDto[];
  /** 媒体库视频（视频资源） */
  videos: MediaMetaDto[];
  /** 仪式模式：结束侧多一档「恢复仪式前」且默认 */
  ceremony?: boolean;
  /**
   * 是否展示「结束时」列（默认展示）。
   *
   * <p>普通环节传 false：环节的起点统一是「开启仪式时」的样子，
   * 所以不需要（也不该）给每条环节配结束收尾。
   */
  showEnd?: boolean;
}

const SELECT_CLASS = 'w-full rounded border border-gray-300 px-2 py-1 text-xs';

export default function CueChannelRows({
  value,
  onChange,
  audios,
  videos,
  ceremony = false,
  showEnd = true,
}: CueChannelRowsProps) {
  /** 正在挑选图片的那一侧（null = 弹窗关闭）。两侧都可能挑图，必须记住来源 */
  const [pickerSide, setPickerSide] = useState<CueSide | null>(null);

  /** 改某个设置项某一侧的字段 */
  const patchSide = useCallback(
    (key: CueItemKey, which: CueSide, next: Partial<PublicCueStart>) => {
      const current = value[key];
      onChange({ ...value, [key]: { ...current, [which]: { ...current[which], ...next } } });
    },
    [onChange, value],
  );

  /** 多选：切一个资源进 / 出 targets */
  const toggleTarget = useCallback(
    (key: CueItemKey, which: CueSide, target: string) => {
      const current = value[key][which].targets;
      const next = current.includes(target) ? current.filter((t) => t !== target) : [...current, target];
      patchSide(key, which, { targets: next });
    },
    [patchSide, value],
  );

  const onPickedImages = useCallback(
    (result: MediaPickerResult) => {
      const which = pickerSide;
      setPickerSide(null);
      if (result.kind !== 'image' || which === null) return;
      patchSide('image', which, { targets: result.ids.map((id) => String(id)) });
    },
    [patchSide, pickerSide],
  );

  const endActions = CUE_END_ACTIONS_CEREMONY;
  const gridClass = showEnd ? 'grid-cols-[4.5rem_1fr_1fr]' : 'grid-cols-[4.5rem_1fr]';

  /** 二级面板：按设置项给不同的资源选择器与参数 */
  const renderResourcePanel = (key: CueItemKey, which: CueSide) => {
    const side = value[key][which];
    // 两侧同时展开时标记不能重名，否则脚本 / 用户都分不清是哪一侧的面板
    const resAttr = which === 'start' ? { 'data-cue-resource': key } : { 'data-cue-resource-end': key };
    const tgtAttr = (target: string) =>
      which === 'start' ? { 'data-cue-target': `${key}:${target}` } : { 'data-cue-target-end': `${key}:${target}` };

    if (key === 'background') {
      return (
        <select
          value={side.targets[0] ?? ''}
          onChange={(e) => patchSide(key, which, { targets: e.target.value ? [e.target.value] : [] })}
          className={SELECT_CLASS}
          {...resAttr}
        >
          {CUE_BACKGROUND_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }

    if (key === 'announce') {
      return (
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={side.targets[0] ?? ''}
            onChange={(e) => patchSide(key, which, { targets: e.target.value ? [e.target.value] : [] })}
            maxLength={120}
            placeholder="公告内容，如：请全体来宾起立"
            className="min-w-[12rem] flex-1 rounded border border-gray-300 px-2 py-1 text-xs"
            {...resAttr}
          />
          <label className="flex shrink-0 items-center gap-1 text-[11px] text-gray-600">
            <input
              type="checkbox"
              checked={side.persist}
              onChange={(e) => patchSide(key, which, { persist: e.target.checked })}
              {...(which === 'start' ? { 'data-cue-persist': true } : { 'data-cue-persist-end': true })}
            />
            常驻
          </label>
          {!side.persist ? (
            <label className="flex shrink-0 items-center gap-1 text-[11px] text-gray-600">
              显示
              <input
                type="number"
                min={1}
                max={3600}
                value={side.durationSec}
                onChange={(e) => patchSide(key, which, { durationSec: Number(e.target.value) || 1 })}
                className="w-16 rounded border border-gray-300 px-1 py-0.5 text-xs"
                {...(which === 'start' ? { 'data-cue-duration': true } : { 'data-cue-duration-end': true })}
              />
              秒后自动关闭
            </label>
          ) : null}
        </div>
      );
    }

    if (key === 'image') {
      const ids = side.targets;
      return (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPickerSide(which)}
            className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
            {...resAttr}
          >
            选择图片
          </button>
          <span className="text-[11px] text-gray-400">
            {ids.length ? `已选 ${ids.length} 张（整墙替换）` : '未选'}
          </span>
          {ids.length ? (
            <span className="flex items-center gap-1">
              {ids.slice(0, 4).map((id) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={id}
                  src={imageThumbSrc(Number(id), 120)}
                  alt=""
                  className="h-8 w-8 rounded border border-gray-200 object-cover"
                />
              ))}
              {ids.length > 4 ? <span className="text-[11px] text-gray-400">+{ids.length - 4}</span> : null}
              <button
                type="button"
                onClick={() => patchSide(key, which, { targets: [] })}
                className="rounded border border-gray-200 px-1 text-[11px] text-gray-400 transition-colors hover:bg-gray-100 hover:text-rose-600"
              >
                清空
              </button>
            </span>
          ) : null}
          <LoopToggle side={side} which={which} onChange={(loop) => patchSide(key, which, { loop })} />
        </div>
      );
    }

    // 音乐 / 视频：多选列表（chips）
    const list = key === 'music' ? audios : videos;
    const selected = side.targets;
    return (
      <div className="flex flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-gray-400">
            {list.length ? '点选资源（可多选）' : '媒体库为空'}
            {selected.length ? ` · 已选 ${selected.length} 项` : ''}
          </span>
          {selected.length ? (
            <button
              type="button"
              onClick={() => patchSide(key, which, { targets: [] })}
              className="rounded border border-gray-200 px-1.5 text-[11px] text-gray-400 transition-colors hover:bg-gray-100 hover:text-rose-600"
            >
              清空
            </button>
          ) : null}
          <LoopToggle side={side} which={which} onChange={(loop) => patchSide(key, which, { loop })} />
        </div>
        <div
          className="flex max-h-28 flex-wrap gap-1 overflow-y-auto rounded border border-gray-100 p-1"
          {...resAttr}
        >
          {list.map((m) => {
            const target = key === 'music' ? String(m.id) : m.url;
            const on = selected.includes(target);
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => toggleTarget(key, which, target)}
                title={m.name || m.filename}
                className={
                  'max-w-[12rem] truncate rounded border px-1.5 py-0.5 text-[11px] transition-colors ' +
                  (on
                    ? 'border-rose-300 bg-rose-50 text-rose-700'
                    : 'border-gray-200 text-gray-600 hover:bg-gray-100')
                }
                {...tgtAttr(target)}
              >
                {on ? '✓ ' : ''}
                {m.name || m.filename}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-2">
      {/* 表头：两列的含义写死在界面上，省得每次都要猜「这列是开始还是结束」 */}
      <div className={`grid ${gridClass} items-center gap-2`}>
        <span className="text-[11px] text-gray-400">设置项</span>
        <span className="text-[11px] text-gray-400">开始时</span>
        {showEnd ? <span className="text-[11px] text-gray-400">结束时</span> : null}
      </div>

      {CUE_ITEM_KEYS.map((key) => {
        const meta = CUE_ITEM_META[key];
        const channel = value[key];
        return (
          <div key={key} className="flex flex-col gap-2 border-b border-gray-50 pb-2 last:border-b-0">
            <div className={`grid ${gridClass} items-center gap-2`}>
              <span className="text-xs text-gray-700">
                {meta.icon} {meta.label}
              </span>
              <select
                value={channel.start.mode}
                onChange={(e) => patchSide(key, 'start', { mode: e.target.value })}
                className={SELECT_CLASS}
                title={`切入时对「${meta.label}」做什么`}
                data-cue-start={key}
              >
                {CUE_START_ACTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              {showEnd ? (
                <select
                  value={channel.end.mode}
                  onChange={(e) => patchSide(key, 'end', { mode: e.target.value })}
                  className={SELECT_CLASS}
                  title={`结束时对「${meta.label}」做什么`}
                  data-cue-end={key}
                >
                  {endActions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>

            {/* 选了「选择资源…」才展开二级列表（两侧都可能展开） */}
            {channel.start.mode === 'resource' ? (
              <div className="pl-[4.5rem]">{renderResourcePanel(key, 'start')}</div>
            ) : null}
            {showEnd && channel.end.mode === 'resource' ? (
              <div className="pl-[4.5rem]">
                <div className="mb-1 text-[11px] text-gray-400">结束时 · 选择资源</div>
                {renderResourcePanel(key, 'end')}
              </div>
            ) : null}
          </div>
        );
      })}

      <p className="text-[11px] text-gray-400">
        「不干预」= 保持当前效果（默认）；「暂停 / 停止」作用于**当前**内容；
        「选择资源…」才会切到所选内容（音乐 / 视频 / 图片可多选，可设循环）。
        图片选了多张 = 整墙替换大屏照片墙。
        {ceremony
          ? '仪式的「恢复仪式前」= 退出仪式时回到进来之前的播放与显示。'
          : '每条环节都从「开启仪式时」的样子开始，不必配「结束时」。'}
      </p>

      {pickerSide !== null ? (
        <MediaPickerModal
          kind="image"
          selectedIds={value.image[pickerSide].targets.map(Number).filter((n) => Number.isFinite(n))}
          onClose={() => setPickerSide(null)}
          onConfirm={onPickedImages}
        />
      ) : null}
    </div>
  );
}

/** 「循环」开关（音乐 / 视频 / 图片共用；关掉 = 所选这组放完一遍就停） */
function LoopToggle({
  side,
  which,
  onChange,
}: {
  side: PublicCueStart;
  which: CueSide;
  onChange: (loop: boolean) => void;
}) {
  return (
    <label className="flex shrink-0 items-center gap-1 text-[11px] text-gray-600">
      <input
        type="checkbox"
        checked={side.loop}
        onChange={(e) => onChange(e.target.checked)}
        {...(which === 'start' ? { 'data-cue-loop': true } : { 'data-cue-loop-end': true })}
      />
      循环播放
    </label>
  );
}
