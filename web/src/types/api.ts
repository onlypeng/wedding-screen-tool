/** 统一响应体 / WS 消息 / 业务语义码 */

/** 后端统一响应体：{ code, msg, data }；成功码恒为 200 */
export interface ResEntity<T = unknown> {
  code: number;
  msg: string;
  data: T;
}

/** getActivityStatus 的业务码（HTTP 200 下的 body.code），非 HTTP 状态码 */
export type ActivityStatusCode = 0 | 1 | 2 | 3;

/** WebSocket 消息体（后端广播） */
export interface WsMessage<T = unknown> {
  code: number;
  msg: string;
  data: T | null;
}

/**
 * WS 消息 code 常量（docs/06 §6.1 code 1~6 + docs/08 §3.2 一期扩展 7~17/20）。
 *
 * 一期实际下发/消费：10/11/12/14/17/20（+ 既有 1~6）；7/8/13/15/16 为二/三期保留，
 * 大屏端对未知 code 静默忽略（向后兼容惯例，§3.2 兼容红线）。
 */
export const WS_CODE = {
  /** 连接成功 */
  CONNECTED: 200,
  /** 弹幕广播（data 为 BulletPayload 的 JSON 字符串） */
  BULLET: 1,
  /** 图片刷新 / 配置有变（大屏重拉 /config/public 与图片列表） */
  UPDATE_IMG: 2,
  /** 清空弹幕（管理台触发，大屏清空当前飘动弹幕） */
  CLEAR_BULLET: 3,
  /** 主持人公告（data 为公告文本，空串=关闭） */
  ANNOUNCE: 4,
  /** 展示中奖名单（data 为 [{userName,prizeName}] 的 JSON 字符串，空数组=关闭） */
  SHOW_WINNERS: 5,
  /** 弹幕开关（data 为 "true"/"false" 字符串） */
  BULLET_SWITCH: 6,
  /** 播放 / 停止视频（data 为 {url,mode,name,loop,muted,pauseMusic} JSON）—— 二期 */
  VIDEO: 7,
  /** 环节切换（data 为 {cueId,action,restore?} JSON）—— 二期 */
  CUE: 8,
  /** 照片墙进度上报（大屏→转发→管理台，{hash,index,fx,ts}）—— 三期 */
  PROGRESS: 9,
  /** 媒体跳转（管理台→大屏，data 为 {type,current} JSON）—— 一期 */
  MEDIA_SEEK: 10,
  /** 推送指定音乐（管理台→大屏，data 为 {url,name} JSON；url 空=停止）—— 一期 */
  MUSIC_PUSH: 11,
  /** 音乐控制（管理台→大屏，data 为 {action} JSON；prev/next/pause/resume/stop）—— 一期 */
  MUSIC_CTRL: 12,
  /** 视频控制（管理台→大屏，data 为 {action} JSON）—— 二期 */
  VIDEO_CTRL: 13,
  /** 照片墙控制/跳转（管理台→大屏，data 为 {action,index?} JSON）—— 一期 */
  PHOTO_CTRL: 14,
  /** 缓存同步（管理台→大屏，预取资源）—— 三期 */
  CACHE_SYNC: 15,
  /** 清理缓存（管理台→大屏）—— 三期 */
  CACHE_CLEAR: 16,
  /** 媒体状态上报（大屏→转发→管理台，data 为 {music?,video?} JSON）—— 一期 */
  MEDIA_STATE: 17,
  /** 管理台状态推送（后端→管理台，data 为 ScreenStatusDto JSON）—— 一期（PRD 置二期，一期已建通道） */
  CONSOLE_STATUS: 20,
} as const;
