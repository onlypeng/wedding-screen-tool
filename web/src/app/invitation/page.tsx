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
      <PublicConfigScripts />
      <InvitationClient initialConfig={config} />
    </>
  );
}
