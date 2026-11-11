'use client';

/**
 * 管理台里「用户 / 宾客」的头像格子：加载不出来就退回首字母占位。
 *
 * <h3>为什么必须有这层兜底</h3>
 * 库里的 {@code avatar_url} 有两种写法，都可能是<b>悬空引用</b>：
 * <ul>
 *   <li>历史遗留的 {@code /image/raw/{id}} —— 那条 image 行可能早被删了（媒体库里删图并不会
 *       回头清理用户表），请求回来是 404；</li>
 *   <li>微信早年下发的外链 —— 微信自己的头像域名会失效，同样取不到。</li>
 * </ul>
 * 一个 `<img>` 拿到 404 时既不报错也不占位，界面上就是一个<b>透明方块</b>，
 * 看上去像「头像功能坏了」，而真正的原因只是一张图没了。这里让它在失败时
 * 自动降级成首字母 —— 头像的作用是「认出这是谁」，占位比裂图有用得多。
 *
 * <h3>为什么偏要在前端降级，而不是让后端返回时校验一遍</h3>
 * 后端要判就得在返回每个用户 / 每条弹幕时回查一遍图片是否存在（外加缓存失效策略）；
 * 而「外链是否可达」这种事本来就只有浏览器知道（微信域名这会儿通不通，后端说了不算）。
 * 交给离渲染最近的一层判，成本最低也最准。
 */

import { useEffect, useState } from 'react';
import { avatarSrc } from '@/lib/adminApi';

interface AvatarCellProps {
  /** 用户 id：给端到端脚本留的稳定落点（`data-avatar` / `data-avatar-fallback`） */
  uid: number | string;
  /** 库里存的原始值：可能是相对直链，也可能是外链 */
  src?: string | null;
  /** 取首字母用的名字；没有名字时用「嘉」当作中性占位 */
  name?: string | null;
  /** sm = 弹幕列表（更密），md = 用户表 */
  size?: 'sm' | 'md';
}

const SIZE = {
  sm: { box: 'h-7 w-7 text-[10px]', radius: 'rounded-full' },
  md: { box: 'h-8 w-8 text-xs', radius: 'rounded-full' },
} as const;

export default function AvatarCell({ uid, src, name, size = 'md' }: AvatarCellProps) {
  const url = avatarSrc(src);
  const [broken, setBroken] = useState(false);

  // 换人 / 换图时清掉上一次的失败标记：否则列表翻页复用同一个节点，
  // 新头像会莫名其妙地显示成占位字
  useEffect(() => setBroken(false), [url]);

  const style = SIZE[size];
  const initial = ((name || '').trim() || '嘉').slice(0, 1);

  if (!url || broken) {
    return (
      <span
        aria-hidden="true"
        data-avatar-fallback={uid}
        className={`flex ${style.box} shrink-0 items-center justify-center ${style.radius} bg-gray-100 font-medium text-gray-500`}
      >
        {initial}
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- 头像取自本站直链 / 微信外链，不走 Next 图片优化
    <img
      src={url}
      alt={name || '宾客头像'}
      loading="lazy"
      data-avatar={uid}
      onError={() => setBroken(true)}
      className={`${style.box} shrink-0 ${style.radius} bg-gray-100 object-cover`}
    />
  );
}
