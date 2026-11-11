import api from './loginApi'
import { resolveUrl } from './siteConfig'
import { uploadWithAuth } from './upload'

const app = getApp<IAppOption>()

/**
 * 是否已在这一端填过昵称。
 *
 * 只判昵称不判头像：大屏弹幕上最影响「认得出是谁」的是名字，
 * 没头像最多显示占位图，仍然算「有资料」。
 */
export function hasProfile(): boolean {
    const u: any = app.globalData.userInfo
    return !!(u && u.nickName)
}

/** 本地缓存里的昵称（用于输入框初值） */
export function nickName(): string {
    const u: any = app.globalData.userInfo
    return (u && u.nickName) || ''
}

/** 本地缓存里的头像（已是本站可访问地址，或历史留下的外链） */
export function avatarUrl(): string {
    const u: any = app.globalData.userInfo
    if (!u || !u.avatarUrl) return ''
    return resolveUrl(u.avatarUrl)
}

/**
 * 保存昵称。
 *
 * 走 `POST /wx/login`（资料更新接口）。头像与昵称是**两次独立提交** ——
 * 后端的语义是「省略 = 不改」，所以只传 nickName 不会把已有头像冲掉。
 */
export function saveNickName(name: string): Promise<boolean> {
    const nick = (name || '').trim()
    if (!nick) return Promise.resolve(false)
    return api.login({ nickName: nick })
        .then((res) => {
            if (res && res.code == 200) {
                app.globalData.userInfo = Object.assign({}, app.globalData.userInfo, { nickName: nick })
                return true
            }
            wx.showToast({ title: (res && res.msg) || '保存失败', icon: 'none' })
            return false
        })
        .catch(() => {
            wx.showToast({ title: '网络异常，保存失败', icon: 'none' })
            return false
        })
}

/**
 * 上传头像，返回可长期使用的直链。
 *
 * <b>为什么必须落到服务端：</b>微信的头像填写能力（`open-type="chooseAvatar"`）给的是
 * **本地临时文件路径**（wxfile://…）—— 它既会随着小程序销毁失效，也**给不了大屏**：
 * 大屏拿这个地址去渲染只会裂图。所以这里上传一份，服务端返回 `/image/raw/{id}`，
 * 弹幕 / 大屏都按这个地址取。
 */
export function uploadAvatar(filePath: string): Promise<string> {
    // 走统一封装：带 20s 超时 + 401 自动重登重试一次（理由见 utils/upload.ts 文件头）。
    // 现场「存不了头像」最常见的成因就是 Token 刚好过期时没有这层自愈。
    return uploadWithAuth('/wx/avatar', filePath).then((r) => {
        if (r.ok && r.body && r.body.data) {
            const url = resolveUrl(String(r.body.data))
            app.globalData.userInfo = Object.assign({}, app.globalData.userInfo, { avatarUrl: url })
            return url
        }
        const msg = r.msg || '上传失败'
        wx.showToast({ title: msg, icon: 'none' })
        throw new Error(msg)
    })
}

/**
 * 重新拉服务端上的用户资料并写回 globalData。
 *
 * 用于「我的」页进来时同步 —— globalData 只在本次冷启动里有效，
 * 换设备 / 清缓存后就和服务器不一致了，页面上的头像昵称要以服务端为准。
 */
export function refreshUserInfo(): Promise<any> {
    return api.getUserInfo()
        .then((res) => {
            if (res && res.code == 200 && res.data) {
                app.globalData.userInfo = res.data
                return res.data
            }
            return null
        })
        .catch(() => null)
}
