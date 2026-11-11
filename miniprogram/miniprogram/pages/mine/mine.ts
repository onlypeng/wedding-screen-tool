import { whenTokenReady } from '../../utils/auth'
import {
    avatarUrl,
    nickName,
    refreshUserInfo,
    saveNickName,
    uploadAvatar,
} from '../../utils/common'
import {
    brand,
    brandHeadline,
    hasVenue,
    loadSiteConfig,
    navBarTitle,
    siteMap,
} from '../../utils/siteConfig'
import { toGcj02 } from '../../utils/geo'

/**
 * 「我的」页 —— 只做一件事：把宾客自己的头像与昵称填好。
 *
 * <p>管理入口已从小程序移除：现场管理（中奖核销 / 弹幕禁言 / 照片筛图 / 大屏控制）
 * 全部收在电脑上的管理台里。手机端只留宾客自己的东西，页面因此也变得非常干净。
 */
Page({
    data: {
        avatarUrl: "",
        nickName: "",
        hasProfile: false,
        saving: false,

        /** 一句话的婚礼抬头（新人名 + 短日期），来自 /config/public 的 brand */
        headline: "",

        /** 婚礼地点卡（没配坐标时整卡不显示） */
        venue: {
            show: false,
            name: "",
            address: "",
        },
    },

    onLoad() {
        this.applyBrand()
        this.applyVenue()
        loadSiteConfig().then(() => {
            this.applyBrand()
            this.applyVenue()
        })
    },

    onShow() {
        // 以服务端为准同步资料：globalData 只在本次冷启动有效，
        // 换设备 / 清缓存之后页面上看不出变化是最常见的困惑来源
        whenTokenReady(() => {
            refreshUserInfo().then(() => this.syncProfile())
        })
        this.syncProfile()
    },

    applyBrand() {
        this.setData({
            headline: brandHeadline(),
        })
        wx.setNavigationBarTitle({ title: navBarTitle() })
    },

    /** 地点卡：坐标没配就整卡隐藏（0,0 是后端「未配置」的默认值） */
    applyVenue() {
        const b = brand()
        const m = siteMap()
        this.setData({
            venue: {
                show: hasVenue(),
                name: m.placeName || b.place || "婚礼地点",
                address: b.address || "",
            },
        })
    },

    /**
     * 一键导航。
     *
     * 用 `wx.openLocation`（而不是自己拼地图 App 的 scheme）：
     * 它打开微信内置地图，右下角的「导航」按钮会列出**手机上已装的导航软件**
     * （高德 / 百度 / 腾讯 / Apple 地图…），宾客挑一个就走。
     * 自拼 scheme 只能赌装了哪一家，没装就直接失败，而且各家 scheme 还会变。
     *
     * 坐标必须先换算成 GCJ-02 —— 微信内置地图与国内导航软件都认这套，
     * 配置里若存的是百度的 BD-09，直接喂进去会偏出几百米。
     */
    openNavigation() {
        const m = siteMap()
        if (!hasVenue()) return
        const [lng, lat] = toGcj02(m.longitude, m.latitude, m.provider)
        const b = brand()
        wx.openLocation({
            latitude: lat,
            longitude: lng,
            name: m.placeName || b.place || "婚礼地点",
            address: b.address || "",
            scale: 16,
        })
    },

    syncProfile() {
        this.setData({
            avatarUrl: avatarUrl(),
            nickName: nickName(),
            hasProfile: !!nickName(),
        })
    },

    /**
     * 头像填写能力：`open-type="chooseAvatar"` 给的是**本地临时文件**，
     * 必须上传换成服务端直链（理由见 utils/common.ts 的 uploadAvatar 注释）。
     */
    onChooseAvatar(e: any) {
        const path = e && e.detail && e.detail.avatarUrl
        if (!path) return
        // 先铺本地预览：网络慢时不至于点了没反应
        this.setData({ avatarUrl: path })
        wx.showLoading({ title: "上传头像…", mask: true })
        uploadAvatar(path)
            .then((url) => {
                wx.showToast({ title: "头像已更新" })
                this.setData({ avatarUrl: url })
            })
            .catch(() => {
                // 失败就把预览退回服务端那张（临时路径下次就没了）
                this.setData({ avatarUrl: avatarUrl() })
            })
            .finally(() => wx.hideLoading())
    },

    onNickName(e: any) {
        this.setData({ nickName: e.detail.value })
    },

    saveProfile() {
        const name = (this.data.nickName || "").trim()
        if (!name) {
            wx.showToast({ title: "请先填写昵称", icon: "none" })
            return
        }
        if (name === nickName()) {
            wx.showToast({ title: "已经是这个啦", icon: "none" })
            return
        }
        this.setData({ saving: true })
        saveNickName(name)
            .then((ok) => {
                if (ok) {
                    wx.showToast({ title: "已保存" })
                    this.syncProfile()
                }
            })
            .finally(() => this.setData({ saving: false }))
    },

    /** 去互动中心。互动中心是 tabBar 页，必须用 switchTab（navigateTo 会失败） */
    toInteract() {
        wx.vibrateShort({ type: 'light' } as any)
        wx.switchTab({ url: "/pages/interact/interact" })
    },
})
