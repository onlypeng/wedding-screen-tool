import { httpRequest } from './request'
import baseUrl from './baseUrl'

export default class activityApi {

    /**
     * 获取活动详情和奖品列表（公开）
     */
    static getActivityPrizes = (data: any) =>
        httpRequest.get<any>(
            baseUrl + '/activity/getActivityPrizes',
            data,
            { auth: false }
        )

    /**
     * 加入活动（USER Token）
     */
    static joinActivity = (data: any) =>
        httpRequest.get<any>(
            baseUrl + '/activity/joinActivity',
            data,
            { auth: 'user' }
        )

    /**
     * 获取活动状态（USER Token）
     * 注意：成功时 HTTP 200，body.code 为业务语义码 0/1/2/3，需读 body.code 判断。
     */
    static getActivityStatus = (data: any) =>
        httpRequest.get<any>(
            baseUrl + '/activity/getActivityStatus',
            data,
            { auth: 'user' }
        )
}
