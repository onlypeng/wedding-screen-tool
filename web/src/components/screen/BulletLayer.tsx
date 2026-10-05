'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribe } from '@/lib/ws';
import { WS_CODE } from '@/types/api';
import type { BulletPayload } from '@/types/models';

interface BulletItem extends BulletPayload {
  /** 本地自增唯一 key */
  id: number;
  /** 轨道纵坐标（px，已按屏幕等比换算） */
  top: number;
  /** 单条弹幕滚动时长（秒） */
  duration: number;
}

/** 复刻 Bullet.vue 的 7 条随机轨道 [0,100,200,300,400,500,600]（单位：设计单位，非 px） */
const TRACK_COUNT = 7;
/** 轨道高度（设计单位）：1920×1080 下 100px ÷ 19.2 = 5.2083 */
const TRACK_UNITS = 100 / 19.2;
/** 滚动速度（设计单位/秒）：1920×1080 下 1000px/s ÷ 19.2 = 52.083 —— 与原观感一致 */
const SPEED_UNITS = 1000 / 19.2;
/** 量不到 CSS 设计单位时的兜底：1920×1080 的基准值 */
const UNIT_FALLBACK = 19.2;
/** 同时最多保留的弹幕条数：婚礼可能连跑一整天，不设上限会越飘越卡 */
const MAX_BULLETS = 40;

interface BulletLayerProps {
  /** 弹幕是否开放（code 6 开关 / screen-state 拉齐；false 时清空并拒收在途弹幕） */
  enabled: boolean;
  /** 清屏信号：父级收到 code 3 时自增，触发本层清空当前飘动弹幕 */
  clearSignal: number;
}

/**
 * 大屏弹幕层。
 *
 * 复刻 bigScreen/src/components/Bullet.vue 并补齐 P3-01 的联动：
 * - 订阅 WS 消息 code=1，data 为 BulletPayload 的 JSON 字符串；
 * - 随机选 1~7 条轨道（原：heightArr[Math.random()*7]，此处修正越界取整为 floor）；
 * - `[头像 昵称: 内容]` 由右向左滚动（CSS keyframe bulletMove），滚动结束移除；
 * - **code 3 清屏**：由父级递增 `clearSignal` 驱动，立即清空正在飘的一屏；
 * - **code 6 开关**：由父级下发 `enabled`，静默时清空并丢弃在途弹幕（服务端已拦 sendBullet，
 *   这里再挡一层，覆盖「开关切换瞬间仍有在途消息」的窗口）。
 *
 * **等比适配**：字号与头像已由 CSS 按设计单位 `--u`（见 globals.css 的 `.screen-root`）缩放，
 * 但**轨道位置与滚动速度是在 JS 里算的**——它们必须用同一个单位，否则屏幕一大弹幕就全挤在
 * 顶部一小条、且相对移动变慢。这里不重抄那份公式，而是用一个探针元素**直接把 `--u` 量成像素**：
 * 公式只有一处（CSS），JS 只是消费者。
 */
export default function BulletLayer({ enabled, clearSignal }: BulletLayerProps) {
  const [bullets, setBullets] = useState<BulletItem[]>([]);
  const idRef = useRef(0);
  /** 供 WS 回调读取最新开关状态（回调只在挂载时注册一次） */
  const enabledRef = useRef(enabled);
  /** 探针：高度 = 1 个设计单位，用来把 CSS 变量量成 px */
  const probeRef = useRef<HTMLDivElement>(null);
  const unitRef = useRef(0);
  /** 读取并缓存「1 个设计单位 = 多少 px」；量不到时回落到设计基准值 */
  const unitPx = useCallback(() => {
    const probe = probeRef.current;
    if (probe) {
      const h = probe.offsetHeight;
      if (h > 0) unitRef.current = h;
    }
    return unitRef.current || UNIT_FALLBACK;
  }, []);

  // 开关变化：静默时把正在飘的一并清掉，让「关闭」在视觉上立即且彻底
  useEffect(() => {
    enabledRef.current = enabled;
    if (!enabled) setBullets([]);
  }, [enabled]);

  // 清屏信号：code 3 到达，立即清空
  useEffect(() => {
    setBullets([]);
  }, [clearSignal]);

  // 视口变化（全屏切换 / 换投影分辨率）后设计单位会变，重新量一次
  useEffect(() => {
    const onResize = () => unitPx();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [unitPx]);

  useEffect(
    () =>
      subscribe((message) => {
        if (message.code !== WS_CODE.BULLET || message.data === null) return;
        // 静默期间到达的弹幕直接丢弃
        if (!enabledRef.current) return;
        let payload: BulletPayload;
        try {
          payload =
            typeof message.data === 'string'
              ? (JSON.parse(message.data) as BulletPayload)
              : (message.data as BulletPayload);
        } catch {
          return;
        }
        const unit = unitPx();
        const trackHeight = unit * TRACK_UNITS;
        const speed = unit * SPEED_UNITS;
        const track = Math.floor(Math.random() * TRACK_COUNT);
        const distance =
          (typeof window !== 'undefined' ? window.innerWidth : 1920) + trackHeight * 15;
        const item: BulletItem = {
          id: idRef.current,
          top: track * trackHeight,
          // 距离与速度同单位 → 时长与屏幕大小无关（大屏上不会变得「慢慢爬」）
          duration: Math.max(6, distance / speed),
          nickName: payload.nickName,
          url: payload.url,
          text: payload.text,
        };
        idRef.current += 1;
        setBullets((prev) => {
          const next = [...prev, item];
          return next.length > MAX_BULLETS ? next.slice(next.length - MAX_BULLETS) : next;
        });
      }),
    [unitPx],
  );

  const remove = useCallback((id: number) => {
    setBullets((prev) => prev.filter((item) => item.id !== id));
  }, []);

  return (
    // data-enabled 是给端到端脚本读的「这一层现在是开着还是收着」，
    // 光看 DOM 节点在不在判断不出来（层始终挂载，只是不再收弹幕）
    <div className="bullet-layer" data-testid="bullet-layer" data-enabled={enabled ? '1' : '0'} data-count={bullets.length}>
      {/* 量尺：高度 = 1 个设计单位（跟随 .screen-root 的 --u 解析），不参与视觉 */}
      <div
        ref={probeRef}
        aria-hidden="true"
        data-testid="bullet-unit-probe"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: 0,
          height: 'var(--u, 19.2px)',
          visibility: 'hidden',
          pointerEvents: 'none',
        }}
      />
      {bullets.map((bullet) => (
        <div
          key={bullet.id}
          className="bullet-item"
          style={{ top: bullet.top, animationDuration: `${bullet.duration}s` }}
          onAnimationEnd={() => remove(bullet.id)}
        >
          <div className="bullet-badge">
            {bullet.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="bullet-avatar" src={bullet.url} alt="头像" />
            ) : (
              <div className="bullet-avatar bullet-avatar--fallback" aria-hidden="true">
                ❤
              </div>
            )}
            <div className="bullet-nick">{bullet.nickName}：</div>
            <div className="bullet-text">{bullet.text}</div>
          </div>
        </div>
      ))}
    </div>
  );
}
