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
     * 大屏轮播图列表（公开）。
     *
     * <b>走 `/image/screen-list` 而不是 `/image/list`</b>：后者会把每张图的二进制
     * 序列化成 Base64 一起回传（现场 25 张实测 62 MB），宾客打开弹幕页要先吃完这 62 MB
     * 才出得来第一张图 —— 而图片随后还要按直链再取一遍，同一批字节传两趟。
     * 元信息列表只有几 KB，图案走可缓存的 `/image/raw/{id}`。
     */
    static getSwiper = () =>
        httpRequest.get<any[]>(
            baseUrl + '/image/screen-list',
            undefined,
            { auth: false, noShowMsg: true }
        )
}
