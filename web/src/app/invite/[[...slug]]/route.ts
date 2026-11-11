import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

/**
 * 邀请函静态资产服务器（PORT-IN-1，docs/06 §8.3）。
 *
 * <p>把「主仓库 frontend/invite/**」整棵迁入 web/public/invite/** 后，模板页之间
 * 用相对/绝对路径互相引用（`../public/photo/N.jpg`、`/invite/public/js/*.js`）。
 * 资源本身放在 public/ 下能命中，但「目录级请求」（/invite/film/ 不带 index.html）
 * Next 默认不会补 index.html —— 本路由补上这一步，并统一给出正确的 Content-Type。
 *
 * <p>同步加载不受影响：模板 HTML 里的 `document.write('<script src="…/config/public.js">')`
 * 仍是原样保留的解析期机制，本路由只按字节回源。
 */

export const runtime = 'nodejs';
// 文件内容随时可能被替换（模板调试），不做静态优化/缓存。
export const dynamic = 'force-dynamic';

/** 迁移后邀请函资产的物理根目录 */
const INVITE_ROOT = path.resolve(process.cwd(), 'public', 'invite');

/** 扩展名 → MIME（邀请函用得到的子集，够用即可） */
const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
};

/** 请求路径 → 目标文件（目录补 index.html）；越界返回 null */
function resolveTarget(slug: string[] | undefined): string | null {
  const rel = (slug ?? []).join('/');
  const raw = rel ? path.join(INVITE_ROOT, rel) : INVITE_ROOT;

  // 目录级请求 → 补 index.html
  let target = raw;
  try {
    if (existsSync(target) && statSync(target).isDirectory()) {
      target = path.join(target, 'index.html');
    }
  } catch {
    return null;
  }

  const resolved = path.resolve(target);
  // 防目录穿越：解析后的绝对路径必须落在 INVITE_ROOT 之内
  if (resolved !== INVITE_ROOT && !resolved.startsWith(INVITE_ROOT + path.sep)) {
    return null;
  }
  return resolved;
}

/* ==================== 分享卡片元数据（og:*）注入 ====================
 *
 * <p><b>为什么必须在这里做，而不是在 wx.js 里做</b>：微信生成「链接预览卡片」有两条
 * 完全不同的链路 ——
 * <ol>
 *   <li><b>页面内点「发送给朋友」</b>：走 JS-SDK，用 `updateAppMessageShareData`
 *       传的四要素，卡片内容由前端脚本决定（wx.js 已覆盖）；</li>
 *   <li><b>直接把链接贴进会话 / 收藏 / 公众号图文引用</b>：<b>微信服务器来抓 HTML</b>，
 *       它<b>不执行 JS</b>，只读 HTML 源码里的 `<title>` 与 `og:*`。</li>
 * </ol>
 * 模板页是 `public/invite/**` 下的静态 HTML，`<title>` 写死成「婚礼邀请函」、
 * 一个 og 标签都没有 ⇒ 第二条链路拿到的就是「标题不对 + 没有图 + 白框长方形」。
 * JS-SDK 那条链路再正确也救不了它，所以必须在服务端把标签写进 HTML 字节流。
 *
 * <p>配置来自后端 `/config/public`，10 秒缓存：链接预览是低频动作，
 * 没必要每个 HTML 请求都打一次后端；后端临时不可用时沿用上一次的结果，
 * 最差也只是退回原来的「无标签」，页面照常打开。
 */

/** 后端地址（与 next.config.mjs 的 rewrites 同一来源） */
const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:8899').replace(
  /\/+$/,
  '',
);

/** 后端配置缓存有效期（毫秒） */
const SHARE_TTL_MS = 10_000;

interface ShareMeta {
  title: string;
  desc: string;
  imageUrl: string;
  link: string;
}

let shareCache: { at: number; data: ShareMeta } | null = null;

/** 取分享文案（失败沿用上次结果，绝不阻断页面返回） */
async function loadShareMeta(): Promise<ShareMeta | null> {
  if (shareCache && Date.now() - shareCache.at < SHARE_TTL_MS) return shareCache.data;
  try {
    const resp = await fetch(`${API_BASE}/config/public`, { cache: 'no-store' });
    if (!resp.ok) return shareCache?.data ?? null;
    const body = (await resp.json()) as { data?: Record<string, unknown> };
    const root = (body.data ?? body) as Record<string, unknown>;
    const share = (root.share ?? {}) as Partial<ShareMeta>;
    const data: ShareMeta = {
      title: String(share.title ?? '').trim(),
      desc: String(share.desc ?? '').trim(),
      imageUrl: String(share.imageUrl ?? '').trim(),
      link: String(share.link ?? '').trim(),
    };
    shareCache = { at: Date.now(), data };
    return data;
  } catch {
    return shareCache?.data ?? null;
  }
}

/** HTML 属性转义（标题/描述是后台可编辑的，出现引号会截断标签） */
function esc(v: string): string {
  return v
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 相对直链 → 绝对地址（微信抓图必须给绝对 URL） */
function absolutize(raw: string, origin: string): string {
  const v = (raw ?? '').trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  if (v.startsWith('//')) return `https:${v}`;
  return `${origin}${v.startsWith('/') ? v : `/${v}`}`;
}

/**
 * 站点对外域名。反代后面 `request.nextUrl.origin` 是 `http://localhost:3000`，
 * 直接拿去拼图地址微信取不到 ⇒ 优先认 `X-Forwarded-*`（与后端
 * `WXH5ConfigController` 的取值顺序保持一致）。
 */
function siteOrigin(request: NextRequest, share: ShareMeta | null): string {
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? '';
  const proto = request.headers.get('x-forwarded-proto') ?? (host ? 'https' : '');
  if (host) return `${proto || 'https'}://${host}`;
  const fromLink = /^(https?:\/\/[^/]+)/i.exec(share?.link ?? '');
  if (fromLink) return fromLink[1];
  return request.nextUrl.origin;
}

/**
 * 分享图地址兜底：**超过 32KB 的原图一律退回后端缩略图**。
 *
 * <p><b>为什么必须卡这一道</b>：微信缩略图建议 ≤32KB，超了它<b>不是显示得慢，而是
 * 直接不显示</b> —— 卡片退化成没有图的白框，界面上看不出「图太大」这个原因。
 * 而封面图是从媒体库里随便挑的，现场照片动辄 2MB（实测 id=41 就是 2.1MB），
 * 指望每次都手动挑一张小图不现实 ⇒ 在出口处兜住：原图超限就换 `/image/thumb`。
 *
 * <p>只对 `/image/raw/{id}` 形态生效；外链与已经是 thumb 的地址原样返回。
 */
async function fitShareImage(imageUrl: string, origin: string): Promise<string> {
  const m = /^\/image\/raw\/(\d+)$/.exec((imageUrl ?? '').trim());
  if (!m) return absolutize(imageUrl, origin);
  try {
    const head = await fetch(`${API_BASE}/image/raw/${m[1]}`, {
      method: 'HEAD',
      cache: 'no-store',
    });
    const bytes = Number(head.headers.get('content-length') ?? '0');
    if (bytes > 32 * 1024) return `${origin}/image/thumb/${m[1]}?w=300`;
  } catch {
    // 探测失败（后端未起 / 不支持 HEAD）就用原图，至少地址是对的
  }
  return absolutize(imageUrl, origin);
}

/** 把 og:* 写进 HTML（无配置 / 找不到 </head> 时原样返回） */
async function injectShareMeta(html: string, meta: ShareMeta, origin: string): Promise<string> {
  const img = await fitShareImage(meta.imageUrl, origin);
  const url = absolutize(meta.link, origin) || origin;
  const title = meta.title || '婚礼邀请函';

  const tags = [
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${esc(title)}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    meta.desc ? `<meta property="og:description" content="${esc(meta.desc)}">` : '',
    img ? `<meta property="og:image" content="${esc(img)}">` : '',
    `<meta property="og:url" content="${esc(url)}">`,
    `<meta name="description" content="${esc(meta.desc || title)}">`,
  ]
    .filter(Boolean)
    .join('\n  ');

  let out = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${esc(title)}</title>`);
  if (!out.includes('</head>')) return out;
  return out.replace('</head>', `  ${tags}\n</head>`);
}

export async function GET(
  request: NextRequest,
  { params }: { params: { slug?: string[] } },
): Promise<NextResponse> {
  const target = resolveTarget(params.slug);

  if (!target || !existsSync(target) || !statSync(target).isFile()) {
    return new NextResponse('邀请函资源不存在', { status: 404 });
  }

  const ext = path.extname(target).toLowerCase();
  const isHtml = ext === '.html' || ext === '.htm';
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';

  // 只有模板首页（/invite/{tpl}[/] → index.html）需要分享标签；
  // public/js、css 等照旧按字节回源，不做任何改写。
  const isTemplateIndex =
    isHtml &&
    path.basename(target) === 'index.html' &&
    path.dirname(target) !== INVITE_ROOT &&
    statSync(target).size < 2 * 1024 * 1024;

  // Blob 而不是裸 Uint8Array：TS 5.7 起 `Uint8Array<ArrayBufferLike>` 不再直接
  // 满足 BodyInit，而图片/音频必须按原始字节回源，不能走字符串编码。
  let payload: BodyInit;
  if (isTemplateIndex) {
    const raw = readFileSync(target, 'utf8');
    const meta = await loadShareMeta();
    const html = meta ? await injectShareMeta(raw, meta, siteOrigin(request, meta)) : raw;
    payload = new Blob([new TextEncoder().encode(html)], { type: contentType });
  } else {
    payload = new Blob([readFileSync(target)], { type: contentType });
  }

  return new NextResponse(payload, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      // HTML 随模板改动即生效；其余静态资源允许短期缓存
      'Cache-Control': isHtml ? 'no-cache, must-revalidate' : 'public, max-age=3600',
    },
  });
}
