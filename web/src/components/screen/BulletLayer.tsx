'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { subscribe } from '@/lib/ws';
import { WS_CODE } from '@/types/api';
import type { BulletPayload } from '@/types/models';

interface BulletItem extends BulletPayload {
  /** 本地自增唯一 key */
  id: number;
  /** 轨道纵坐标（px） */
  top: number;
  /** 单条弹幕滚动时长（秒） */
  duration: number;
}

/** 复刻 Bullet.vue 的 7 条随机轨道 [0,100,200,300,400,500,600] */
const TRACK_COUNT = 7;
const TRACK_HEIGHT = 100;
/** 滚动速度约 1000px/s（保持既有观感，P3 不回退） */
const SPEED_PX_PER_SEC = 1000;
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
 */
export default function BulletLayer({ enabled, clearSignal }: BulletLayerProps) {
  const [bullets, setBullets] = useState<BulletItem[]>([]);
  const idRef = useRef(0);
  /** 供 WS 回调读取最新开关状态（回调只在挂载时注册一次） */
  const enabledRef = useRef(enabled);

  // 开关变化：静默时把正在飘的一并清掉，让「关闭」在视觉上立即且彻底
  useEffect(() => {
    enabledRef.current = enabled;
    if (!enabled) setBullets([]);
  }, [enabled]);

  // 清屏信号：code 3 到达，立即清空
  useEffect(() => {
    setBullets([]);
  }, [clearSignal]);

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
        const track = Math.floor(Math.random() * TRACK_COUNT);
        const distance =
          (typeof window !== 'undefined' ? window.innerWidth : 1920) + TRACK_HEIGHT * 15;
        const item: BulletItem = {
          id: idRef.current,
          top: track * TRACK_HEIGHT,
          duration: Math.max(6, distance / SPEED_PX_PER_SEC),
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
    [],
  );

  const remove = useCallback((id: number) => {
    setBullets((prev) => prev.filter((item) => item.id !== id));
  }, []);

  return (
    <div className="bullet-layer">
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
