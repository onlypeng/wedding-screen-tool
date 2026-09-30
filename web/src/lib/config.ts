/** 运行时配置：从 NEXT_PUBLIC_* 环境变量读取，带本地默认值 */

// 本地兜底端口 8899：本机 8888 已被主仓库（D:/MyDatas/Projects/WeddingShow）后端长期占用。
// 实际取值以 NEXT_PUBLIC_API_BASE_URL / NEXT_PUBLIC_WS_URL 为准（见 web/.env.local）。
export const API_BASE_URL: string =
  process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:8899';

export const WS_URL: string =
  process.env.NEXT_PUBLIC_WS_URL ?? 'ws://localhost:8899/ws/weddingShow';

/**
 * 管理台观察会话地址（docs/08 §3.1）：同一端点 + `role=admin`。
 *
 * 后端按查询参数把连接挂到独立会话键 `ADMIN_WATCH`——**不计入大屏在线台数**，
 * 只用于接收 code 20（状态推送）与 code 17（媒体状态转发）。
 */
export const WS_ADMIN_URL: string = `${WS_URL}${WS_URL.includes('?') ? '&' : '?'}role=admin`;

/**
 * 大屏预览角色地址（docs/07 G3-5）：同一端点 + `role=preview`。
 *
 * 管理台「大屏实时预览」iframe 指向 `/screen?preview=1`，大屏页据此以 `role=preview` 连通道：
 * 后端把连接挂到独立会话键 `SCREEN_PREVIEW`——计入 `status.previews`、**不计入** `online`，
 * 也不作为控制器消费者（不续期 ACTIVE/IDLE）。写法与 {@link WS_ADMIN_URL} 保持一致。
 */
export const WS_PREVIEW_URL: string = `${WS_URL}${WS_URL.includes('?') ? '&' : '?'}role=preview`;

/** WebSocket 断线重连间隔（毫秒），PRD B6/等价 5s */
export const WS_RECONNECT_DELAY = 5000;

/** 大屏照片轮播切换间隔（毫秒） */
export const CAROUSEL_INTERVAL = 5000;

/**
 * 抽奖活动 code：前端获取中奖名单默认使用，无需配置。
 * 来源：PRD Q1 / 旧 PRD C24（保持默认 `timePrize`）。
 */
export const ACTIVITY_CODE = 'timePrize';
