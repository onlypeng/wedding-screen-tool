/**
 * 认证辅助（替代旧 `utils/requestByOpenid.ts`，§2.2）。
 *
 * 语义：等待 USER Token 就绪后再执行回调。
 * - 若 `globalData.token` 已就绪 → 立即执行
 * - 否则等待 `globalData.tokenPromise`（静默登录完成）→ 执行
 *
 * <h3>登录失败时也一定要执行回调</h3>
 * 早先失败分支只打一行 console.error、回调永不执行，后果是：
 * 「参与抽奖」置了 `busy=true` 后不发请求、不弹提示、按钮再点也直接 return；
 * 「我的」页资料永远不同步 —— 宾客看到的是「点了没反应」，而控制台一片安静。
 * 现在的策略是**失败也照样执行回调**：
 * <ol>
 *   <li>先重试一次静默登录（网络抖动是最常见的失败原因，重试就能好）；</li>
 *   <li>重试也失败仍然执行 —— 后续请求会拿到 401，由 `request.ts` 自动重登再重试一次，
 *       再不行用户至少能看到一句 toast，而不是页面假死。</li>
 * </ol>
 */
export function whenTokenReady(callback: () => void): void {
    const app = getApp<IAppOption>()
    if (app.globalData.token) {
        callback()
        return
    }
    const tokenPromise = app.globalData.tokenPromise
    if (!tokenPromise) {
        // 未启动静默登录流程时兜底直接执行，避免死等
        callback()
        return
    }
    tokenPromise
        .then(() => callback())
        .catch((error: any) => {
            console.error('Failed to get token:', error)
            if (typeof app.ensureLogin === 'function') {
                app.ensureLogin().then(() => callback()).catch(() => callback())
                return
            }
            callback()
        })
}

export default whenTokenReady
