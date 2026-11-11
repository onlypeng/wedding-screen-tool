/// <reference path="./types/index.d.ts" />

/**
 * 全局 App 选项。
 *
 * 重构说明（P0-5.1 / §2.2）：身份来源由 openid 改为 JWT。
 * 全局态不再持有 openid/openidPromise，改为持有：
 * - token：USER Token（宾客链路，`Authorization: Bearer <token>`）
 * - tokenPromise：静默登录完成（并拉取用户信息）的 Promise
 * - userInfo：当前用户信息（`/wx/getUserInfo` 返回的 User）
 *
 * 管理链路的 adminToken 已随「小程序不含后台管理」一并移除：
 * 现场管理（中奖核销 / 弹幕禁言 / 照片筛图 / 大屏控制）全部收在电脑上的管理台里。
 */
interface IAppOption {
  globalData: {
    token?: string
    tokenPromise?: Promise<void>
    userInfo?: WechatMiniprogram.UserInfo
  }
  userInfoReadyCallback?: WechatMiniprogram.GetUserInfoSuccessCallback
  /** 静默登录（可重复调用以重试）。定义在 app.ts，但 App 的类型在这里 */
  ensureLogin: () => Promise<void>
}
