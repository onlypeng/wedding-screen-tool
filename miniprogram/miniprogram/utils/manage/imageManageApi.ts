import { httpRequest } from '../request'
import baseUrl from '../baseUrl'
import { getAdminToken } from '../token'

export default class imageManageApi {

    /**
     * 轮播图列表（公开）
     */
    static list = () =>
        httpRequest.get<any>(
            baseUrl + '/image/list',
            undefined,
            { auth: false }
        )

    /**
     * 推送刷新（通知大屏重拉列表，ADMIN Token）
     */
    static sendImgsToDisplay = () =>
        httpRequest.get<any>(
            baseUrl + '/image/sendImgsToDisplay',
            undefined,
            { auth: 'admin' }
        )

    /**
     * 删除图片（ADMIN Token）
     */
    static deleteImage = (data: any) =>
        httpRequest.get<any>(
            baseUrl + '/image/deleteImage',
            data,
            { auth: 'admin' }
        )

    /**
     * 上传图片（ADMIN Token）。
     *
     * 说明：`wx.uploadFile` 不走 request 封装，需手动注入 `Authorization: Bearer <adminToken>`；
     * 字段名固定为 `file`（§4.3 C-1 / §11.8）。
     */
    static uploadImage = (filePath: string): Promise<WechatMiniprogram.UploadFileSuccessCallbackResult> =>
        new Promise((resolve, reject) => {
            wx.uploadFile({
                url: baseUrl + '/image/upload',
                filePath,
                name: 'file',
                header: {
                    Authorization: `Bearer ${getAdminToken()}`
                },
                success: (res) => resolve(res),
                fail: (err) => reject(err)
            })
        })
}
