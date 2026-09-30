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
        const tokenPromise = new Promise<void>((resolve, reject) => {
            wx.login({
                success: (loginRes) => {
                    api.silentLogin({ code: loginRes.code })
                        .then((res) => {
                            if (res.code == 200 && res.data && res.data.token) {
                                const token = res.data.token
                                this.globalData.token = token
                                setToken(token)
                                api.getUserInfo().then((resUser) => {
                                    if (resUser.code == 200) {
                                        this.globalData.userInfo = resUser.data
                                        resolve()
                                    } else {
                                        reject()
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

        // 将 tokenPromise 保存在 app 实例中，供 utils/auth 等待 Token 就绪
        this.globalData.tokenPromise = tokenPromise
    },
})
