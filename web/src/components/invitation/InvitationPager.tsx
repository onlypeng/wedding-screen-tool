'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Section0 from './sections/Section0';
import Section1 from './sections/Section1';
import Section2 from './sections/Section2';
import Section3 from './sections/Section3';
import Section4 from './sections/Section4';
import Section5 from './sections/Section5';
import Section6 from './sections/Section6';

const SECTION_COUNT = 7;

/**
 * 整页翻页容器（CSS + React 自实现，替代 fullpage）。
 *
 * 实现：纵向堆叠 7 个 100vh 屏，通过 `translate3d(0, -index*100vh, 0)` 切换，
 * 支持触摸上/下滑与桌面滚轮；切换后由 `is-active` 驱动各屏入场动画。
 */
export default function InvitationPager() {
  const [index, setIndex] = useState(0);
  const indexRef = useRef(0);
  const lockRef = useRef(false);
  const startYRef = useRef(0);

  const goTo = useCallback((next: number) => {
    const target = Math.max(0, Math.min(SECTION_COUNT - 1, next));
    if (target === indexRef.current) return;
    indexRef.current = target;
    setIndex(target);
  }, []);

  const goNext = useCallback(() => goTo(indexRef.current + 1), [goTo]);

  const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (lockRef.current) return;
    if (Math.abs(event.deltaY) < 16) return;
    lockRef.current = true;
    goTo(indexRef.current + (event.deltaY > 0 ? 1 : -1));
    window.setTimeout(() => {
      lockRef.current = false;
    }, 700);
  };

  const handleTouchStart = (event: React.TouchEvent<HTMLDivElement>) => {
    startYRef.current = event.touches[0].clientY;
  };

  const handleTouchEnd = (event: React.TouchEvent<HTMLDivElement>) => {
    const delta = event.changedTouches[0].clientY - startYRef.current;
    if (Math.abs(delta) < 50) return;
    // 上滑（delta<0）→ 下一屏
    goTo(indexRef.current + (delta < 0 ? 1 : -1));
  };

  const sectionProps = (i: number) => ({ active: index === i });

  /**
   * 编辑预览桥（仅 ?__edit=1）：把翻页能力暴露给管理台编辑器。
   *
   * classic 是 React 分支、没有静态模板里的 invite-edit.js，管理台要对齐
   * 「点左侧槽位 → 预览翻到那一屏」的双向呼应，就得有一条同源调用通道：
   *   · 入参 __goto=N：加载即翻到第 N 屏（编辑完回到原位）
   *   · 出参 window.__INVITE_GOTO__(page)：父页（同源）直接调用翻页
   * 宾客页（无 __edit）完全不受影响。
   */
  useEffect(() => {
    let params: URLSearchParams | null = null;
    try {
      params = new URLSearchParams(window.location.search);
    } catch {
      params = null;
    }
    if (!params || params.get('__edit') !== '1') return;
    const goto = parseInt(params.get('__goto') ?? '', 10);
    if (!Number.isNaN(goto) && goto >= 0) {
      const target = Math.min(SECTION_COUNT - 1, Math.max(0, goto));
      indexRef.current = target;
      setIndex(target);
    }
    const win = window as unknown as { __INVITE_GOTO__?: (page: number) => void };
    win.__INVITE_GOTO__ = (page: number) => goTo(page);
    return () => {
      delete win.__INVITE_GOTO__;
    };
  }, [goTo]);

  return (
    <div
      className="inv-wp"
      onWheel={handleWheel}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      <div
        className="inv-inner"
        style={{ transform: `translate3d(0, -${index * 100}vh, 0)` }}
      >
        <Section0 active={index === 0} onNext={goNext} />
        <Section1 {...sectionProps(1)} />
        <Section2 {...sectionProps(2)} />
        <Section3 {...sectionProps(3)} />
        <Section4 {...sectionProps(4)} />
        <Section5 {...sectionProps(5)} />
        <Section6 {...sectionProps(6)} />
      </div>

      {/*
        参考 H5 的 `.start`（「上滑继续浏览」）是 `.wp` 里的固定元素，**每一屏都在**，不是只在首屏。
        这里照做：翻到第 2 屏以后仍能看到上滑提示（截图对照时上游 p1/p3 底部都有这句）。
      */}
      <div className="inv-start-hint">
        <div className="toast">上滑继续浏览</div>
        <span className="arrow">︿</span>
      </div>
    </div>
  );
}
