import { httpRequest } from '../request'
import baseUrl from '../baseUrl'

export default class activityManageApi {

    /**
     * 查询中奖人列表（公开）
     */
    static getActivityWinList = (data: any) =>
        httpRequest.get<any>(
            baseUrl + '/activity/getActivityWinList',
            data,
            { auth: false }
        )

    /**
     * 设置某中奖人是否已领取（ADMIN Token）
     * `openid` 为被操作的中奖人业务标识（非调用者身份）。
     */
    static setGetInfo = (data: any) =>
        httpRequest.get<any>(
            baseUrl + '/manage/isget',
            data,
            { auth: 'admin' }
        )
}
