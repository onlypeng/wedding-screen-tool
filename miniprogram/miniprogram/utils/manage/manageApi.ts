import { httpRequest } from '../request'
import baseUrl from '../baseUrl'
import { setAdminToken } from '../token'
import type { LoginVo } from '../loginApi'

/**
 * 管理端登录（公开接口，§4.4 D-1）。
 *
 * 成功后返回并保存 `adminToken`（role=ADMIN），供后续管理接口 `auth: 'admin'` 使用。
 */
export default class manageApi {
    static login = (data: any) =>
        httpRequest.get<LoginVo>(
            baseUrl + '/manage/login',
            data,
            { auth: false }
        ).then((res) => {
            if (res.code == 200 && res.data && res.data.token) {
                setAdminToken(res.data.token)
                const app = getApp<IAppOption>()
                if (app && app.globalData) {
                    app.globalData.adminToken = res.data.token
                }
            }
            return res
        })
}
