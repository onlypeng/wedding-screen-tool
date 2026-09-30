/**
 * 认证辅助（替代旧 `utils/requestByOpenid.ts`，§2.2）。
 *
 * 语义：等待 USER Token 就绪后再执行回调。
 * - 若 `globalData.token` 已就绪 → 立即执行
 * - 否则等待 `globalData.tokenPromise`（静默登录完成）→ 执行
 */
export function whenTokenReady(callback: () => void): void {
    const app = getApp<IAppOption>()
    if (app.globalData.token) {
        callback()
        return
    }
    const tokenPromise = app.globalData.tokenPromise
    if (tokenPromise) {
        tokenPromise
            .then(() => {
                callback()
            })
            .catch((error: any) => {
                console.error('Failed to get token:', error)
            })
    } else {
        // 未启动静默登录流程时兜底直接执行，避免死等
        callback()
    }
}

export default whenTokenReady
