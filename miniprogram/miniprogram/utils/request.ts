import baseUrl from './baseUrl'
import { clearToken, getToken, setToken } from './token'

/**
 * @description: HTTP请求方法枚举
 */
export enum HttpMethod {
    GET = 'GET',
    POST = 'POST',
    OPTIONS = 'OPTIONS',
    PUT = 'PUT',
    DELETE = 'DELETE'
}

/**
 * @description: 鉴权模式
 * - `'user'`（默认）：注入用户 Token（受保护接口）
 * - `false`：不注入（公开接口）
 *
 * 管理链路（ADMIN Token）已从小程序移除：现场管理全部在电脑上的管理台完成。
 */
export type AuthMode = 'user' | false

/**
 * @description: HTTP请求配置
*/
export interface RequestConfig {
    /** API路径 */
    url?: string
    /** Method类型 */
    method?: HttpMethod
    /** 请求数据 */
    data?: any
    /** 鉴权模式，默认 'user' */
    auth?: AuthMode
    /** Header头部（会与自动鉴权头合并） */
    header?: object
    /** 返回的数据格式，默认 json */
    dataType?: string
    /** 请求报错时，是否弹出 message 提示（默认弹出）*/
    noShowMsg?: boolean
    /**
     * 超时毫秒数（默认用小程序端的 60000）。
     *
     * 「进页面就拉一次」的兜底请求（如站点配置）建议给短一点（8s）：
     * wx.request 默认要等满 60s 才 fail，后端没起时页面会白等一分钟才回落到默认值。
     */
    timeout?: number
    /** 内部：标记 401 重试，避免无限递归 */
    _retried?: boolean
}

/**
 * @description: 声明业务数据类型
*/
export interface MyAwesomeData<T> {
    code: number
    msg: string
    data: T
}

/**
 * 依据鉴权模式构建 Authorization 头（§4 通用规则：`Authorization: Bearer <token>`）。
 */
function buildAuthHeader(auth: AuthMode): Record<string, string> {
    const header: Record<string, string> = {}
    const token = auth === 'user' ? getToken() : ''
    if (token) {
        header['Authorization'] = `Bearer ${token}`
    }
    return header
}

/** 单飞句柄：并发 401 时只真的重登一次，其余请求共享同一个结果 */
let reloginInflight: Promise<void> | null = null

/**
 * 重新执行静默登录换取 USER Token（§5.6：401 → 清 Token → 重新静默登录 → 重试一次）。
 *
 * 采用原生 `wx.login` + `wx.request` 直连，避免与 `loginApi` 形成循环依赖。
 *
 * <p>**必须单飞**：进页面时往往有 3–5 个请求同时发出，各自 401 就会同时触发
 * `wx.login`（同一个 code 只能用一次，多余的那几次必然失败），干净利落地把自己搞乱。
 * 所以并发调用共享同一个 inflight promise，结束后再清空句柄。
 */
export function reloginUser(): Promise<void> {
    if (reloginInflight) return reloginInflight
    const p = new Promise<void>((resolve, reject) => {
        wx.login({
            success: (loginRes) => {
                wx.request({
                    url: `${baseUrl}/wx/silentLogin`,
                    method: 'GET',
                    data: { code: loginRes.code },
                    success: (r) => {
                        const body = r.data as MyAwesomeData<{ token: string }>
                        if (r.statusCode === 200 && body && body.code === 200 && body.data && body.data.token) {
                            const token = body.data.token
                            setToken(token)
                            const app = getApp<IAppOption>()
                            if (app && app.globalData) {
                                app.globalData.token = token
                            }
                            resolve()
                        } else {
                            reject(new Error('静默登录失败'))
                        }
                    },
                    fail: () => reject(new Error('静默登录失败')),
                })
            },
            fail: () => reject(new Error('wx.login 失败')),
        })
    })
    // 无论成败都要释放句柄，否则下一次 401 会一直复用这个已结束的 promise
    const clear = () => {
        if (reloginInflight === p) reloginInflight = null
    }
    p.then(clear, clear)
    return p
}

class HttpRequest {
    private static instance: HttpRequest
    private constructor() { }
    /** 请求函数(单例模式)
    *
    * **注意：**
    * `method`需使用`HttpMethod`枚举类，切勿自行定义
    *
    * **示例代码**
    * ```js
     HttpRequest.getInstance().request({
         url: '/Api',
         method: HttpMethod.GET
     })
    * ```
    */
    public static getInstance(): HttpRequest {
        if (!this.instance) {
            this.instance = new HttpRequest()
        }
        return this.instance
    }

    // 处理请求异常状态码（注意：判定依据是 HTTP statusCode，而非 body.code）
    private handerErrorStatus(statusCode: number, requestConfig: RequestConfig) {
        let msg = '服务找不到'
        if (statusCode === 502 || statusCode === 503) {
            msg = '服务器开小差了~'
        }
        !requestConfig.noShowMsg && wx.showToast({
            title: `${msg}，错误码：${statusCode}`,
            icon: 'none'
        })
        return msg
    }

    // 处理请求异常
    private handerError(err: { errMsg: string }, requestConfig: RequestConfig) {
        let msg = `请求异常`
        if (/timeout/.test(err.errMsg)) {
            msg = '请求超时'
        }
        !requestConfig.noShowMsg && wx.showToast({
            title: msg,
            icon: 'none'
        });
        return msg
    }

    // 处理 HTTP 401：清 Token → 重新登录 → 重试一次
    private handleUnauthorized<T>(
        requestConfig: RequestConfig,
        resolve: (value: MyAwesomeData<T> | PromiseLike<MyAwesomeData<T>>) => void,
        reject: (reason?: any) => void
    ) {
        const app = getApp<IAppOption>()

        // 清除用户 Token 并重新静默登录
        clearToken()
        if (app && app.globalData) {
            app.globalData.token = undefined
        }

        if (requestConfig._retried) {
            !requestConfig.noShowMsg && wx.showToast({ title: '登录已过期，请重新登录', icon: 'none' })
            reject({ code: 401, msg: '登录已过期，请重新登录', data: null })
            return
        }

        reloginUser()
            .then(() => {
                // 重试一次（打上 _retried 标记，避免无限递归）
                this.dispatch<T>({ ...requestConfig, _retried: true }, resolve, reject)
            })
            .catch(() => {
                !requestConfig.noShowMsg && wx.showToast({ title: '登录已过期，请重新登录', icon: 'none' })
                reject({ code: 401, msg: '重登失败', data: null })
            })
    }

    // 实际发起请求
    private dispatch<T>(
        requestConfig: RequestConfig,
        resolve: (value: MyAwesomeData<T> | PromiseLike<MyAwesomeData<T>>) => void,
        reject: (reason?: any) => void
    ) {
        const _this = this
        // 默认header：content-type + Authorization（Bearer）
        const contentType = requestConfig.method === 'GET' ? 'application/x-www-form-urlencoded' : 'application/json'
        const header: Record<string, string> = {
            'content-type': contentType,
            ...buildAuthHeader(requestConfig.auth === undefined ? 'user' : requestConfig.auth)
        }

        wx.request({
            method: requestConfig.method,
            url: `${requestConfig.url}`,
            data: requestConfig.data,
            header: Object.assign(header, requestConfig?.header),
            dataType: 'json',
            timeout: requestConfig.timeout,
            success: function (res) {
                const statusCode = res.statusCode || -404
                const data = res.data
                /** HTTP 401：登录失效 */
                if (statusCode === 401) {
                    _this.handleUnauthorized<T>(requestConfig, resolve, reject)
                    return
                }
                /** 接口请求成功：HTTP 200（body.code 可能是业务码 0/1/2/3，交由调用方判断） */
                if (statusCode === 200) {
                    resolve(data as any)
                } else {
                    const errMsg = _this.handerErrorStatus(statusCode, requestConfig)
                    reject({ code: statusCode, msg: errMsg, data })
                }
            },
            fail: err => {
                let msg = _this.handerError(err, requestConfig)
                reject({ msg })
            }
        })
    }

    // 服务器接口请求
    public request<T>(requestConfig: RequestConfig): Promise<MyAwesomeData<T>> {
        return new Promise((resolve, reject) => {
            this.dispatch<T>(requestConfig, resolve, reject)
        })
    }

    /**
     * @description: get请求函数
     * @param {string} url 请求地址
     * @param {Object} data 请求参数
     * @param {RequestConfig} OtherConfig request其他配置
     * @return {*}
     */
    public get<T>(url: string, data?: Object, OtherConfig?: RequestConfig) {
        return this.request<T>({ method: HttpMethod.GET, url, data, ...OtherConfig })
    }

    /**
     * @description: post请求函数
     * @param {string} url 请求地址
     * @param {Object} data 请求参数
     * @param {RequestConfig} OtherConfig request其他配置
     * @return {*}
     */
    public post<T>(url: string, data: Object, OtherConfig?: RequestConfig) {
        return this.request<T>({ method: HttpMethod.POST, url, data, ...OtherConfig })
    }

    /**
     * @description: delete请求函数
     * @param {string} url 请求地址
     * @param {Object} data 请求参数
     * @param {RequestConfig} OtherConfig request其他配置
     * @return {*}
     */
    public delete<T>(url: string, data: Object, OtherConfig?: RequestConfig) {
        return this.request<T>({ method: HttpMethod.DELETE, url, data, ...OtherConfig })
    }

    /**
     * @description: put请求函数
     * @param {string} url 请求地址
     * @param {Object} data 请求参数
     * @param {RequestConfig} OtherConfig request其他配置
     * @return {*}
     */
    public put<T>(url: string, data?: Object, OtherConfig?: RequestConfig) {
        return this.request<T>({ method: HttpMethod.PUT, url, data, ...OtherConfig })
    }

}

export const httpRequest = HttpRequest.getInstance()
