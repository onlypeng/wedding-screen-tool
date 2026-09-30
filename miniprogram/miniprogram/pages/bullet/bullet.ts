import api from "../../utils/bulletApi"
import { whenTokenReady } from "../../utils/auth"
import getUserInfo from '../../utils/common'
let app = getApp<IAppOption>()

/** 发送节流：两次点击至少间隔 2 秒（现场连点会刷屏，服务端开关只管总闸） */
let lastSendAt = 0

/** 单条弹幕最大字数（与服务端 BulletSendGuard.MAX_LENGTH 对齐；bullet.text 列宽 255，取 60） */
const MAX_BULLET_LENGTH = 60

Page({
    /**
     * 页面的初始数据
     */
    data: {
        text: "新婚快乐~",
        pageSize: 10,
        pageNum: 1,
        list: [] as any[],
        marqueeOptions: {
            speed: 50,
            loop: -1,
            delay: 0,
        },
        current: 0,
        autoplay: true,
        duration: 500,
        interval: 3000,
        swiperList: [] as string[],
        setting: false
    },

    onChange(val: any) {
        this.setData({
            text: val.detail.value
        })
    },
    send() {
        // 频率预校验：两连点间隔 < 2 秒不发（对齐参考实现与服务端限流）
        const now = Date.now()
        if (now - lastSendAt < 2000) {
            wx.showToast({ title: "发得太快啦，歇一下~", icon: "none" })
            return
        }
        // 内容预校验：空内容不发
        const text = (this.data.text || "").trim()
        if (!text) {
            wx.showToast({ title: "内容不能为空", icon: "error" })
            return
        }
        // 长度预校验：超限给明确提示，不静默截断（输入框另有 maxlength 兜底）
        if (text.length > MAX_BULLET_LENGTH) {
            wx.showToast({ title: `最多 ${MAX_BULLET_LENGTH} 字`, icon: "none" })
            return
        }
        const userInfo = app.globalData.userInfo
        if (userInfo && userInfo.nickName) {
            this.apiSend()
            return;
        }
        whenTokenReady(() => {
            getUserInfo().then(() => {
                this.apiSend()
            })
        })
    },

    apiSend() {
        // 记节流时刻：只在真正发起发送时记（预校验失败不占用额度）
        lastSendAt = Date.now()
        api.sendBullet({ text: (this.data.text || "").trim() }).then((res) => {
            if (res.code == 200) {
                wx.showToast({
                    title: "发送成功"
                })
                this.setData({
                    text: ""
                })
                this.getPage(1, 20, true)
            } else if (res.code == -300) {
                wx.showToast({
                    title: "内容不能为空",
                    icon: "error"
                })
            } else {
                wx.showToast({
                    title: res.msg,
                    icon: "error"
                })
            }
        })
    },

    apiSwiper() {
        api.getSwiper().then((res) => {
            let arr: string[] = []
            res.data.forEach((el: any) => {
                arr.push("data:" + el.fileType + ";base64," + el.fileData)
            });
            this.setData({
                swiperList: arr
            })
        })
    },

    bigImage(e: any) {
        wx.previewImage({
            current: e.currentTarget.dataset.item,
            urls: this.data.swiperList
        },
        )
    },

    /**
     * 生命周期函数--监听页面加载
     */
    onLoad() {
        this.apiSwiper()
    },

    getPage(pageNum: number, pageSize: number, flag: boolean) {
        api.getBulletList({
            pageSize: pageSize,
            pageNum: pageNum,
            flag: 1
        }).then((res) => {
            if (res.code == 200) {
                if (flag) {
                    this.setData({
                        list: res.data
                    })
                } else {
                    this.setData({
                        list: this.data.list.concat(res.data)
                    })
                }

            }
        }).finally(() => {
            wx.stopPullDownRefresh()
        })
    },

    /**
     * 生命周期函数--监听页面显示
     */
    onShow() {
        whenTokenReady(() => {
            this.getPage(1, 20, true)
        })
        api.getSetting().then((res) => {
            if (res.code == 200) {
                this.setData({
                    setting: res.data
                })

            }
        })
    },

    /**
     * 页面相关事件处理函数--监听用户下拉动作
     */
    onPullDownRefresh() {
        this.setData({
            pageNum: 1,
            pageSize: 20
        })
        this.getPage(this.data.pageNum, this.data.pageSize, true)
        this.apiSwiper()
    },

    /**
     * 页面上拉触底事件的处理函数
     */
    onReachBottom() {
        this.setData({
            pageNum: this.data.pageNum + 1
        })
        this.getPage(this.data.pageNum, this.data.pageSize, false)
    }
})
