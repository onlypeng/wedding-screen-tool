/** fetch 封装：返回统一响应体 ResEntity<T>，支持 Authorization 注入、multipart 上传与 401 分流回调 */

import { API_BASE_URL } from './config';
import type { ResEntity } from '@/types/api';
import type { H5Config, ImageItem, ImageMetaItem } from '@/types/models';

const USER_TOKEN_KEY = 'wedding_user_token';
const ADMIN_TOKEN_KEY = 'wedding_admin_token';

/** 网络/鉴权层错误（区别于业务负码） */
export class RequestError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'RequestError';
    this.status = status;
  }
}

/**
 * Token 注入类型：由请求选项推断，决定 401 时清理哪个存储 key。
 * - `'admin'`：显式 `useAdminToken: true`
 * - `'none'`：显式 `token: null`（公开接口）
 * - `'user'`：其余（含未传 token / 显式传入 token 字符串）
 */
type TokenKind = 'user' | 'admin' | 'none';

/** 401 回调原因：本次请求是以哪种 Token 发起的 */
export type UnauthorizedReason = Exclude<TokenKind, 'none'>;

/** 401 回调（参数化）。向后兼容：存量无参 `() => void` 处理器仍可赋值 */
type UnauthorizedHandler = (reason: UnauthorizedReason) => void;

let unauthorizedHandler: UnauthorizedHandler | null = null;

/**
 * 注册全局 401 回调（登录失效时触发，按 Token 类型区分来源）。
 *
 * 全工程约定：`/admin` 页面是唯一注册点，卸载时应传 `null` 注销。
 * `reason === 'admin'` 表示 ADMIN 链路过期（adminToken 已被清理）；
 * `reason === 'user'` 表示 USER 链路过期（userToken 已被清理）。
 */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

function safeStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 读取 USER Token */
export function getToken(): string | null {
  return safeStorage()?.getItem(USER_TOKEN_KEY) ?? null;
}

/** 写入/清除 USER Token */
export function setToken(token: string | null): void {
  const storage = safeStorage();
  if (!storage) return;
  if (token) storage.setItem(USER_TOKEN_KEY, token);
  else storage.removeItem(USER_TOKEN_KEY);
}

/** 读取 ADMIN Token */
export function getAdminToken(): string | null {
  return safeStorage()?.getItem(ADMIN_TOKEN_KEY) ?? null;
}

/** 写入/清除 ADMIN Token */
export function setAdminToken(token: string | null): void {
  const storage = safeStorage();
  if (!storage) return;
  if (token) storage.setItem(ADMIN_TOKEN_KEY, token);
  else storage.removeItem(ADMIN_TOKEN_KEY);
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  params?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  /**
   * multipart 请求体；设置后忽略 `body`，且不手动设置 `Content-Type`
   *（由浏览器自动补 `multipart/form-data; boundary=...`）
   */
  formData?: FormData;
  /** 显式指定 Token（null 表示不注入）；未传则按 useAdminToken 选择存储中的 Token */
  token?: string | null;
  /** 是否注入 adminToken（同时决定 401 时清理 adminToken 而非 userToken） */
  useAdminToken?: boolean;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

function buildUrl(path: string, params?: RequestOptions['params']): string {
  const base = API_BASE_URL.replace(/\/+$/, '');
  const url = /^https?:\/\//.test(path)
    ? path
    : `${base}${path.startsWith('/') ? path : `/${path}`}`;
  if (!params) return url;
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null) search.append(key, String(value));
  });
  const qs = search.toString();
  return qs ? `${url}?${qs}` : url;
}

/**
 * 解析鉴权头与 Token 归因类型。
 *
 * {@link request} 与 {@link requestBlob} 共用本函数，确保两条链路的
 * Authorization 注入与 401 分流口径**完全一致**。
 */
function resolveAuth(options: RequestOptions): {
  headers: Record<string, string>;
  kind: TokenKind;
} {
  const { token, useAdminToken = false, headers } = options;
  const authHeaders: Record<string, string> = { Accept: 'application/json', ...(headers ?? {}) };
  const authToken = token !== undefined ? token : useAdminToken ? getAdminToken() : getToken();
  if (authToken) authHeaders.Authorization = `Bearer ${authToken}`;

  //   useAdminToken === true       → 'admin'
  //   token === null（显式不注入）  → 'none'
  //   其余（token 字符串 / 未传）   → 'user'
  const kind: TokenKind = useAdminToken ? 'admin' : token === null ? 'none' : 'user';
  return { headers: authHeaders, kind };
}

/**
 * 401 分流：按 Token 来源清理对应存储 key 并触发回调，随后抛出 {@link RequestError}。
 * `kind === 'none'`（公开接口）不清任何 key、不触发回调。
 */
function handleUnauthorized(kind: TokenKind): never {
  if (kind === 'user') setToken(null);
  else if (kind === 'admin') setAdminToken(null);
  if (kind !== 'none') unauthorizedHandler?.(kind);
  throw new RequestError(401, '未登录或登录已过期，请重新登录');
}

/**
 * 发起请求并返回统一响应体。
 *
 * 注意：业务负码（code < 0）**不抛异常**，由调用方读取 `code` 判断；
 * 仅网络错误与 HTTP 401 抛出 {@link RequestError}。
 *
 * 401 分流规则（按 Token 注入类型只清对应存储 key）：
 * - `useAdminToken: true` → 清 adminToken，回调收到 `'admin'`；
 * - 显式 `token: null`（公开接口）→ 不清任何 key、不触发回调；
 * - 其余（USER 链路）→ 清 userToken，回调收到 `'user'`。
 *
 * @param path 以 `/` 开头的接口路径（不加 /api 前缀）
 * @param options 请求选项
 */
export async function request<T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<ResEntity<T>> {
  const { method = 'GET', params, body, formData, signal } = options;

  const { headers: finalHeaders, kind } = resolveAuth(options);

  const init: RequestInit = { method, headers: finalHeaders, signal, cache: 'no-store' };
  if (formData) {
    // multipart：跳过 JSON 序列化，不设置 Content-Type（浏览器补 boundary）
    init.body = formData;
  } else if (body !== undefined) {
    finalHeaders['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  const response = await fetch(buildUrl(path, params), init);

  if (response.status === 401) handleUnauthorized(kind);

  return (await response.json()) as ResEntity<T>;
}

/** 下载型请求的返回：二进制内容 + 从 Content-Disposition 解析出的文件名（RFC 5987） */
export interface BlobResult {
  blob: Blob;
  filename: string | null;
}

/**
 * 下载型请求（管理台中奖名单 CSV 导出等）。
 *
 * 与 {@link request} 共用鉴权注入与 401 分流——**目的正是为了带上
 * `Authorization` 头**：`<a href>` 裸链接无法携带自定义头，故必须 fetch 成
 * Blob 再本地触发下载（docs/06 §9.2）。后端以 JSON 返回业务错误时抛异常。
 *
 * @param path 以 `/` 开头的接口路径
 * @param options 请求选项（method/params/token/useAdminToken 等）
 */
export async function requestBlob(
  path: string,
  options: RequestOptions = {},
): Promise<BlobResult> {
  const { method = 'GET', params, signal } = options;
  const { headers: finalHeaders, kind } = resolveAuth(options);

  const response = await fetch(buildUrl(path, params), {
    method,
    headers: finalHeaders,
    signal,
    cache: 'no-store',
  });

  if (response.status === 401) handleUnauthorized(kind);

  const contentType = response.headers.get('content-type') ?? '';
  // 出错时后端返回 JSON 而非文件流，按业务错误处理
  if (contentType.includes('application/json')) {
    const body = (await response.json()) as ResEntity<unknown>;
    throw new Error(body.msg || '下载失败');
  }

  const blob = await response.blob();

  let filename: string | null = null;
  const disposition = response.headers.get('content-disposition') ?? '';
  const matched = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
  if (matched) {
    try {
      filename = decodeURIComponent(matched[1]);
    } catch {
      filename = null;
    }
  }

  return { blob, filename };
}

/** 业务接口便捷方法 */
export const api = {
  /** GET /image/list —— 大屏照片轮播数据源（含 Base64 整图，仅作旧服务端兜底） */
  getImageList: () => request<ImageItem[]>('/image/list'),
  /**
   * GET /image/screen-list —— 大屏照片墙**元信息**列表（不含 Base64）。
   *
   * `/image/list` 会把每张图的 `file_data` 整包带出来（现场 25 张照片实测 62 MB JSON），
   * 新开一块屏要先把这 62 MB 下载完再 JSON 解析完才能出第一张图——这就是「大屏同步很慢」。
   * 元信息列表只有几 KB，图片走可缓存的 `/image/raw/{id}` 直链，新屏秒级对齐。
   */
  getScreenImageList: () => request<ImageMetaItem[]>('/image/screen-list'),
  /** GET /wxconfig/getH5Config?url —— 微信签名与分享四要素 */
  getH5Config: (url: string) =>
    request<H5Config>('/wxconfig/getH5Config', { params: { url }, token: null }),
};
