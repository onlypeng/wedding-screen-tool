import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { API_BASE_URL } from '@/lib/config';
import { DEFAULT_PUBLIC_CONFIG, normalizePublicConfig } from '@/lib/publicConfig';
import type { PublicConfigDto } from '@/types/models';
import PublicConfigScripts from '@/components/invitation/PublicConfigScripts';
import InvitationClient from '@/components/invitation/InvitationClient';

/**
 * 婚礼邀请函入口（PORT-IN-1 分流骨架 + PORT-IN-2 配置驱动，docs/06 §8.3）。
 *
 * 分流规则（两侧互斥、无循环）：
 *   - invite.layout === 'classic' → 渲染 Next classic（配置驱动的 7 屏）
 *   - 其余                         → 重定向到静态模板 /invite/<layout>/
 *
 * classic 分支严格保留主仓库的「解析期同步加载」约束：PublicConfigScripts
 * 直出同步 <script src="/config/public.js"> 与 document.write 注入的百度地图。
 */

/**
 * 这一页对宾客来说就是「请柬」本身，标题不跟产品名走。
 * 新人姓名来自站点配置（SSR 前拿不到），这里给一个中性的通用标题。
 */
export const metadata: Metadata = {
  title: '婚礼邀请函',
  description: '诚挚邀请您参加我们的婚礼',
};

// 每次请求都要读最新站点配置，不做静态化（也避免构建期依赖后端）
export const dynamic = 'force-dynamic';

interface ResEnvelope {
  code: number;
  msg?: string;
  data?: PublicConfigDto;
}

/** 服务端读取公开配置；失败回落到兜底（classic 分支照常可渲染） */
async function loadPublicConfig(): Promise<PublicConfigDto> {
  try {
    const res = await fetch(`${API_BASE_URL}/config/public`, { cache: 'no-store' });
    if (!res.ok) return DEFAULT_PUBLIC_CONFIG;
    const body = (await res.json()) as ResEnvelope;
    // 与客户端 fetchPublicConfig 共用同一套兜底合并（normalizePublicConfig）：
    // 后端少回 invite/brand/screen 等顶层键时，这里也会补齐，避免 SSR 直接透传导致 500。
    if (body && body.code === 200) return normalizePublicConfig(body.data);
  } catch {
    // 后端未起 / 网络异常：走 classic 兜底
  }
  return DEFAULT_PUBLIC_CONFIG;
}

/** 保留 __edit / __draft / __goto 等查询参数，避免管理台预览丢参 */
function buildQuery(searchParams: Record<string, string | string[] | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams ?? {})) {
    if (Array.isArray(value)) value.forEach((item) => params.append(key, item));
    else if (typeof value === 'string') params.set(key, value);
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

/**
 * 桌面套壳脚本（内联，同步执行）。
 *
 * <p>classic 是 React 页，没有静态模板 `<head>` 里那句
 * `<script src="/invite/public/js/device-frame.js">`，所以桌面直接打开会**全屏铺开** ——
 * 版式是按手机竖屏排的，拉宽之后整个邀请函就散了。这里补上同一套判定，
 * 让 classic 与另外 8 个静态模板在电脑上的行为一致。
 *
 * <p><b>为什么内联而不是引用 device-frame.js：</b>它必须在解析期同步跑完
 * （赶在配置注入与首屏渲染之前，否则宾客会看到桌面版式闪一下）；
 * 而 Next 对 JSX 里的 `<script src>` 有 hoisting / 去重行为，执行时机不由我们控制。
 *
 * <p>⚠️ <b>这份判定在 `public/invite/public/js/device-frame.js` 里有一份同样的副本</b>
 * （静态模板用的那份）。改判定条件时两边都要动 ——
 * `scripts/verify-invite-frame.mjs` 第 ① 节钉着这两处必须同时存在。
 */
const DESKTOP_FRAME_BOOT = `
(function () {
  if (/[?&]__noframe=1/.test(location.search)) return;
  try { if (window.self !== window.top) return; } catch (e) { return; }
  var ua = navigator.userAgent || '';
  var isPhone = /iPhone|iPod/i.test(ua)
    || (/Android/i.test(ua) && /Mobile/i.test(ua))
    || (/HarmonyOS/i.test(ua) && /Mobile/i.test(ua));
  var narrow = false;
  try { narrow = window.innerWidth <= 520; } catch (e) { }
  if (isPhone || narrow) return;
  location.replace('/invite/frame.html?src=' + encodeURIComponent(location.pathname + location.search));
})();
`;

interface InvitationPageProps {
  searchParams: Record<string, string | string[] | undefined>;
}

export default async function InvitationPage({ searchParams }: InvitationPageProps) {
  const config = await loadPublicConfig();
  const layout = (config.invite?.layout || 'classic').trim() || 'classic';

  if (layout !== 'classic') {
    redirect(`/invite/${layout}/${buildQuery(searchParams)}`);
  }

  return (
    <>
      {/* 必须排在配置注入之前：桌面要跳手机壳，跳转前不该渲染出桌面版式 */}
      {/* eslint-disable-next-line @next/next/no-sync-scripts -- 同步是刻意的：见上方 DESKTOP_FRAME_BOOT */}
      <script dangerouslySetInnerHTML={{ __html: DESKTOP_FRAME_BOOT }} />
      <PublicConfigScripts />
      <InvitationClient initialConfig={config} />
    </>
  );
}
