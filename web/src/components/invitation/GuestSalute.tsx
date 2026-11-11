'use client';

import { useEffect, useState } from 'react';

/**
 * 一客一链接：?to= 称呼的清洗规则。
 *
 * 与静态模板侧 `public/invite/public/js/invite-common.js` 的 `guestName()`
 * 逐字一致（两个运行环境，只能各写一份）—— 改限长/清洗规则要两边同步，
 * 并由 `scripts/verify-invite-guest-link.mjs` 静态兜底。
 */
const NAME_MAX = 20;

function readGuestName(): string | null {
  try {
    const raw = new URLSearchParams(window.location.search).get('to');
    if (!raw) return null;
    const name = raw
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!name) return null;
    return name.slice(0, NAME_MAX);
  } catch {
    return null;
  }
}

/**
 * 「谨呈」行（一客一链接 / 送呈专属姓名）。
 *
 * classic 是 React 页，没有静态模板那套「轮询锚点插入 DOM」的机制，
 * 这里按 React 方式渲染：挂在第 2 屏（邀请函正文屏）顶部空区。
 * 没有 ?to= 就整个不渲染 —— 普通宾客看到的页面与此前完全一致。
 */
export default function GuestSalute() {
  const [name, setName] = useState<string | null>(null);

  useEffect(() => {
    setName(readGuestName());
  }, []);

  if (!name) return null;
  return (
    <p className="inv-guest-salute" data-testid="classic-guest-salute">
      谨呈 {name}
    </p>
  );
}
