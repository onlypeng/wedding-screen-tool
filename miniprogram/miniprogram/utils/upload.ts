import baseUrl from './baseUrl'
import { reloginUser } from './request'
import { getToken } from './token'

/**
 * 带鉴权与自愈的文件上传（`wx.uploadFile` 的统一封装）。
 *
 * <h3>为什么不能像以前那样裸调 wx.uploadFile</h3>
 * <ol>
 *   <li>**不看 statusCode**：`wx.uploadFile` 的 `success` 只代表 HTTP 往返通了，
 *       401 / 500 都会进 success，`res.data` 还是**字符串** —— 不 parse 就当成功，
 *       用户会以为头像存上了，其实服务端根本没收到。</li>
 *   <li>**没有超时**：默认要等满 60 秒才 fail。现场弱网下宾客举着手机干等一分钟，
 *       最后只得到一句「上传失败」。</li>
 *   <li>**401 就死了**：上传不走 `utils/request.ts`，因此拿不到那里的
 *       「401 → 重新静默登录 → 重试一次」自愈。Token 过期时用户第一次点必定失败，
 *       第二次才成 —— 这正是「存不了头像」这类反馈最常见的成因。</li>
 * </ol>
 */

/** 上传超时（毫秒）：现场弱网要早失败早提示，别让人干等 */
const UPLOAD_TIMEOUT_MS = 20000

export interface UploadOutcome {
    ok: boolean
    /** HTTP 状态码；网络失败时为 0 */
    statusCode: number
    /** 服务端 body（已 JSON.parse；解析不了时为 null） */
    body: any
    /** 失败原因（可直接 toast 给宾客看） */
    msg: string
}

/**
 * 上传一个文件。
 *
 * @param path      接口路径（如 `/wx/avatar`），域名由 baseUrl 补
 * @param filePath  本地临时文件（选图 / 头像能力给的那种）
 * @param name      multipart 字段名，后端 `@RequestPart("file")` 对应
 * @param retried   内部用：标记已重登重试过，避免无限递归
 */
export function uploadWithAuth(
    path: string,
    filePath: string,
    name: string = 'file',
    retried: boolean = false,
): Promise<UploadOutcome> {
    return new Promise((resolve) => {
        wx.uploadFile({
            url: baseUrl + path,
            filePath,
            name,
            header: { Authorization: `Bearer ${getToken()}` },
            timeout: UPLOAD_TIMEOUT_MS,
            success: (res) => {
                let body: any = null
                try {
                    body = JSON.parse(res.data)
                } catch (ignored) {
                    // 代理 / 网关回的不是 JSON（比如 HTML 错误页）
                }
                // 401：Token 过期 —— 重登一次再传，宾客不该察觉到这件事
                if (res.statusCode === 401 && !retried) {
                    reloginUser()
                        .then(() => uploadWithAuth(path, filePath, name, true).then(resolve))
                        .catch(() => resolve({
                            ok: false,
                            statusCode: 401,
                            body,
                            msg: '登录已过期，请重试',
                        }))
                    return
                }
                if (res.statusCode === 200 && body && body.code === 200) {
                    resolve({ ok: true, statusCode: 200, body, msg: (body.msg as string) || '' })
                    return
                }
                resolve({
                    ok: false,
                    statusCode: res.statusCode || 0,
                    body,
                    msg: (body && body.msg)
                        || (res.statusCode === 401 ? '登录已过期，请重试' : `上传失败（${res.statusCode}）`),
                })
            },
            fail: (err) => {
                resolve({
                    ok: false,
                    statusCode: 0,
                    body: null,
                    msg: /timeout/.test(err.errMsg || '') ? '上传超时，换个位置再试' : (err.errMsg || '上传失败'),
                })
            },
        })
    })
}

export default uploadWithAuth
