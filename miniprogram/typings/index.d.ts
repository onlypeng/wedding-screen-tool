/// <reference path="./types/index.d.ts" />

/**
 * 全局 App 选项。
 *
 * 重构说明（P0-5.1 / §2.2）：身份来源由 openid 改为 JWT。
 * 全局态不再持有 openid/openidPromise，改为持有：
 * - token：USER Token（宾客链路，`Authorization: Bearer <token>`）
 * - tokenPromise：静默登录完成（并拉取用户信息）的 Promise
 * - userInfo：当前用户信息（`/wx/getUserInfo` 返回的 User）
 * - adminToken：ADMIN Token（管理链路）
 */
interface IAppOption {
  globalData: {
    token?: string
    tokenPromise?: Promise<void>
    userInfo?: WechatMiniprogram.UserInfo
    adminToken?: string
  }
  userInfoReadyCallback?: WechatMiniprogram.GetUserInfoSuccessCallback
}
