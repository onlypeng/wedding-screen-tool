'use client';

import React, { createContext, useContext, useEffect, useRef, useState } from 'react';

/**
 * 所属屏「是否正在展示」的上下文。
 *
 * <p>各 Section 已按翻页 index 拿到 `active`；这里把它下发到每个 {@link Anim}，
 * 供二次退场（data-sec）定时使用——不必给几十个 Anim 逐个透传 active。
 */
export const ScreenActiveContext = createContext(false);

/** 供 Section 包一层，把本屏的 active 传给内部所有 Anim */
export function AnimScope({
  active,
  children,
}: {
  active: boolean;
  children: React.ReactNode;
}): React.ReactElement {
  return <ScreenActiveContext.Provider value={active}>{children}</ScreenActiveContext.Provider>;
}

export interface AnimProps {
  /** CSS 关键帧名（globals.css 中定义），如 bounceInDown / fadeInUp / zoomCycle */
  name: string;
  /**
   * 无入场动画（等价上游「只写了 data-sec、没写 data-animate」的元素）。
   *
   * <p>参考项目里 `page1` 的第一张背景是 `data-sec="zoomCycle" data-time="0"`、**没有**
   * `data-animate` —— 它一进屏就是可见的，然后才开始 8s 的缓慢推近。之前把它当成
   * 「入场用 zoomCycle」，而 zoomCycle 的前 5% 是 `opacity: 0`，于是进屏 3 秒内背景还是
   * 透明的（截图里就是一整块空白），与上游完全不同。
   */
  noEnter?: boolean;
  /** 动画时长，如 "0.8s" */
  dur?: string;
  /** 延迟（data-time），如 "0.5s" */
  delay?: string;
  /** 迭代次数，如 "infinite"（用于 zoomCycle / pulseing 等循环动画） */
  iter?: string;
  /** 方向，如 "alternate" */
  dir?: string;
  /** 缓动函数 */
  ease?: string;
  /** 二次退场关键帧名（参考 data-sec），如 zoomOut / bounceOutUp / flashing / shake */
  sec?: string;
  /** 二次退场前的停留时长（data-sectime，毫秒）：入场后停留该毫秒数再切退场关键帧 */
  sectime?: number;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
  /** 照片槽位号：仅管理台编辑预览用（渲染为 data-slot，宾客页无影响） */
  slot?: number;
}

/** 把 "0.5s" / "1200ms" / "0" 解析为毫秒 */
function parseTime(value: string | undefined): number {
  if (!value) return 0;
  const v = value.trim();
  if (v.endsWith('ms')) return parseFloat(v.slice(0, -2)) || 0;
  if (v.endsWith('s')) return (parseFloat(v.slice(0, -1)) || 0) * 1000;
  return parseFloat(v) || 0;
}

/** 退场关键帧的解析结果（name / dur / iter / dir / ease） */
interface ResolvedSec {
  name: string;
  dur: string;
  iter: string;
  dir: string;
  ease: string;
}

/**
 * 把参考项目的 `data-sec` 类名映射为 {关键帧名 + 时长/循环}。
 *
 * <p>参考里 `flashing` / `pulseing` / `shake` 是 index.css / animate.css 定义的类，
 * 各自绑定不同的关键帧与循环方式：
 * <ul>
 *   <li>`flashing` → `animation: fadeIn .7s ease 0s infinite alternate`</li>
 *   <li>`pulseing` → `animation: pulse .7s ease 0s infinite alternate`</li>
 *   <li>`shake`    → `animation: swing 1s ease 0s infinite normal both`</li>
 * </ul>
 * 其余退场名（zoomOut / zoomOutDown / fadeOutUp… ）沿用元素自身的 animation-XXX 时长。
 */
function resolveSec(sec: string, dur: string): ResolvedSec {
  if (sec === 'flashing') {
    return { name: 'fadeIn', dur: '0.7s', iter: 'infinite', dir: 'alternate', ease: 'ease' };
  }
  if (sec === 'pulseing') {
    // 用独立关键帧 pulseing（≠ Tailwind 的 pulse），数值对齐 animate.css 的 pulse
    return { name: 'pulseing', dur: '0.7s', iter: 'infinite', dir: 'alternate', ease: 'ease' };
  }
  /*
   * zoomCycle 是 animate.css 里**自定义**的一条：`.zoomCycle { animation: zoomCycle 10s ease 0s infinite alternate }`
   * —— 10 秒、无限、往复。它写在元素上的 `animation-8000` 会被这条简写覆盖，
   * 所以不能沿用元素时长（否则 8s/1 次，放完就停，和参考的缓慢呼吸完全不同）。
   */
  if (sec === 'zoomCycle') {
    /*
     * 时长取 **8s**：`.zoomCycle` 的简写里写的是 10s，但 index.css 的 `.animation-8000`
     * 在 animate.css **之后**加载、只覆盖 `animation-duration`，层叠后实际是 8s。
     * 复刻参考就得按层叠后的结果来，不能照抄简写里的数字。
     */
    return { name: 'zoomCycle', dur: '8s', iter: 'infinite', dir: 'alternate', ease: 'ease' };
  }
  if (sec === 'shake') {
    return { name: 'swing', dur: '1s', iter: 'infinite', dir: 'normal', ease: 'ease' };
  }
  return { name: sec, dur, iter: '1', dir: 'normal', ease: 'ease' };
}

/**
 * 入场动画包装器 + 二次退场引擎（docs/10 §4.1 IN-MECH-01）。
 *
 * <p>入场：通过 CSS 自定义属性注入 `--anim` / `--dur` / `--delay`，配合
 * `globals.css` 的 `.inv-section.is-active .anim` 规则，仅在所属屏 active 时播放，
 * 切换 active 会自动重播（等价于原 H5 fullpage 的 afterChange 行为）。
 *
 * <p>二次退场：参考项目「入场 → 停留 sectime → 退场」的循环——元素在 data-time 入场，
 * 到 data-time+sectime 时**移除入场动画、切到 data-sec 关键帧**。这里在 active 期间
 * 用定时器在（delay + sectime）挂上 `.anim--sec` 类完成同样的切换；离开本屏（active=false）
 * 或卸载时**清除残留定时器并复位**，保证「重进本屏从 0 重放」。
 */
export function Anim({
  name,
  noEnter = false,
  dur = '0.8s',
  delay = '0s',
  iter = '1',
  dir = 'normal',
  ease = 'ease',
  sec,
  sectime,
  className = '',
  style,
  children,
  slot,
}: AnimProps) {
  const active = useContext(ScreenActiveContext);
  const [exiting, setExiting] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    // 换屏 / 重进：先清掉残留定时器与退场态，保证从 0 重放
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!active) {
      /*
       * ★ 离开本屏时**不要**复位退场态：
       *   整屏是 translate3d 平移 0.6s 划出去的，若在这里 setExiting(false)，
       *   已经 zoomOut/fadeOut 掉的文字会在划出过程中突然闪回（失去退场动画、
       *   回到默认可见态）。保留 .anim--sec，配合 globals.css 的非 active 规则
       *   让它维持末帧的不可见状态，随整屏一起划走。
       *   重进本屏时下面会先复位，入场动画照旧从 0 重播。
       */
      return;
    }
    if (!sec) {
      setExiting(false);
      return;
    }
    // 重进本屏：先复位退场态，让入场动画从 0 开始（fill-mode:both 的 0% 帧负责隐藏）
    setExiting(false);
    const startAt = parseTime(delay) + (sectime ?? 0);
    timerRef.current = window.setTimeout(() => {
      setExiting(true);
    }, startAt);
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [active, sec, sectime, delay]);

  const secCfg = sec ? resolveSec(sec, dur) : null;

  return (
    <div
      className={`anim ${noEnter ? 'anim--plain' : ''} ${exiting ? 'anim--sec' : ''} ${className}`.trim()}
      data-slot={slot}
      data-animate={name}
      data-sec={sec}
      data-sectime={sectime}
      data-time={parseTime(delay)}
      style={
        {
          '--anim': noEnter ? 'none' : name,
          '--dur': dur,
          '--delay': delay,
          '--iter': iter,
          '--dir': dir,
          '--ease': ease,
          ...(secCfg
            ? {
                '--sec-name': secCfg.name,
                '--sec-dur': secCfg.dur,
                '--sec-iter': secCfg.iter,
                '--sec-dir': secCfg.dir,
                '--sec-ease': secCfg.ease,
              }
            : {}),
          ...style,
        } as React.CSSProperties
      }
    >
      {children}
    </div>
  );
}

export default Anim;
