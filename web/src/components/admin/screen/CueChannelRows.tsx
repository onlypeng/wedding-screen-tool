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

const SELECT_CLASS =
  'w-full rounded-md border border-gray-200 bg-white px-2 py-1.5 text-xs text-gray-800 shadow-sm transition-colors hover:border-gray-300 focus:border-rose-300 focus:outline-none focus:ring-2 focus:ring-rose-100';

/** 「＋ 选择音乐 / 视频」——唤起独立挑选弹窗的那枚按钮 */
const PICK_BTN =
  'rounded-md border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700 transition-colors hover:bg-rose-100';
const CLEAR_BTN =
  'rounded border border-gray-200 px-1.5 text-[11px] text-gray-400 transition-colors hover:bg-gray-100 hover:text-rose-600';

/** 挑选弹窗的标题（按资源类型说清楚「可多选」与图片的「整墙替换」语义） */
const PICKER_TITLE: Record<'image' | 'music' | 'video', string> = {
  image: '选择图片（可多选 · 整墙替换）',
  music: '选择音乐（可多选）',
  video: '选择视频（可多选）',
};

export default function CueChannelRows({
  value,
  onChange,
  audios,
  videos,
  ceremony = false,
  showEnd = true,
}: CueChannelRowsProps) {
  /**
   * 正在挑选资源的那一侧与资源类型（null = 弹窗关闭）。
   *
   * <p>2026-11-07 用户「选择资源可使用单独资源选择弹窗」：音乐 / 视频不再把整个媒体库
   * 摊在行里（一屏几十个 chip，把环节编辑撑得很长、还分不清哪些是已选），
   * 改为按钮唤起统一的媒体库挑选弹窗 —— 图片本来就是这个做法，现在三者一致。
   */
  const [picker, setPicker] = useState<{ kind: 'image' | 'music' | 'video'; which: CueSide } | null>(null);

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

  const onPicked = useCallback(
    (result: MediaPickerResult) => {
      const p = picker;
      setPicker(null);
      if (!p) return;
      if (p.kind === 'image') {
        if (result.kind === 'image') {
          patchSide('image', p.which, { targets: result.ids.map((id) => String(id)) });
        }
        return;
      }
      if (result.kind === 'image') return;
      // 音乐按 id 存（服务端执行时现解析地址）；视频按 url 存（与既有落库口径一致）
      const targets = p.kind === 'music'
        ? result.items.map((m) => String(m.id))
        : result.items.map((m) => m.url);
      patchSide(p.kind, p.which, { targets });
    },
    [patchSide, picker],
  );

  /**
   * 已选项 → 弹窗里要回显的勾选 id。
   *
   * <p>音乐按 id 存、图片按 id 存，视频是**按 url** 存（既有落库口径），
   * 所以视频要反查媒体库拿 id —— 否则重新打开弹窗时已选的片子全是未勾选。
   */
  const selectedIdsOf = useCallback(
    (kind: 'image' | 'music' | 'video', which: CueSide): number[] => {
      const targets = value[kind][which].targets;
      if (kind !== 'video') return targets.map(Number).filter((n) => Number.isFinite(n));
      return targets
        .map((url) => videos.find((v) => v.url === url)?.id)
        .filter((id): id is number => typeof id === 'number');
    },
    [value, videos],
  );

  const endActions = CUE_END_ACTIONS_CEREMONY;
  const gridClass = showEnd ? 'grid-cols-[6rem_1fr_1fr]' : 'grid-cols-[6rem_1fr]';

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
            onClick={() => setPicker({ kind: 'image', which })}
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

    // 音乐 / 视频：**按钮唤起独立挑选弹窗**（2026-11-07），行内只留「已选」
    const list = key === 'music' ? audios : videos;
    const selected = side.targets;
    /**
     * 已选项的展示名。
     *
     * <p>媒体库里有些视频**名字为空、文件名又是纯 hash**（上传时原名丢了），
     * 直接显示就是 `4c49c662a882585774718bac…` —— 现场根本认不出是哪一段。
     * 这种情况退回「视频 #id」，至少能对上媒体库里的顺序。
     */
    const labelOf = (target: string): string => {
      const hit = key === 'music'
        ? list.find((m) => String(m.id) === target)
        : list.find((m) => m.url === target);
      const noun = key === 'music' ? '音乐' : '视频';
      if (!hit) return `${noun}（媒体库中找不到）`;
      /*
       * 老数据里 name 本身可能就是一段 hash（早期上传没保留原名），
       * 所以「像不像 hash」要**对最终候选值**判一次，而不是只看有没有 name。
       */
      // 先统一去掉扩展名（有些记录的 name 里也带着 `.mp4`），否则「像不像 hash」永远判不出来
      const raw = String(hit.name || hit.filename || '').replace(/\.[a-z0-9]{1,5}$/i, '');
      if (!raw) return `${noun} #${hit.id}`;
      const hashed = /^[0-9a-f_-]{16,}$/i.test(raw) && !/[\u4e00-\u9fa5]/.test(raw);
      return hashed ? `${noun} #${hit.id}` : raw;
    };
    return (
      <div className="flex flex-col gap-1.5" {...resAttr}>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPicker({ kind: key, which })}
            className={PICK_BTN}
            {...(which === 'start' ? { 'data-cue-pick': key } : { 'data-cue-pick-end': key })}
          >
            ＋ 选择{key === 'music' ? '音乐' : '视频'}
          </button>
          <span className="text-[11px] text-gray-400">
            {selected.length ? `已选 ${selected.length} 项` : `未选 · 媒体库 ${list.length} 项`}
          </span>
          {selected.length ? (
            <button
              type="button"
              onClick={() => patchSide(key, which, { targets: [] })}
              className={CLEAR_BTN}
            >
              清空
            </button>
          ) : null}
          <LoopToggle side={side} which={which} onChange={(loop) => patchSide(key, which, { loop })} />
        </div>
        {selected.length ? (
          <div className="flex flex-wrap gap-1">
            {selected.map((target) => (
              <span
                key={target}
                className="inline-flex max-w-[13rem] items-center gap-1 rounded-full border border-rose-200 bg-rose-50 py-0.5 pl-2 pr-1 text-[11px] text-rose-700"
                title={target}
                {...tgtAttr(target)}
              >
                <span className="truncate">{labelOf(target)}</span>
                <button
                  type="button"
                  onClick={() => toggleTarget(key, which, target)}
                  title="移出这一项"
                  aria-label="移出这一项"
                  className="shrink-0 rounded-full px-1 text-rose-400 transition-colors hover:bg-rose-100 hover:text-rose-600"
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-2">
      {/* 表头：两列的含义写死在界面上，省得每次都要猜「这列是开始还是结束」 */}
      <div className={`grid ${gridClass} items-center gap-2 rounded-lg bg-gray-50 px-2.5 py-1.5`}>
        <span className="text-[11px] font-medium text-gray-500">设置项</span>
        <span className="text-[11px] font-medium text-gray-500">开始时</span>
        {showEnd ? <span className="text-[11px] font-medium text-gray-500">结束时</span> : null}
      </div>

      {CUE_ITEM_KEYS.map((key) => {
        const meta = CUE_ITEM_META[key];
        const channel = value[key];
        return (
          <div
            key={key}
            className="flex flex-col gap-2 rounded-xl border border-gray-100 bg-white px-2.5 py-2 transition-shadow hover:border-gray-200 hover:shadow-sm"
          >
            <div className={`grid ${gridClass} items-center gap-2`}>
              <span className="flex items-center gap-1.5 text-xs font-medium text-gray-700">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-[12px]">
                  {meta.icon}
                </span>
                {meta.label}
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
              <div className="pl-[6rem]">
                <div className="rounded-lg bg-gray-50/70 p-2 ring-1 ring-gray-100">
                  {renderResourcePanel(key, 'start')}
                </div>
              </div>
            ) : null}
            {showEnd && channel.end.mode === 'resource' ? (
              <div className="pl-[6rem]">
                <div className="mb-1 text-[11px] text-gray-400">结束时 · 选择资源</div>
                <div className="rounded-lg bg-gray-50/70 p-2 ring-1 ring-gray-100">
                  {renderResourcePanel(key, 'end')}
                </div>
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

      {picker ? (
        <MediaPickerModal
          kind={picker.kind === 'music' ? 'audio' : picker.kind}
          title={PICKER_TITLE[picker.kind]}
          confirmLabel="确定选择"
          hint="勾选要用的资源（可多选），点「确定选择」写回这一侧的设置。已选中的会带勾选态，取消勾选即移出。"
          selectedIds={selectedIdsOf(picker.kind, picker.which)}
          onClose={() => setPicker(null)}
          onConfirm={onPicked}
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
