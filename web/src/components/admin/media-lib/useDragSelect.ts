'use client';

/**
 * 「按住鼠标拖过一片 = 批量选中」的通用内核（媒体库 / 挑选弹窗共用）。
 *
 * 为什么需要它：媒体库里一次上传往往是几十张照片 / 十几首曲子，而「上传默认不进大屏
 * 列表、需要手动添加」，逐个点选非常折磨。拖选是桌面端最顺手的补选方式——
 * 按住起点往下一划，划过的一批就一起进选择集。
 *
 * 行为约定（与文件管理器一致）：
 *   - 起点项**当前未选中** → 这一趟是「加」：划过的项全部加入；
 *   - 起点项**当前已选中** → 这一趟是「减」：划过的项全部移除；
 *   - 每一项在一次拖动里只处理一次（{@code touchedRef}），来回蹭也不会反复横跳；
 *   - 松手 / 指针取消 / 离开窗口即结束这一趟。
 *
 * 与 click 的关系：pointerdown 就先把起点项切了，随后的 click 必须被 {@link consumeClick}
 * 吃掉，否则同一次按下会被切换两次（等于没变）。
 */

import { useCallback, useEffect, useRef } from 'react';

export interface DragSelectOptions {
  /** 是否启用（例如媒体库只在「批量模式」下才允许拖选） */
  enabled: boolean;
  /** 该项当前是否已选中（决定这一趟是「加」还是「减」） */
  isSelected: (id: number) => boolean;
  /** 切换某一项的选中态（只支持 toggle 的选择集也能直接用） */
  toggle: (id: number) => void;
}

export interface DragSelectApi {
  /** 绑到每个可选项的 pointerdown */
  onItemPointerDown: (id: number) => () => void;
  /** 绑到每个可选项的 pointerenter（拖动经过即处理） */
  onItemPointerEnter: (id: number) => () => void;
  /**
   * click 是否已被拖动逻辑消费掉。
   * 返回 true 时调用方应直接 return，不要再做一次 onClick 切换。
   */
  consumeClick: () => boolean;
}

export function useDragSelect({ enabled, isSelected, toggle }: DragSelectOptions): DragSelectApi {
  /** 是否处于「一次拖动」中 */
  const draggingRef = useRef(false);
  /** 这一趟的方向：add = 加选，remove = 减选 */
  const modeRef = useRef<'add' | 'remove'>('add');
  /** 这一趟已经处理过的项（防止在同一项上来回移动导致反复切换） */
  const touchedRef = useRef<Set<number>>(new Set());
  /** 起点项 id（决定方向，且它自己也要被处理） */
  const startIdRef = useRef<number | null>(null);
  /** 上一次 pointerdown 是否真的启用了拖选（供 consumeClick 判断） */
  const handledRef = useRef(false);

  const endDrag = useCallback(() => {
    draggingRef.current = false;
    startIdRef.current = null;
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    const onUp = () => endDrag();
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    // 指针拖出窗口后松手，页面收不到 pointerup：补一个 blur 兜底
    window.addEventListener('blur', onUp);
    return () => {
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
    };
  }, [enabled, endDrag]);

  const onItemPointerDown = useCallback(
    (id: number) => () => {
      handledRef.current = false;
      if (!enabled) return;
      draggingRef.current = true;
      touchedRef.current = new Set([id]);
      startIdRef.current = id;
      // 起点未选中 → 这一趟是加选；已选中 → 这一趟是减选
      modeRef.current = isSelected(id) ? 'remove' : 'add';
      toggle(id);
      // 标记「这次 click 归我处理」，onClick 不要再切一次
      handledRef.current = true;
    },
    [enabled, isSelected, toggle],
  );

  const onItemPointerEnter = useCallback(
    (id: number) => () => {
      if (!enabled || !draggingRef.current) return;
      if (touchedRef.current.has(id)) return;
      touchedRef.current.add(id);
      // toggle-only 的选择集：只在「当前状态 != 目标状态」时才切
      const want = modeRef.current === 'add';
      if (isSelected(id) !== want) toggle(id);
    },
    [enabled, isSelected, toggle],
  );

  const consumeClick = useCallback(() => {
    if (!handledRef.current) return false;
    handledRef.current = false;
    return true;
  }, []);

  return { onItemPointerDown, onItemPointerEnter, consumeClick };
}
