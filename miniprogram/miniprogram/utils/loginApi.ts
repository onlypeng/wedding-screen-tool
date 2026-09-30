import { httpRequest } from './request'
import baseUrl from './baseUrl'

/**
 * 登录接口返回体（LoginVo，§4.5 E-1 / E-2）。
 * USER Token 有效 7 天（expiresIn=604800），ADMIN Token 2 小时（7200）。
 */
export interface LoginVo {
    token: string
    /** 当前（或本次登录）用户 openid；仅用于解析，不作全局登录态 */
    openid?: string
    role: 'USER' | 'ADMIN'
    expiresIn: number
}

export default class userApi {
    static silentLogin = (data: any) =>
        httpRequest.get<LoginVo>(
            baseUrl + '/wx/silentLogin',
            data,
            { auth: false }
        )

    static login = (data: any) =>
        httpRequest.post<any>(
            baseUrl + '/wx/login',
            data,
            { auth: 'user' }
        )

    static getUserInfo = () =>
        httpRequest.get<any>(
            baseUrl + '/wx/getUserInfo',
            undefined,
            { auth: 'user' }
        )
}
