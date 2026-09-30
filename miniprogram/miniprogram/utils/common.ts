import api from './loginApi'

const app = getApp<IAppOption>()

/**
 * 触发微信用户信息授权（`wx.getUserProfile`），成功后调用 `/wx/login` 补充用户资料。
 *
 * 迁自旧 `utils/common.ts`；身份已由 JWT 承载，此处仅负责用户资料采集与回写。
 */
export default function getUserProfile() {
    // 推荐使用wx.getUserProfile获取用户信息，开发者每次通过该接口获取用户个人信息均需用户确认，开发者妥善保管用户快速填写的头像昵称，避免重复弹窗
    return new Promise((resolve, reject) => {
        wx.getUserProfile({
            desc: '展示用户信息',
            success: (res) => {
                api.login(res.userInfo)
                app.globalData.userInfo = res.userInfo
                wx.showToast({
                    title: '成功',
                    icon: 'success',
                    duration: 2000
                })
                resolve(res.userInfo)
            },
            fail: () => {
                wx.showToast({
                    title: '失败',
                    icon: 'error',
                    duration: 2000
                })
                reject()
            }
        })
    })
}
