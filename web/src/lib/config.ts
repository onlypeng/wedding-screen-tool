/** 运行时配置：从 NEXT_PUBLIC_* 环境变量读取，带本地默认值 */

// 本地兜底端口 8899：本机 8888 已被主仓库（D:/MyDatas/Projects/WeddingShow）后端长期占用。
// 实际取值以 NEXT_PUBLIC_API_BASE_URL / NEXT_PUBLIC_WS_URL 为准（见 web/.env.local）。
const FALLBACK_API_BASE_URL = 'http://localhost:8899';
const FALLBACK_WS_URL = 'ws://localhost:8899/ws/weddingShow';

/** 被视为「本机」的主机名（这些值在局域网访问时需要改写） */
const LOCAL_HOSTNAMES = ['localhost', '127.0.0.1'];
const LOCAL_HOST_PATTERN = /\/\/(localhost|127\.0\.0\.1)(?=[:/]|$)/;

/**
 * 把「指向本机」的绝对地址改写成「当前页面所在主机」。
 *
 * <p>为什么需要：用 `-H 0.0.0.0` 起前端后，手机 / 另一台电脑通过 `http://192.168.x.x:3000`
 * 访问时，页面里的 `http://localhost:8899` 会指向**访问者自己那台设备**，请求必然失败
 * （典型症状：本机打开一切正常，手机打开接口全挂、大屏 WebSocket 一直「重连中」）。
 *
 * <p>边界：
 * <ul>
 *   <li>服务端（SSR）没有 `window` → 原样返回配置值（服务端本就该连本机后端）；</li>
 *   <li>页面本身就是从 localhost / 127.0.0.1 打开的 → 原样返回（本机开发行为零变化）；</li>
 *   <li>配置成别的域名或 IP（如生产同域）→ 不含本机主机名，正则不匹配 → 原样返回。</li>
 * </ul>
 *
 * <p>注意：本工程后端 CORS 为全放行（`CorsConfig` 的 `allowedOriginPattern("*")`），
 * 因此跨源直连后端可用；若将来收紧 CORS，局域网调试需改为同源反代方案。
 */
function toViewerHost(url: string): string {
  if (typeof window === 'undefined') return url;
  const hostname = window.location.hostname;
  if (!hostname || LOCAL_HOSTNAMES.includes(hostname)) return url;
  return url.replace(LOCAL_HOST_PATTERN, `//${hostname}`);
}

export const API_BASE_URL: string = toViewerHost(
  process.env.NEXT_PUBLIC_API_BASE_URL ?? FALLBACK_API_BASE_URL,
);

export const WS_URL: string = toViewerHost(
  process.env.NEXT_PUBLIC_WS_URL ?? FALLBACK_WS_URL,
);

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
