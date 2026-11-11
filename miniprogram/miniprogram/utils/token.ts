/**
 * Token 存储层（§5.6）。
 *
 * 只有一条链路：**USER Token**（宾客链路），key = `token`。
 *
 * 管理链路（ADMIN Token）已从小程序移除 —— 现场管理全部收在电脑上的管理台里，
 * 手机端不再持有任何管理凭证。
 *
 * 统一通过 `wx.*StorageSync` 读写，保证与 `globalData` 同步的来源唯一（storage 为真源）。
 */

const TOKEN_KEY = 'token'

/** 读取 USER Token（未登录返回空字符串） */
export function getToken(): string {
    return wx.getStorageSync(TOKEN_KEY) || ''
}

/** 写入 USER Token */
export function setToken(token: string): void {
    wx.setStorageSync(TOKEN_KEY, token)
}

/** 清除 USER Token */
export function clearToken(): void {
    wx.removeStorageSync(TOKEN_KEY)
}
