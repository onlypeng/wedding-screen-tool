/**
 * Token 存储层（§5.6）。
 *
 * - USER Token（宾客链路）：key = `token`
 * - ADMIN Token（管理链路）：key = `adminToken`
 *
 * 统一通过 `wx.*StorageSync` 读写，保证与 `globalData` 同步的来源唯一（storage 为真源）。
 */

const TOKEN_KEY = 'token'
const ADMIN_TOKEN_KEY = 'adminToken'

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

/** 读取 ADMIN Token（未登录返回空字符串） */
export function getAdminToken(): string {
    return wx.getStorageSync(ADMIN_TOKEN_KEY) || ''
}

/** 写入 ADMIN Token */
export function setAdminToken(token: string): void {
    wx.setStorageSync(ADMIN_TOKEN_KEY, token)
}

/** 清除 ADMIN Token */
export function clearAdminToken(): void {
    wx.removeStorageSync(ADMIN_TOKEN_KEY)
}
