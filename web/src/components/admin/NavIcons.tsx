/**
 * 后台导航图标集（**内联 SVG**，不引第三方图标库）。
 *
 * 为什么不用 emoji：
 *   - Windows / macOS / 移动端的 emoji 字形不一致（同一个码位有的渲染成彩色、有的单色），
 *     现场多台机器放在一起会明显不统一；
 *   - emoji 的宽度受字体影响，图标栏（56px 窄轨）里会左右歪；
 *   - 无障碍上 emoji 会被屏幕阅读器读成词义（"📺" 读成 "television"），不如 aria-label 可控。
 *
 * 统一规范：24×24 视口、`stroke=currentColor`、`strokeWidth=1.7`、圆角线帽。
 * 颜色由父级 `currentColor` 决定 —— 激活态只需换文字色，图标自动跟随。
 */

interface IconProps {
  className?: string;
}

/** 所有图标共用的属性，避免每个都写一遍 */
function base(className?: string) {
  return {
    className,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.7,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    // 图标是纯装饰：语义由按钮的 aria-label / 可见文案承担，别让读屏重复念一遍
    'aria-hidden': true,
    focusable: false,
  };
}

/** 概览：四宫格 */
export function IconOverview({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <rect x="3.2" y="3.2" width="7.4" height="7.4" rx="1.8" />
      <rect x="13.4" y="3.2" width="7.4" height="7.4" rx="1.8" />
      <rect x="3.2" y="13.4" width="7.4" height="7.4" rx="1.8" />
      <rect x="13.4" y="13.4" width="7.4" height="7.4" rx="1.8" />
    </svg>
  );
}

/** 抽奖活动：礼盒 */
export function IconGift({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <path d="M4 10.5h16V19a1.8 1.8 0 0 1-1.8 1.8H5.8A1.8 1.8 0 0 1 4 19z" />
      <path d="M2.8 6.8h18.4v3.7H2.8z" />
      <path d="M12 6.8V20.8" />
      <path d="M12 6.8S10.4 3 7.8 3a2.35 2.35 0 0 0 0 3.8" />
      <path d="M12 6.8S13.6 3 16.2 3a2.35 2.35 0 0 1 0 3.8" />
    </svg>
  );
}

/** 弹幕管理：聊天气泡 + 三个点 */
export function IconBullet({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <path d="M20.4 12.6c0 3.9-3.8 7-8.4 7-1 0-2-.15-2.9-.42L4.2 21l1.3-3.4A6.7 6.7 0 0 1 3.6 12.6c0-3.9 3.8-7 8.4-7s8.4 3.1 8.4 7z" />
      <circle cx="9" cy="12.6" r="0.95" fill="currentColor" stroke="none" />
      <circle cx="12.6" cy="12.6" r="0.95" fill="currentColor" stroke="none" />
      <circle cx="16.2" cy="12.6" r="0.95" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** 媒体库：照片 */
export function IconMedia({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <rect x="3" y="4.2" width="18" height="15.6" rx="2.2" />
      <circle cx="8.6" cy="9.6" r="1.7" />
      <path d="M4.2 17.4l4.3-4.2 3 3 2.9-2.6 5.4 4.8" />
    </svg>
  );
}

/** 用户：两个人 */
export function IconUsers({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <circle cx="9.2" cy="8.2" r="3.3" />
      <path d="M3.5 20.2a5.7 5.7 0 0 1 11.4 0" />
      <path d="M16 5.3a3.3 3.3 0 0 1 0 5.8" />
      <path d="M17.6 14.6a5.7 5.7 0 0 1 3 5.6" />
    </svg>
  );
}

/** 邀请函：信封 */
export function IconInvite({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <rect x="2.8" y="5" width="18.4" height="14" rx="2.2" />
      <path d="M3.6 6.4L12 12.6l8.4-6.2" />
    </svg>
  );
}

/** 回执：勾选清单 */
export function IconRsvp({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <rect x="5" y="3.6" width="14" height="16.8" rx="2.2" />
      <path d="M9.2 3.6V2.4h5.6v1.2" />
      <path d="M8.6 12.2l2.2 2.2 4.6-4.6" />
    </svg>
  );
}

/** 大屏控制：显示器 */
export function IconScreen({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <rect x="2.6" y="4" width="18.8" height="12.4" rx="2" />
      <path d="M8.4 20.2h7.2" />
      <path d="M12 16.4v3.8" />
    </svg>
  );
}

/** 小程序互动：手机外框 + 屏幕里的心形（与「大屏控制」的显示器明显区分） */
export function IconMini({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <rect x="6.4" y="2.6" width="11.2" height="18.8" rx="2.4" />
      <path d="M10.4 5.2h3.2" />
      <path d="M12 9.1c1.5-1.5 3.9.2 0 3-3.9-2.8-1.5-4.5 0-3z" />
    </svg>
  );
}

/** 互动游戏：游戏手柄（与「小程序互动」的手机、「抽奖活动」的礼盒区分） */
export function IconGames({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <path d="M7.6 7.4h8.8a3.4 3.4 0 0 1 3.4 3.4v3.6c0 1.3-.8 2.2-1.9 2.4l-2 .4h-8.2l-2-.4a2.5 2.5 0 0 1-1.9-2.4v-3.6a3.4 3.4 0 0 1 3.4-3.4z" />
      <path d="M7.4 11.2H4.8v2.6h2.6" />
      <path d="M16.6 11.2h2.6v2.6h-2.6" />
      <path d="M9.4 9.6v2.8M8 11h2.8" />
      <circle cx="15.4" cy="10.4" r="0.9" />
      <circle cx="17.2" cy="12.6" r="0.9" />
    </svg>
  );
}

/** 退出登录：出门箭头 */
export function IconLogout({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <path d="M14.6 3.8H17a2 2 0 0 1 2 2v12.4a2 2 0 0 1-2 2h-2.4" />
      <path d="M9.6 8.2L5.8 12l3.8 3.8" />
      <path d="M5.8 12h9" />
    </svg>
  );
}

/** 汉堡菜单（窄屏抽屉入口） */
export function IconMenu({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <path d="M4 7h16" />
      <path d="M4 12h16" />
      <path d="M4 17h16" />
    </svg>
  );
}

/** 收起侧栏（双箭头向左 + 左侧竖条） */
export function IconCollapse({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <path d="M4.2 4.4v15.2" />
      <path d="M19 8.2l-3.6 3.8 3.6 3.8" />
      <path d="M12.4 8.2L8.8 12l3.6 3.8" />
    </svg>
  );
}

/** 展开侧栏 */
export function IconExpand({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <path d="M4.2 4.4v15.2" />
      <path d="M8.8 8.2l3.6 3.8-3.6 3.8" />
      <path d="M15.4 8.2L19 12l-3.6 3.8" />
    </svg>
  );
}

/** 品牌标记（侧栏顶部，收起时仍保留） */
export function IconBrand({ className }: IconProps) {
  return (
    <svg {...base(className)}>
      <path d="M12 20.4S3.6 15.6 3.6 9.9A4.3 4.3 0 0 1 12 7.4a4.3 4.3 0 0 1 8.4 2.5c0 5.7-8.4 10.5-8.4 10.5z" />
    </svg>
  );
}
