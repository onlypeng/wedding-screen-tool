/**
 * 管理端接口封装（docs/06 §9.2 公共层，对应 §4 的 44 端点）。
 *
 * 全部走 ADMIN Token，与 C 端 USER Token 隔离；adminToken 读写一律经
 * `request.ts`，本文件不直接碰 localStorage。所有权限路径由 `JwtAuthFilter`
 * 的 ADMIN 规则统一保护：`/admin/api/**`、`/media/upload|rename|delete|screen-batch`。
 *
 * 统一响应体 `{code, msg, data}`，成功码恒 200；业务负码不抛异常，
 * 由调用方读 `code` 判断。分页出参形状为 `PageResultDto{records,total,pageNum,pageSize,pages}`。
 */

import { request, requestBlob } from './request';
import { API_BASE_URL } from './config';
import type { ResEntity } from '@/types/api';
import type {
  Activity,
  ActivityAdminDto,
  ActivityInfo,
  ActivityPrize,
  ActivityWinUser,
  AdminOverviewDto,
  AdminSiteSettingDto,
  BulletPageItem,
  CatchState,
  CoverCropResult,
  CueListResult,
  DbBackupVo,
  ImageClampReportDto,
  ImageMetaDto,
  InviteRsvpItem,
  InviteRsvpStat,
  JoinAdminDto,
  LoginResult,
  MediaMetaDto,
  PageResultDto,
  PublicCue,
  PublicCueItem,
  QuizState,
  ScreenLiveStateDto,
  ScreenStatusDto,
  User,
  VoteState,
  WinnerAdminDto,
} from '@/types/models';

// ======================================================================
// 登录（沿用 /manage/login，签发 ADMIN Token；不新增 /admin/api/login）
// ======================================================================

/**
 * POST /manage/login —— 校验管理密码并签发 ADMIN Token（公开接口，无 Token）。
 *
 * <p><b>POST + body，不是 GET + query</b>：查询串里的口令会落进 access log、
 * 浏览器历史与代理日志。路径不变，白名单登记不变。
 */
export async function adminLogin(pwd: string): Promise<ResEntity<LoginResult>> {
  return request<LoginResult>('/manage/login', { method: 'POST', body: { pwd }, token: null });
}

// ======================================================================
// 概览（§4.1 #1）
// ======================================================================

/** GET /admin/api/overview —— 8 项统计数字 */
export function getOverview() {
  return request<AdminOverviewDto>('/admin/api/overview', { useAdminToken: true });
}

// ======================================================================
// 活动与奖品（§4.1 #2~#9）
// ======================================================================

/** 活动新建/更新的请求体（新增不带 id，修改带 id） */
export interface SaveActivityPayload {
  id?: number;
  activityName: string;
  code: string;
  /** 字符串时间，后端兼容 yyyy-MM-dd HH:mm[:ss] / yyyy-MM-dd（含 T 分隔） */
  activityEndDate: string;
  winNum?: number | null;
  activityDesc?: string;
}

/** GET /admin/api/activity/list —— 活动列表（含奖品数/参与数/中奖数/是否开奖） */
export function getActivityList() {
  return request<ActivityAdminDto[]>('/admin/api/activity/list', { useAdminToken: true });
}

/** POST /admin/api/activity/save —— 新建/更新活动（body 为 JSON） */
export function saveActivity(payload: SaveActivityPayload) {
  return request<Activity>('/admin/api/activity/save', {
    method: 'POST',
    body: payload,
    useAdminToken: true,
  });
}

/** POST /admin/api/activity/delete?id —— 删除活动（连带清奖品/参与/中奖记录） */
export function deleteActivity(id: number) {
  return request<string>('/admin/api/activity/delete', {
    method: 'POST',
    params: { id },
    useAdminToken: true,
  });
}

/** POST /admin/api/activity/draw?activityId=&force= —— 开奖（force=true 为重新开奖） */
export function drawActivity(activityId: number, force = false) {
  return request<WinnerAdminDto[]>('/admin/api/activity/draw', {
    method: 'POST',
    params: { activityId, force },
    useAdminToken: true,
  });
}

/** POST /admin/api/activity/reset?activityId=&clearJoin= —— 重置开奖结果（可选清参与记录） */
export function resetActivity(activityId: number, clearJoin = false) {
  return request<string>('/admin/api/activity/reset', {
    method: 'POST',
    params: { activityId, clearJoin },
    useAdminToken: true,
  });
}

/** GET /admin/api/prize/list?activityId —— 奖品列表（按排序码升序） */
export function getPrizeList(activityId: number) {
  return request<ActivityPrize[]>('/admin/api/prize/list', {
    params: { activityId },
    useAdminToken: true,
  });
}

/** 奖品新建/更新的请求体（新增不带 id，修改带 id） */
export interface SavePrizePayload {
  id?: number;
  activityId: number;
  prizeName: string;
  count: number;
  order: string;
}

/** POST /admin/api/prize/save —— 新建/更新奖品（body 为 JSON） */
export function savePrize(payload: SavePrizePayload) {
  return request<ActivityPrize>('/admin/api/prize/save', {
    method: 'POST',
    body: payload,
    useAdminToken: true,
  });
}

/** POST /admin/api/prize/delete?id —— 删除奖品（已被中奖记录占用时拒绝） */
export function deletePrize(id: number) {
  return request<string>('/admin/api/prize/delete', {
    method: 'POST',
    params: { id },
    useAdminToken: true,
  });
}

// ======================================================================
// 中奖名单（§4.1 #10~#13）
// ======================================================================

/** GET /admin/api/win/list?activityId=&page=&size= —— 中奖名单分页 */
export function getWinnerList(activityId: number | null, page = 1, size = 10) {
  return request<PageResultDto<WinnerAdminDto>>('/admin/api/win/list', {
    params: { activityId: activityId ?? undefined, page, size },
    useAdminToken: true,
  });
}

/** POST /admin/api/win/got?id=&got= —— 标记/取消领取 */
export function markWinnerGot(id: number, got: boolean) {
  return request<string>('/admin/api/win/got', {
    method: 'POST',
    params: { id, got },
    useAdminToken: true,
  });
}

/** POST /admin/api/win/revoke?id= —— 撤销单条中奖记录（名额可再抽回收） */
export function revokeWinner(id: number) {
  return request<string>('/admin/api/win/revoke', {
    method: 'POST',
    params: { id },
    useAdminToken: true,
  });
}

/** 触发浏览器本地下载（Blob → 临时 objectURL → <a download> → 释放） */
function triggerDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 2000);
}

/**
 * GET /admin/api/win/export —— 导出中奖名单 CSV。
 *
 * 经 `requestBlob` 发起（**必须携带 Authorization 头**，不能用 `<a href>` 裸链），
 * 拿到 Blob 后在前端触发下载；文件名优先用响应头的 RFC 5987 `filename*`。
 *
 * @returns 实际使用的下载文件名
 */
export async function exportWinnersCsv(
  activityId: number | null,
  fallbackName = '中奖名单.csv',
): Promise<string> {
  const { blob, filename } = await requestBlob('/admin/api/win/export', {
    params: { activityId: activityId ?? undefined },
    useAdminToken: true,
  });
  const name = filename || fallbackName;
  triggerDownload(blob, name);
  return name;
}

// ======================================================================
// 参与名单（§4.1 #14）
// ======================================================================

/** GET /admin/api/join/list?activityId=&page=&size= —— 参与名单分页 */
export function getJoinList(activityId: number | null, page = 1, size = 10) {
  return request<PageResultDto<JoinAdminDto>>('/admin/api/join/list', {
    params: { activityId: activityId ?? undefined, page, size },
    useAdminToken: true,
  });
}

// ======================================================================
// 弹幕（§4.1 #15~#17）
// ======================================================================

/**
 * GET /admin/api/bullet/list —— 弹幕分页。
 * @param flag 传 1 表示只看未封禁用户的内容
 */
export function getBulletPage(page = 1, size = 20, keyword?: string, flag?: 1) {
  return request<PageResultDto<BulletPageItem>>('/admin/api/bullet/list', {
    params: { page, size, keyword: keyword || undefined, flag },
    useAdminToken: true,
  });
}

/** POST /admin/api/bullet/delete?id —— 删除单条弹幕 */
export function deleteBullet(id: number) {
  return request<string>('/admin/api/bullet/delete', {
    method: 'POST',
    params: { id },
    useAdminToken: true,
  });
}

/** 批量清理范围：全部 / 仅被封禁用户的 / 关键词匹配的 */
export type BulletClearScope = 'all' | 'banned' | 'keyword';

/**
 * POST /admin/api/bullet/clear?scope=&keyword= —— 批量清理弹幕。
 * @returns data 为实际删除条数
 */
export function clearBullets(scope: BulletClearScope, keyword?: string) {
  return request<number>('/admin/api/bullet/clear', {
    method: 'POST',
    params: { scope, keyword: scope === 'keyword' ? keyword : undefined },
    useAdminToken: true,
  });
}

// ======================================================================
// 用户（§4.1 #18~#19）
// ======================================================================

/** GET /admin/api/user/list?page=&size=&keyword=&onlyBanned= —— 用户分页 */
export function getUserPage(page = 1, size = 20, keyword?: string, onlyBanned = false) {
  return request<PageResultDto<User>>('/admin/api/user/list', {
    params: { page, size, keyword: keyword || undefined, onlyBanned },
    useAdminToken: true,
  });
}

/** 封禁/解禁定位参数：uid 直接定位，或 bulletId 通过弹幕反查发布者（从弹幕行直达禁言） */
export interface BanUserPayload {
  uid?: number;
  bulletId?: number;
  banned: boolean;
}

/** POST /admin/api/user/ban —— 封禁/解禁用户 */
export function banUser(payload: BanUserPayload) {
  return request<string>('/admin/api/user/ban', {
    method: 'POST',
    params: { uid: payload.uid, bulletId: payload.bulletId, banned: payload.banned },
    useAdminToken: true,
  });
}

// ======================================================================
// 出席回执（RSVP，docs/05 N6 本轮补全）
// ======================================================================

/** GET /admin/api/invite/rsvp/page?page=&size=&attend= —— 回执分页（attend 可空） */
export function getRsvpPage(page = 1, size = 20, attend?: string) {
  return request<PageResultDto<InviteRsvpItem>>('/admin/api/invite/rsvp/page', {
    params: { page, size, attend: attend || undefined },
    useAdminToken: true,
  });
}

/** GET /admin/api/invite/rsvp/summary —— 回执汇总（确认组数/总人数/待定/缺席） */
export function getRsvpSummary() {
  return request<InviteRsvpStat>('/admin/api/invite/rsvp/summary', { useAdminToken: true });
}

/**
 * GET /admin/api/invite/rsvp/export —— 导出出席回执 CSV。
 *
 * 同样必须经 `requestBlob` 带 Authorization（不能用 `<a href>` 裸链）；
 * 文件名优先取响应头 RFC 5987 `filename*`。
 */
export async function exportRsvpCsv(fallbackName = '出席回执.csv'): Promise<string> {
  const { blob, filename } = await requestBlob('/admin/api/invite/rsvp/export', {
    useAdminToken: true,
  });
  const name = filename || fallbackName;
  triggerDownload(blob, name);
  return name;
}

// ======================================================================
// 地图地点（邀请函「婚礼地点」选点用）
// ======================================================================

/** 地图地点：坐标是 GCJ-02（高德）还是 BD-09（百度）由 `map.provider` 决定，这里不换算 */
export interface MapPlaceItem {
  name: string;
  address: string;
  lng: number | null;
  lat: number | null;
}

/**
 * GET /admin/api/map/search —— 地点搜索（服务端代调地图 REST）。
 *
 * <p>为什么不让地图页里的 JS API 插件去搜：高德 JS 的 AutoComplete/PlaceSearch 只认
 * 「Web端(JS API)」Key，本项目那把是「Web 服务」类型 ⇒ 一搜就 `USERKEY_PLAT_NOMATCH`。
 * 服务端 REST 是它的正经用法，也不再多暴露一次 Key。
 *
 * <p>`code !== 200` 表示**这把 Key 没走通服务端**（没配 / 平台不对 / 网络），不是「没搜到」；
 * 没搜到时是 `code === 200` + 空数组 —— 调用方据此决定要不要退回地图页内 JS 搜索。
 */
export function mapSearch(keyword: string, city?: string) {
  return request<MapPlaceItem[]>('/admin/api/map/search', {
    params: { keyword, city: city || undefined },
    useAdminToken: true,
  });
}

/** GET /admin/api/map/regeo —— 坐标 → 地点名 + 地址（「取当前地点名」） */
export function mapRegeo(lng: number, lat: number) {
  return request<MapPlaceItem>('/admin/api/map/regeo', {
    params: { lng, lat },
    useAdminToken: true,
  });
}

// ======================================================================
// 图片墙（§4.1 #20~#23）
// ======================================================================

/** GET /admin/api/image/list?page=&size= —— 图片元信息分页（url 指向 /image/raw/{id}） */
export function getImagePage(page = 1, size = 20) {
  return request<PageResultDto<ImageMetaDto>>('/admin/api/image/list', {
    params: { page, size },
    useAdminToken: true,
  });
}

/** POST /admin/api/image/upload —— multipart 上传（字段名 file，与后端 @RequestParam 对齐） */
export function uploadImage(file: File): Promise<ResEntity<string>> {
  const form = new FormData();
  form.append('file', file);
  return request<string>('/admin/api/image/upload', {
    method: 'POST',
    formData: form,
    useAdminToken: true,
  });
}

/** POST /admin/api/image/delete?id —— 删除图片（删 BLOB） */
export function deleteImage(id: number) {
  return request<string>('/admin/api/image/delete', {
    method: 'POST',
    params: { id },
    useAdminToken: true,
  });
}

/**
 * POST /admin/api/image/clamp-existing —— 存量一键治理（P0-2 收尾）。
 *
 * 把库里超过 1920 边的图按上传同一套规则<b>原地重编码</b>（id 不变，
 * share.imageUrl / 邀请函照片 / 大屏勾选全部不断引用）；本来就合规的图不动，
 * 重复调用是幂等的。响应是逐张明细 + 汇总，管理台照它汇报。
 */
export function clampExistingImages() {
  return request<ImageClampReportDto>('/admin/api/image/clamp-existing', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

/**
 * POST /admin/api/db/backup —— 立即备份数据库。
 *
 * sqlite：VACUUM INTO 在线一致性备份到 data/backup/（保留最近 10 份）；
 * MySQL：返回 kind=unsupported（备份归数据库侧职责，不假装能备）。
 */
export function backupDatabase() {
  return request<DbBackupVo>('/admin/api/db/backup', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

/** GET /admin/api/db/backups —— 已有备份列表（新的在前）。 */
export function listDbBackups() {
  return request<DbBackupVo[]>('/admin/api/db/backups', { useAdminToken: true });
}

/**
 * POST /admin/api/image/crop —— 分享封面：按选区真裁一张，并压到微信缩略图上限。
 *
 * <p><b>为什么不是「存焦点」</b>：微信抓的是 {@code og:image} 指向的那张图本身，
 * 不认识我们的焦点约定；不真裁，卡片上就还是整张原图（现场照片动辄 2MB），
 * 而微信对超限缩略图的处理是不显示 —— 表现上跟没配图一模一样。
 *
 * @param payload.id   源图 id（原图保持不动）
 * @param payload.rect 选区（相对原图，0–1），由 {@code cropRectOf(1, nr, focal)} 算出
 */
export function cropCoverImage(payload: {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  edge?: number;
  maxBytes?: number;
}) {
  const { id, ...rect } = payload;
  return request<CoverCropResult>('/admin/api/image/crop', {
    method: 'POST',
    params: { id, ...rect },
    useAdminToken: true,
  });
}

/** POST /admin/api/image/display?id= —— 通知大屏刷新图片墙（广播 code 2，无大屏在线时如实提示） */
export function pushImageDisplay(id?: number) {
  return request<string>('/admin/api/image/display', {
    method: 'POST',
    params: { id: id ?? undefined },
    useAdminToken: true,
  });
}

// ======================================================================
// C 端公开查询（历史保留：非 ADMIN，走 USER/公开链路）
// ======================================================================

/** GET /activity/getActivityPrizes?code —— 活动详情 + 奖品列表（公开） */
export function getActivityInfo(code: string) {
  return request<ActivityInfo>('/activity/getActivityPrizes', {
    params: { code },
    token: null,
  });
}

/** GET /activity/getActivityWinList?code —— 中奖人名单（公开） */
export function getActivityWinList(code: string) {
  return request<ActivityWinUser[]>('/activity/getActivityWinList', {
    params: { code },
    token: null,
  });
}

// ======================================================================
// 展示工具（格式化为可读文案；供各 Tab 复用）
// ======================================================================

/** 图片直链绝对地址（后端返回相对路径 /image/raw/{id}，拼上 API_BASE_URL 供 <img src>） */
export function imageRawSrc(url: string, id: number): string {
  const base = API_BASE_URL.replace(/\/+$/, '');
  const path = url && url.trim() ? url : `/image/raw/${id}`;
  return /^https?:\/\//.test(path) ? path : `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * 头像绝对地址（用户表、弹幕列表、榜单通用）。
 *
 * <p>为什么不能直接用 {@link imageRawSrc} 或干脆把库里的值塞给 `<img src>`：
 * 用户表里的 `avatarUrl` <b>可能是三种东西</b> ——
 * 相对直链 `/avatar/raw/{uid}`（现在的写法）、历史遗留的 `/image/raw/{id}`、
 * 以及老数据里的微信外链 `https://thirdwx.qlogo.cn/…`。前两种是<b>相对路径</b>，
 * 直接喂给 `<img>` 时浏览器按「当前页 origin」解析：管理台同源部署时碰巧能通，
 * 一旦前端与后端不同源就整排裂图 —— 而它不报错、不触发报警，只表现为「头像不显示」。
 *
 * <p>统一在这里补全 origin，调用方不必知道后端把头像存在哪。
 *
 * @param raw 库里的原始值（允许空 / undefined）
 * @returns 可直接用于 `src` 的绝对地址；空值返回空串，由调用方决定兜底显示什么
 */
export function absAssetUrl(raw?: string | null): string {
  const v = (raw ?? '').trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  const base = API_BASE_URL.replace(/\/+$/, '');
  return `${base}${v.startsWith('/') ? v : `/${v}`}`;
}

/** {@link absAssetUrl} 的具名别名：头像用它读起来更直白 */
export const avatarSrc = absAssetUrl;

/**
 * 图片**缩略图**绝对地址（列表页专用）。
 *
 * <p>为什么列表不能直连原图：现场 25 张照片里就有 21 MB 的 PNG，而三联缩略、照片列表、
 * 媒体库格子都只有一两百像素——一张列表要下几十 MB，表现是「半天出不来、个别格子一直空着」。
 * 服务端按需缩放并缓存；缩不了（如 HEIC）会自动退回原图，不会出现裂图。
 *
 * <p>**全屏位置仍然用原图**：大屏轮播、本机预览（{@link imageRawSrc}）。
 *
 * @param id 图片 id
 * @param w  期望最长边像素（服务端夹到 64–1280）
 */
export function imageThumbSrc(id: number, w = 480): string {
  const base = API_BASE_URL.replace(/\/+$/, '');
  return `${base}/image/thumb/${id}?w=${w}`;
}

/** 字节数格式化为可读大小（`1024 → '1.0 KB'`） */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '-';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

/** 把后端日期串格式化为 `yyyy-MM-dd HH:mm`（无法解析时原样返回） */
export function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 后端日期串 → `<input type="datetime-local">` 需要的 `yyyy-MM-ddTHH:mm`（本地时区） */
export function toDateTimeLocal(value?: string | null): string {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// ======================================================================
// 曲库（§4.4，7 端点）—— PORT-AD-4
// ======================================================================

/**
 * GET /media/list —— 曲目/视频元信息列表（不含字节）。
 * @param kind       audio / video；不传表示全部
 * @param screenOnly 只看已加入「大屏专用库」的资源
 */
export function getMediaList(kind?: string, screenOnly = false) {
  return request<MediaMetaDto[]>('/media/list', {
    params: { kind: kind || undefined, screenOnly },
    useAdminToken: true,
  });
}

/** GET /media/meta?id —— 单条元信息 */
export function getMediaMeta(id: number) {
  return request<MediaMetaDto>('/media/meta', { params: { id }, useAdminToken: true });
}

/**
 * POST /media/upload —— 上传音频/视频（multipart，字段名 file；可选 name / durationMs）。
 *
 * durationMs 由前端经 `<audio>` 元数据探测后回填（探测失败不阻断上传，后端允许为空）。
 */
export function uploadMedia(file: File, name?: string, durationMs?: number) {
  const form = new FormData();
  form.append('file', file);
  if (name) form.append('name', name);
  if (durationMs && durationMs > 0) form.append('durationMs', String(Math.round(durationMs)));
  return request<MediaMetaDto>('/media/upload', {
    method: 'POST',
    formData: form,
    useAdminToken: true,
  });
}

/** POST /media/rename?id=&name= —— 改展示名 */
export function renameMedia(id: number, name: string) {
  return request<MediaMetaDto>('/media/rename', {
    method: 'POST',
    params: { id, name },
    useAdminToken: true,
  });
}

/** POST /media/delete?id= —— 删除（盘上文件与记录一并清掉） */
export function deleteMedia(id: number) {
  return request<string>('/media/delete', {
    method: 'POST',
    params: { id },
    useAdminToken: true,
  });
}

/** POST /media/screen-batch?ids=&enabled= —— 批量加入/移出「大屏专用库」 */
export function setMediaScreenBatch(ids: number[], enabled: boolean) {
  return request<number>('/media/screen-batch', {
    method: 'POST',
    params: { ids: ids.join(','), enabled },
    useAdminToken: true,
  });
}

// ======================================================================
// 站点设置（§4.2，3 端点）—— 邀请函 / 大屏展示配置的读写（PORT-AD-4）
// ======================================================================

/** GET /admin/api/setting/public —— 生效配置 + 原始覆盖值（敏感项已抹除） */
export function getSiteSetting() {
  return request<AdminSiteSettingDto>('/admin/api/setting/public', { useAdminToken: true });
}

/**
 * POST /admin/api/setting/public —— 保存配置补丁（只带改动过的字段）。
 * 含 screen 非静默字段（template/effect/fit/musicUrl…）时后端会广播 code 2，
 * 在线大屏随即重拉配置（3s 内生效）。
 */
export function saveSiteSetting(patch: unknown) {
  return request<AdminSiteSettingDto>('/admin/api/setting/public', {
    method: 'POST',
    body: patch,
    useAdminToken: true,
  });
}

/** POST /admin/api/setting/reset —— 恢复 yaml 默认（删除全部后台覆盖值） */
export function resetSiteSetting() {
  return request<AdminSiteSettingDto>('/admin/api/setting/reset', {
    method: 'POST',
    body: {},
    useAdminToken: true,  });
}

// ======================================================================
// 大屏控制（§4.5，6 端点）—— PORT-AD-4
// ======================================================================

/** GET /admin/api/screen/status —— 在线台数 / 弹幕开关 / 正在展示的内容 */
export function getScreenStatus() {
  return request<ScreenStatusDto>('/admin/api/screen/status', { useAdminToken: true });
}

/** POST /admin/api/screen/bullet-switch?enabled= —— 弹幕开关（服务端生效 + 广播 code 6） */
export function screenBulletSwitch(enabled: boolean) {
  return request<boolean>('/admin/api/screen/bullet-switch', {
    method: 'POST',
    params: { enabled },
    useAdminToken: true,
  });
}

/**
 * POST /admin/api/screen/shake-switch?enabled= —— 「全场摇一摇」现场开关。
 *
 * 与弹幕开关的区别：**没有独立的 WS 指令**。摇一摇的状态本来就随 code 23 每 500ms 推一次，
 * 服务端下一次 tick 就会把 enabled=false 连同收摊后的空榜单送到所有屏，所以这里只需等它。
 */
export function screenShakeSwitch(enabled: boolean) {
  return request<boolean>('/admin/api/screen/shake-switch', {
    method: 'POST',
    params: { enabled },
    useAdminToken: true,
  });
}

/** POST /admin/api/screen/shake-reset —— 恢复摇一摇现场开关到站点配置的（生效）值 */
export function screenShakeReset() {
  return request<boolean>('/admin/api/screen/shake-reset', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

/**
 * POST /admin/api/screen/shake-start —— 司仪「开始新一轮」。
 *
 * 手动模式下这是唯一的开局入口；自动模式下它是「提前结束当前轮并立刻开新一轮」。
 * 返回值：code 恒 200（被拒绝时 msg 会说明「为什么点不动」和「下一步该做什么」，
 * 前端直接把 msg 弹出来即可，不要当成错误）。
 */
export function screenShakeStart() {
  return request<string>('/admin/api/screen/shake-start', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

/** POST /admin/api/screen/shake-stop —— 司仪「结束本轮」：立刻结算，不等倒计时走完 */
export function screenShakeStop() {
  return request<string>('/admin/api/screen/shake-stop', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

/**
 * POST /admin/api/screen/shake-manual?manual= —— 切换开轮模式。
 *
 * true = 手动（司仪点开始才开轮）；false = 自动循环（一轮结束自动开下一轮，默认）。
 * 它**不参与**「能不能摇」的判定，只管「轮次由谁开始」。
 */
export function screenShakeManual(manual: boolean) {
  return request<boolean>('/admin/api/screen/shake-manual', {
    method: 'POST',
    params: { manual },
    useAdminToken: true,
  });
}

/** POST /admin/api/screen/announce —— 主持人公告（body {text}，空串=关闭；广播 code 4） */
export function screenAnnounce(text: string) {
  return request<string | null>('/admin/api/screen/announce', {
    method: 'POST',
    body: { text },
    useAdminToken: true,
  });
}

/** POST /admin/api/screen/clear-bullet —— 清空大屏正在飘的弹幕（广播 code 3） */
export function screenClearBullet() {
  return request<string>('/admin/api/screen/clear-bullet', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

/** POST /admin/api/screen/refresh-image —— 让大屏重拉图片墙与配置（广播 code 2） */
export function screenRefreshImage() {
  return request<string>('/admin/api/screen/refresh-image', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

/** 大屏展示用的轻量中奖条目（不含 openid 等敏感字段） */
export interface WinnerPushItem {
  userName: string;
  prizeName: string;
  avatarUrl?: string | null;
}

/** POST /admin/api/screen/show-winners —— 推送中奖名单（结构同上；空数组=关闭；广播 code 5） */
export function screenShowWinners(winners: WinnerPushItem[]) {
  return request<string>('/admin/api/screen/show-winners', {
    method: 'POST',
    body: winners,
    useAdminToken: true,
  });
}

// ----------------------------------------------------------------------
// 大屏控制一期扩展（docs/08 §2.1 #2~#7）—— SC1-BE-2
// ----------------------------------------------------------------------

/** 媒体跳转类型：music=背景音乐歌单 / video=正在推送的视频 */
export type ScreenMediaKind = 'music' | 'video';

/**
 * POST /admin/api/screen/media-seek —— 把大屏某路媒体的播放头拨到指定秒数（广播 code 10）。
 * @param current 目标秒数（0 起算；越界后端返回 code -1）
 */
export function screenMediaSeek(type: ScreenMediaKind, current: number) {
  return request<string>('/admin/api/screen/media-seek', {
    method: 'POST',
    params: { type, current },
    useAdminToken: true,
  });
}

/** 音乐走带动作：上一曲 / 下一曲 / 暂停 / 继续 / 停止 */
export type ScreenMusicAction = 'prev' | 'next' | 'pause' | 'resume' | 'stop';

/** POST /admin/api/screen/music-ctrl?action= —— 背景音乐走带（广播 code 12） */
export function screenMusicCtrl(action: ScreenMusicAction) {
  return request<string>('/admin/api/screen/music-ctrl', {
    method: 'POST',
    params: { action },
    useAdminToken: true,
  });
}

/**
 * POST /admin/api/screen/music?url=&name= —— 向大屏推送指定音乐（广播 code 11）。
 * `url` 传空表示停止推送、歌单接回。
 */
export function screenMusicPush(url: string, name = '') {
  return request<string>('/admin/api/screen/music', {
    method: 'POST',
    params: { url: url || '', name },
    useAdminToken: true,
  });
}

/**
 * 照片墙走带动作：暂停 / 恢复自动轮播 / 停止（隐藏照片层）/ 恢复显示。
 *
 * `hide` 与 `pause` 的区别：pause 只停住翻页节拍、画面仍停在当前张；
 * `hide` 是把大屏照片整层收起（背景 / 弹幕 / 公告照常）。
 */
export type ScreenPhotoAction = 'pause' | 'resume' | 'hide' | 'show';

/** POST /admin/api/screen/photo-ctrl?action= —— 照片墙暂停/恢复/隐藏/显示（广播 code 14） */
export function screenPhotoCtrl(action: ScreenPhotoAction) {
  return request<string>('/admin/api/screen/photo-ctrl', {
    method: 'POST',
    params: { action },
    useAdminToken: true,
  });
}

/** POST /admin/api/screen/photo-jump?index= —— 照片墙手动跳转到第 index 张（0 起；广播 code 14） */
export function screenPhotoJump(index: number) {
  return request<string>('/admin/api/screen/photo-jump', {
    method: 'POST',
    params: { index },
    useAdminToken: true,
  });
}

/** POST /admin/api/screen/bullet-reset —— 恢复观众弹幕到 site.features.send-bullet 默认值（广播 code 6） */
export function screenBulletReset() {
  return request<boolean>('/admin/api/screen/bullet-reset', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

/**
 * POST /admin/api/image/screen-batch?ids=&enabled= —— 批量把图片设/取消「进大屏照片墙轮播」。
 * @returns data 为受影响条数
 */
export function setImageScreenBatch(ids: number[], enabled: boolean) {
  return request<number>('/admin/api/image/screen-batch', {
    method: 'POST',
    params: { ids: ids.join(','), enabled },
    useAdminToken: true,
  });
}

/** 媒体直链绝对地址（后端返回相对路径 /media/raw/{id}，拼上 API_BASE_URL 供 <audio>/<a>） */
export function mediaRawSrc(url: string, id: number): string {
  const base = API_BASE_URL.replace(/\/+$/, '');
  const path = url && url.trim() ? url : `/media/raw/${id}`;
  return /^https?:\/\//.test(path) ? path : `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

/**
 * GET /admin/api/image/screen-list —— **与大屏同一份照片墙清单**（同库同序，且已按
 * 「标记优先、无标记则退回全部」收敛）。
 *
 * <p>为什么不用 {@link getImagePage}：那是图片库分页（含未标记的照片、集合不同），
 * 控制台按它的下标高亮「当前张」就会与大屏正在放的那张对不上。
 */
export function getScreenPhotoWall() {
  return request<ImageMetaDto[]>('/admin/api/image/screen-list', { useAdminToken: true });
}

// ======================================================================
// 统一媒体库（docs/11 §1.3，3 端点）：分组/标签/大屏可用的元信息维护
// ======================================================================

/**
 * 图片 meta / 媒体 meta 的补丁载荷。语义「**省略=不动，空串=清空**」：
 * 字段为 `undefined` 时前端**不下发**该参数（后端按省略处理，绝不误抹）；
 * 传空串表示清空。`screenEnabled` 为 `undefined` 时不触碰。
 */
export interface MediaMetaPatch {
  groupName?: string;
  tags?: string;
  screenEnabled?: boolean;
}

/** 把「已定义字段」拼成 query params（undefined 直接跳过 → 后端视为省略） */
function metaParams(id: number, patch: MediaMetaPatch): Record<string, string | number | boolean> {
  const params: Record<string, string | number | boolean> = { id };
  if (patch.groupName !== undefined) params.groupName = patch.groupName;
  if (patch.tags !== undefined) params.tags = patch.tags;
  if (patch.screenEnabled !== undefined) params.screenEnabled = patch.screenEnabled;
  return params;
}

/**
 * POST /admin/api/image/meta?id=&groupName=&tags=&screenEnabled= —— 改图片分组/标签/大屏可用（C-1）。
 * @returns 更新后的 {@link ImageMetaDto}
 */
export function updateImageMeta(id: number, patch: MediaMetaPatch) {
  return request<ImageMetaDto>('/admin/api/image/meta', {
    method: 'POST',
    params: metaParams(id, patch),
    useAdminToken: true,
  });
}

/**
 * POST /admin/api/image/rename?id=&filename= —— 改图片文件名（C-2）。
 * 只改展示文件名，`/image/raw/{id}` 直链不变。
 * @returns 更新后的 {@link ImageMetaDto}
 */
export function renameImage(id: number, filename: string) {
  return request<ImageMetaDto>('/admin/api/image/rename', {
    method: 'POST',
    params: { id, filename },
    useAdminToken: true,
  });
}

/**
 * POST /admin/api/media/meta?id=&groupName=&tags=&screenEnabled= —— 改音/视频分组/标签/大屏可用（C-3）。
 * 注意路径为 **POST**，与公开 `GET /media/meta` 不冲突。
 * @returns 更新后的 {@link MediaMetaDto}
 */
export function updateMediaMeta(id: number, patch: MediaMetaPatch) {
  return request<MediaMetaDto>('/admin/api/media/meta', {
    method: 'POST',
    params: metaParams(id, patch),
    useAdminToken: true,
  });
}

/** 从 URL 推断下载兜底名（取最后一段路径，去掉 query） */
function filenameFromUrl(url: string, fallback: string): string {
  try {
    const path = url.split('?')[0];
    const last = path.split('/').filter(Boolean).pop();
    return last || fallback;
  } catch {
    return fallback;
  }
}

/**
 * 下载单张图片（`/image/raw/{id}` 公开读）。
 *
 * 走 `requestBlob` fetch 成 Blob 再本地触发下载（**不能用裸 `<a href>`**，否则无法可靠指定
 * 下载文件名）。批量下载由调用方循环本函数（**不打包 zip**，docs/11 §1.3 D7）。
 *
 * @returns 实际使用的下载文件名
 */
export async function downloadImage(url: string, filename: string): Promise<string> {
  const { blob } = await requestBlob(url || '', { token: null });
  const name = filename || filenameFromUrl(url, 'image');
  triggerDownload(blob, name);
  return name;
}

/**
 * 下载单个媒体（音频/视频，`/media/raw/{id}` 公开读）。
 * 与 {@link downloadImage} 同策略：fetch → Blob → objectURL → `<a download>`。
 *
 * @returns 实际使用的下载文件名
 */
export async function downloadMedia(url: string, filename: string): Promise<string> {
  const { blob } = await requestBlob(url || '', { token: null });
  const name = filename || filenameFromUrl(url, 'media');
  triggerDownload(blob, name);
  return name;
}

// ======================================================================
// 视频推送与走带（docs/08 §2.1 #8/#9，二期 SC2-BE-1）
// ======================================================================

/** 视频播放方式：full=整屏铺满（z30）/ window=居中窗口（z20） */
export type ScreenVideoMode = 'full' | 'window';

/** 视频走带动作：上一片 / 下一片 / 暂停 / 继续 / 停止 */
export type ScreenVideoAction = 'prev' | 'next' | 'pause' | 'resume' | 'stop';

/** 推送视频的参数（url 传空 = 停止播放） */
export interface PushVideoOptions {
  /** 视频地址，通常来自视频库（/media/raw/{id}）；空串 = 收起视频 */
  url: string;
  /** 播放方式（双击选片 / 走带播放用它） */
  mode: ScreenVideoMode;
  /** 视频名（大屏角标） */
  name?: string;
  /** 是否循环（不传时后端按方式取默认：窗口=循环、整屏=不循环） */
  loop?: boolean;
  /** 是否静音推送 */
  muted?: boolean;
  /** 是否自动暂停背景音乐（默认开） */
  pauseMusic?: boolean;
}

/** POST /admin/api/screen/video —— 推送/停止视频（广播 code 7） */
export function screenVideo(options: PushVideoOptions) {
  return request<string>('/admin/api/screen/video', {
    method: 'POST',
    params: {
      url: options.url ?? '',
      mode: options.mode,
      name: options.name ?? '',
      loop: options.loop,
      muted: options.muted,
      pauseMusic: options.pauseMusic,
    },
    useAdminToken: true,
  });
}

/** POST /admin/api/screen/video-ctrl?action= —— 推送视频走带（广播 code 13） */
export function screenVideoCtrl(action: ScreenVideoAction) {
  return request<string>('/admin/api/screen/video-ctrl', {
    method: 'POST',
    params: { action },
    useAdminToken: true,
  });
}

// ======================================================================
// 资源缓存同步（docs/08 §8.3 SC3-BE-3，三期）
// ======================================================================

/** POST /admin/api/screen/cache-sync —— 通知在线大屏预取资源（广播 code 15，幂等） */
export function screenCacheSync() {
  return request<string>('/admin/api/screen/cache-sync', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

/** POST /admin/api/screen/cache-clear —— 清理所有大屏本地缓存（广播 code 16） */
export function screenCacheClear() {
  return request<string>('/admin/api/screen/cache-clear', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

// ======================================================================
// 大屏实时快照（docs/08 §8.3 SC3-BE-2，三期）
// ======================================================================

/**
 * GET /admin/api/screen/live-state —— 大屏「正在播放」实时快照（1s 轻量轮询降级用）。
 *
 * @param peek true = 只读不续期（诊断/探针）；false（默认）= 轮询即「有人在看」，续期控制器心跳
 */
export function getScreenLiveState(peek = false) {
  return request<ScreenLiveStateDto>('/admin/api/screen/live-state', {
    params: peek ? { peek: true } : undefined,
    useAdminToken: true,
  });
}

// ======================================================================
// 环节台（docs/08 §2.2，二期 SC2-BE-2）
// ======================================================================

/** GET /admin/api/cue/list —— 环节编排 + 当前激活环节 */
export function getCueList() {
  return request<CueListResult>('/admin/api/cue/list', { useAdminToken: true });
}

/**
 * POST /admin/api/cue/save —— 保存环节编排（整体替换 list，派生字段 musicUrl/musicName 剔除后入库）。
 * 保存即广播 code 2（大屏重拉 cue 段），返回同 `cue/list` 的 data。
 */
export function saveCue(cue: Pick<PublicCue, 'list'>) {
  return request<CueListResult>('/admin/api/cue/save', {
    method: 'POST',
    body: { cue: { list: cue.list } },
    useAdminToken: true,
  });
}

/**
 * POST /admin/api/cue/start?id= —— 切入环节（`id=ceremony` 为仪式模式）。
 * 服务端改公告/弹幕并广播 code 8（{cueId,action:"start"}）。
 */
export function startCue(id: string) {
  return request<string>('/admin/api/cue/start', {
    method: 'POST',
    params: { id },
    useAdminToken: true,
  });
}

/** POST /admin/api/cue/stop —— 结束当前环节（按切入前快照回落；广播 code 8 action=stop） */
export function stopCue() {
  return request<string>('/admin/api/cue/stop', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

/** 保存仪式模式设置（`setting/public {cue:{ceremony}}`；深合并）+ 返回生效配置 */
export function saveCeremony(ceremony: PublicCue['ceremony']) {
  return saveSiteSetting({ cue: { ceremony } });
}

/** 环节条目（新增时用；id 由调用方生成） */
export type CueItem = PublicCueItem;

// ======================================================================
// 互动游戏控制台（管理台「互动游戏」Tab；**不属于现场快捷区**）
// ======================================================================
//
// 为什么独立一组：这三款玩法都要「设题目 + 设时长 + 开始/结束/公布」，
// 操作比现场快捷（弹幕/摇一摇那种一键动作）复杂得多，塞进大屏控制那一页会把
// 快捷区挤垮。接口也独立在 /admin/api/games/** 下（同样受 ADMIN 保护）。
//
// 所有接口**被拒绝时也返回 200**，msg 里说清「为什么点不动 / 下一步该做什么」，
// 调用方直接把 msg 显示出来即可 —— 弹红色错误框会把处置说明盖住。

/**
 * 公开读：拿某款玩法的当前状态（四个端点都是公开读，无需 Token）。
 *
 * <p>`shake` 也走这里（2026-11-07）：互动控制台要把「▶ 新一轮 / ■ 结束」合成一枚
 * 按状态切换的按钮，就得知道服务端的 `running` —— 与另外三款同形，没必要单开一条。
 */
export function gameState(kind: 'quiz' | 'catch' | 'vote' | 'shake') {
  return request<unknown>(`/${kind}/state`, { method: 'GET' });
}

export function gameQuizStart(body: {
  question?: string;
  options?: string[];
  answerIndex?: number;
  durationSec?: number;
}) {
  return request<QuizState>('/admin/api/games/quiz/start', {
    method: 'POST',
    body,
    useAdminToken: true,
  });
}

export function gameQuizStop() {
  return request<QuizState>('/admin/api/games/quiz/stop', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

/** 公布答案：大屏把正确项标出来 */
export function gameQuizReveal() {
  return request<QuizState>('/admin/api/games/quiz/reveal', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

/** 收起大屏上的问答层（清掉榜单，回到未开局） */
export function gameQuizClear() {
  return request<QuizState>('/admin/api/games/quiz/clear', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

/** 现场开关：此刻开不开（致辞等环节一键静音） */
export function gameQuizSwitch(on: boolean) {
  return request<boolean>(`/admin/api/games/quiz/switch?on=${on ? 'true' : 'false'}`, {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

export function gameCatchStart(body: { durationSec?: number }) {
  return request<CatchState>('/admin/api/games/catch/start', {
    method: 'POST',
    body,
    useAdminToken: true,
  });
}

export function gameCatchStop() {
  return request<CatchState>('/admin/api/games/catch/stop', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

export function gameCatchClear() {
  return request<CatchState>('/admin/api/games/catch/clear', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

export function gameCatchSwitch(on: boolean) {
  return request<boolean>(`/admin/api/games/catch/switch?on=${on ? 'true' : 'false'}`, {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

export function gameVoteStart(body: {
  question?: string;
  optionA?: string;
  optionB?: string;
  durationSec?: number;
}) {
  return request<VoteState>('/admin/api/games/vote/start', {
    method: 'POST',
    body,
    useAdminToken: true,
  });
}

/** 结束并公布结果（到点自动结算也会公布，不必手动点） */
export function gameVoteStop() {
  return request<VoteState>('/admin/api/games/vote/stop', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

export function gameVoteClear() {
  return request<VoteState>('/admin/api/games/vote/clear', {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}

export function gameVoteSwitch(on: boolean) {
  return request<boolean>(`/admin/api/games/vote/switch?on=${on ? 'true' : 'false'}`, {
    method: 'POST',
    body: {},
    useAdminToken: true,
  });
}
