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
  /**
   * 心跳（客户端→后端，任何角色都发）。
   *
   * 后端不响应它，只拿它续期「这块屏还活着」的判断：掉线的屏不会发 WebSocket 关闭帧，
   * 只能靠「多久没听到它说话」把它从在线台数里剔掉。后端**只统计上行**，
   * 自己下发的广播不算（否则「一直在给它发消息」就等于「它一直活着」，幽灵永远清不掉）。
   */
  PING: 18,
  /** 管理台状态推送（后端→管理台，data 为 ScreenStatusDto JSON）—— 一期（PRD 置二期，一期已建通道） */
  CONSOLE_STATUS: 20,
  /**
   * 大屏状态快照（后端→所有大屏与预览窗，data 为 ScreenSnapshotDto JSON）。
   *
   * 这是「大屏服务持有唯一权威状态」的下行通道：下发的对象是**状态本身**而非「动作」。
   * 现场大屏与控制台预览窗收到的是同一份快照，因此两者逐帧一致；
   * 任何一块屏刷新/重连后拿到最新快照即可对齐，不会再「瞬时指令丢失、画面回到默认态」。
   */
  SCREEN_SNAPSHOT: 21,
  /**
   * 摇一摇实时状态（后端 → 大屏 / 预览窗，data 为 ShakeStateDto JSON）。
   *
   * <p>**不进快照**：摇动是**高频事件**（30 秒里几百人各摇几十次），
   * 每条上报都推快照会把 {@code rev} 刷到天上去、也会压垮大屏。
   * 服务端把它聚合成「整轮状态」，按 500ms 节流且有变化才推，因此它天然是一份
   * 可被覆盖的**状态**（重连后拿到最新一帧就够）。
   */
  SHAKE: 23,
  /** 默契问答实时状态（后端 → 大屏，data 为 QuizStateDto JSON） */
  QUIZ: 24,
  /** 接福气实时状态（后端 → 大屏，data 为 CatchStateDto JSON） */
  CATCH: 25,
  /** 心动投票实时状态（后端 → 大屏，data 为 VoteStateDto JSON） */
  VOTE: 26,
} as const;
