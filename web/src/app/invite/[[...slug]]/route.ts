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

export async function GET(
  _request: NextRequest,
  { params }: { params: { slug?: string[] } },
): Promise<NextResponse> {
  const target = resolveTarget(params.slug);

  if (!target || !existsSync(target) || !statSync(target).isFile()) {
    return new NextResponse('邀请函资源不存在', { status: 404 });
  }

  const body = readFileSync(target);
  const ext = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const isHtml = ext === '.html' || ext === '.htm';

  return new NextResponse(new Uint8Array(body), {
    status: 200,
    headers: {
      'Content-Type': contentType,
      // HTML 随模板改动即生效；其余静态资源允许短期缓存
      'Cache-Control': isHtml ? 'no-cache, must-revalidate' : 'public, max-age=3600',
    },
  });
}
