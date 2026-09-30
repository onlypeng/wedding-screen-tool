import { httpRequest } from './request'
import baseUrl from './baseUrl'

export default class bulletApi {

    /**
     * 分页获取自己发送的弹幕列表（USER Token）
     */
    static getBulletsByOpenid = (data: any) =>
        httpRequest.get<any>(
            baseUrl + '/bullet/getBulletsByOpenid',
            data,
            { auth: 'user' }
        )

    /**
     * 获取弹幕列表（公开）
     */
    static getBulletList = (data: any) =>
        httpRequest.get<any>(
            baseUrl + '/bullet/getBulletList',
            data,
            { auth: false }
        )

    /**
     * 是否允许发送弹幕（公开）
     */
    static getSetting = () =>
        httpRequest.get<any>(
            baseUrl + '/manage/setting',
            undefined,
            { auth: false }
        )

    /**
     * 发送弹幕（USER Token）
     */
    static sendBullet = (data: any) =>
        httpRequest.get<any>(
            baseUrl + '/bullet/sendBullet',
            data,
            { auth: 'user' }
        )

    /**
     * 大屏轮播图列表（公开）
     */
    static getSwiper = () =>
        httpRequest.get<any>(
            baseUrl + '/image/list',
            undefined,
            { auth: false }
        )
}
