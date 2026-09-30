import { httpRequest } from '../request'
import baseUrl from '../baseUrl'

export default class bulletManageApi {

    /**
     * 获取所有用户发布的弹幕（公开，管理端 flag=0）
     */
    static getBulletList = (data: any) =>
        httpRequest.get<any>(
            baseUrl + '/bullet/getBulletList',
            data,
            { auth: false }
        )

    /**
     * 禁用/启用用户（ADMIN Token）
     */
    static banUserByBulletId = (data: any) =>
        httpRequest.get<any>(
            baseUrl + '/bullet/banUserByBulletId',
            data,
            { auth: 'admin' }
        )
}
