'use client';

/**
 * 主持人公告横幅（PORT-SC-1，复刻 screen/components/Announce.vue 的公告部分）。
 *
 * 公告是「要一直挂着」的内容（PRD P3-02）：除了 code 4 广播，`/config/screen-state`
 * 也会带回来。因此本组件是纯受控的——`announce`（空串=关闭）与 `position`
 * 都由父级 page 传入；容器**常挂**于 DOM，无公告时以 `is-hidden` 隐藏，
 * 这样首屏服务端骨架始终存在（既有 `/screen` 不回退）。
 *
 * 层级：`.announce-bar` z-index 58，压过照片墙（2）与弹幕（10），但低于中奖名单（60）
 * 与密码门（100），与主仓库层级谱一致。
 */

interface AnnounceBannerProps {
  /** 公告文本；空串表示关闭 */
  announce: string;
  /** 公告位置：bottom / top / center（非法值回落 bottom） */
  position: string;
}

const POSITIONS = ['bottom', 'top', 'center'] as const;

export default function AnnounceBanner({ announce, position }: AnnounceBannerProps) {
  const pos = (POSITIONS as readonly string[]).includes(position) ? position : 'bottom';
  const hidden = !announce;
  return (
    <div
      className={`announce-bar pos-${pos}${hidden ? ' is-hidden' : ''}`}
      role="status"
      aria-hidden={hidden}
    >
      <span className="announce-icon" aria-hidden="true">
        📢
      </span>
      <span className="announce-text">{announce}</span>
    </div>
  );
}
