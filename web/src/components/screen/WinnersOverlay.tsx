'use client';

import { useEffect, useState } from 'react';

/**
 * 中奖名单全屏覆盖层（PORT-SC-1，复刻 screen/components/Announce.vue 的名单部分）。
 *
 * 受控组件：名单数组由父级 page 从 code 5 广播 / `/config/screen-state` 提供，
 * **空数组即关闭**。容器常挂于 DOM，空名单时以 `is-hidden` 隐藏（首屏骨架不回退）。
 * 头像加载失败退回「姓名首字」，避免灰框像「网慢了」。
 */

export interface WinnerShow {
  userName: string;
  prizeName: string;
  avatarUrl?: string | null;
}

interface WinnersOverlayProps {
  winners: WinnerShow[];
}

/** 没有头像时用名字首字顶上，实在没有就用一个喜庆符号 */
function initialOf(name: string): string {
  const trimmed = (name || '').trim();
  return trimmed ? Array.from(trimmed)[0] : '🎊';
}

export default function WinnersOverlay({ winners }: WinnersOverlayProps) {
  /** 头像加载失败的条目下标：坏图不显示灰框，退回「姓氏首字」 */
  const [broken, setBroken] = useState<Record<number, boolean>>({});

  // 名单更换时清空坏图标记，避免下标串位
  useEffect(() => {
    setBroken({});
  }, [winners]);

  const hidden = winners.length === 0;
  return (
    <div
      className={`winner-mask${hidden ? ' is-hidden' : ''}`}
      role="dialog"
      aria-label="中奖名单"
      aria-hidden={hidden}
    >
      <div className="winner-panel">
        <h1 className="winner-title">🎉 恭喜中奖 🎉</h1>
        <div className="winner-grid">
          {winners.map((winner, i) => (
            <div className="winner-card" key={`${winner.userName}-${i}`}>
              <span className="winner-avatar">
                {winner.avatarUrl && !broken[i] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={winner.avatarUrl}
                    alt={winner.userName}
                    onError={() => setBroken((prev) => ({ ...prev, [i]: true }))}
                  />
                ) : (
                  <span className="winner-initial">{initialOf(winner.userName)}</span>
                )}
              </span>
              <span className="winner-name">{winner.userName}</span>
              <span className="winner-prize">{winner.prizeName}</span>
            </div>
          ))}
        </div>
        <p className="winner-foot">请上台领取奖品</p>
      </div>
    </div>
  );
}
