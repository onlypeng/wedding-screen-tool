// app.ts
import api from './utils/loginApi'
import { setToken } from './utils/token'

/**
 * 应用启动：静默登录换取 USER Token，再携带 Token 拉取用户信息。
 *
 * 与旧版差异（P0-5.1 / §5.6）：
 * - 不再获取/存储 openid 全局态；改为存储 `token`（LoginVo.token）。
 * - `tokenPromise` 在「静默登录 + 拉取用户信息」均完成后 resolve。
 */
App<IAppOption>({
    globalData: {},
    onLaunch() {
        this.ensureLogin()
    },

    /**
     * 静默登录换取 USER Token，成功后顺带把用户资料取回来。
     *
     * <p>抽成方法而不是写在 onLaunch 里，是为了**可重试**：早先只有 onLaunch 里那一次，
     * 一旦失败（现场 Wi-Fi 抖动 / 服务端没配凭证）`tokenPromise` 就永久 rejected，
     * 于是 utils/auth 的 `whenTokenReady` 永远等不到回调 —— 页面表现为
     * 「点参与没反应、也不弹任何提示」，且按钮会一直卡在 loading 态。
     * 现在任何地方都能再调一次（`getApp<IAppOption>().ensureLogin()`）。
     */
    ensureLogin(): Promise<void> {
        const app = this
        const tokenPromise = new Promise<void>((resolve, reject) => {
            wx.login({
                success: (loginRes) => {
                    api.silentLogin({ code: loginRes.code })
                        .then((res) => {
                            if (res.code == 200 && res.data && res.data.token) {
                                const token = res.data.token
                                app.globalData.token = token
                                setToken(token)
                                api.getUserInfo().then((resUser) => {
                                    if (resUser.code == 200) {
                                        app.globalData.userInfo = resUser.data
                                        resolve()
                                    } else {
                                        reject(new Error(resUser.msg || '获取用户信息失败'))
                                    }
                                }).catch((err) => reject(err))
                            } else {
                                reject(new Error(res.msg || '静默登录失败'))
                            }
                        })
                        .catch((err) => {
                            reject(err)
                        })
                },
                fail: (err) => {
                    reject(err)
                },
            })
        })

        // 存进 globalData，供 utils/auth 等待 Token 就绪；每次重试都替换成新的
        app.globalData.tokenPromise = tokenPromise
        return tokenPromise
    },
})
