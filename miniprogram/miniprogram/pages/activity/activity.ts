import api from "../../utils/activityApi"
import { whenTokenReady } from "../../utils/auth"
import { hasProfile } from '../../utils/common'
import {
    activityBg,
    activityCode,
    loadSiteConfig,
    miniActivity,
    navBarTitle,
} from '../../utils/siteConfig'

let app = getApp<IAppOption>()

/** 等待开奖结果的轮询间隔（结果由管理台/超时触发，宾客页面需要自己再去问一次） */
const STATUS_POLL_MS = 15000

/**
 * 标题缩放动画的节拍器。**必须在 onUnload 里清掉** ——
 * 它是 setInterval，页面销毁后还会继续跑，每隔 2 秒对已经销毁的页面 setData。
 */
let scaleTimer: any = null
/** 等待开奖结果的轮询定时器 */
let pollTimer: any = null
/** 参与请求是否正在进行（防连点重复提交） */
let joining = false

Page({

    /**
     * 页面的初始数据
     */
    data: {
        time: 0,
        activityInfo: {} as any,
        join: false,
        win: false,
        open: false,
        activityCode: activityCode(),
        fontSize: 66,
        animationData: {} as any,
        visible: false,
        openid: "",
        prizeName: "",
        /** 参与按钮文案拆成的单字数组，供逐字跳动动效用 */
        joinChars: [] as string[],

        // ---- 由后端配置驱动（/config/public 的 mini.activity + brand）----
        act: miniActivity(),
        bg: activityBg(),
        accent: miniActivity().accent,
        title: navBarTitle(),

        // ---- 交互态 ----
        loaded: false,
        /** 加载失败时给一个可点的重试入口，而不是留一片空白 */
        errorTip: "",
        /** 已进入BaaS请求中的按钮态：置灰防连点 */
        busy: false,
    },

    /**
     * 生命周期函数--监听页面加载
     */
    onLoad() {
        this.applyConfig()
        // 先用缓存/内置值把页面画出来（慢网络下不会白屏），配置到位后再刷新一遍
        loadSiteConfig().then(() => this.applyConfig())
        this.scaleAnimation()
        this.loadActivity()
    },

    onShow() {
        // 从「我的」返回（可能刚填了昵称/参与了活动）时补齐状态
        this.syncPolling()
    },

    onUnload() {
        this.stopScale()
        this.stopPolling()
    },

    onHide() {
        this.stopPolling()
    },

    /** 把远端配置落到本页面 data 上 */
    applyConfig() {
        const act = miniActivity()
        this.setData({
            act,
            // 逐字跳动要按字下标排延迟，所以在 JS 里先切成字数组
            // （直接用 {{act.joinText}} 的话改文案就得同步改 CSS 的 nth-child 数量）
            joinChars: String(act.joinText || "").split(""),
            bg: activityBg(),
            accent: act.accent,
            title: navBarTitle(),
            activityCode: activityCode(),
        })
        wx.setNavigationBarTitle({ title: navBarTitle() })
    },

    /** 拉活动详情与奖品列表 */
    loadActivity() {
        this.setData({ errorTip: "" })
        api.getActivityPrizes({ code: activityCode() })
            .then((res) => {
                if (res.code != 200 || !res.data) {
                    this.setData({ errorTip: "活动信息加载失败，点此重试" })
                    return
                }
                // activityEndDate 是字符串；Date 解析失败会得到 NaN，
                // 那会让倒计时直接跑完（页面永久停在 00:00），所以显式兜底为 0
                const end = new Date(res.data.activityEndDate).getTime()
                const now = Date.now()
                this.setData({
                    activityInfo: res.data,
                    time: Number.isFinite(end) ? Math.max(0, end - now + 3000) : 0,
                    loaded: true,
                })
                whenTokenReady(() => {
                    const userInfo = app.globalData.userInfo as any
                    this.setData({ openid: (userInfo && userInfo.openid) || "" })
                    this.getStatus({ silent: true })
                })
            })
            .catch(() => {
                this.setData({ errorTip: "网络不太给力，点此重试" })
            })
    },

    retry() {
        this.loadActivity()
    },

    /**
     * 拉取本人在这个活动下的状态。
     *
     * 业务码语义（HTTP 恒为 200，**看 body.code**）：
     * 0 未参与 / 1 已参与未开奖 / 2 已中奖 / 3 未中奖。
     *
     * @param opts.silent    不弹 Loading（自动轮询与初始化时用，避免一闪一闪）
     * @param opts.openPopup 拉完自动弹出结果弹窗（倒计时归零时用）
     */
    getStatus(opts?: { silent?: boolean, openPopup?: boolean }) {
        const showLoading = !opts || !opts.silent
        if (showLoading) {
            wx.showLoading({ title: "加载中…", mask: true })
        }
        return api.getActivityStatus({ code: activityCode() })
            .then((resStatus) => {
                if (resStatus.code == 0) {
                    this.setData({ join: false })
                } else if (resStatus.code == 1) {
                    this.setData({ join: true, open: false })
                } else if (resStatus.code == 2) {
                    this.setData({
                        join: true,
                        win: true,
                        open: true,
                        prizeName: resStatus.data.prizeName,
                    })
                } else if (resStatus.code == 3) {
                    this.setData({ join: true, win: false, open: true })
                } else {
                    // 其它业务码（含 -1 活动不存在）：如实提示，别静默把页面留在旧状态
                    wx.showToast({ title: resStatus.msg || "状态获取失败", icon: "none" })
                }
                if (opts && opts.openPopup) {
                    this.setData({ visible: true })
                }
                this.syncPolling()
            })
            .catch(() => {
                wx.showToast({ title: "网络异常，请稍后再试", icon: "none" })
            })
            .finally(() => {
                if (showLoading) wx.hideLoading()
            })
    },

    /**
     * 只在「已参与但未开奖」这段窗口里轮询 —— 这是唯一「等服务端变化」的状态，
     * 其余状态再问也是同一份答案，没必要占宾客的流量。
     */
    syncPolling() {
        const shouldPoll = this.data.join && !this.data.open
        if (shouldPoll && !pollTimer) {
            pollTimer = setInterval(() => {
                // 轮询一律静默：不能每 15 秒闪一次 Loading
                this.getStatus({ silent: true })
            }, STATUS_POLL_MS)
        } else if (!shouldPoll) {
            this.stopPolling()
        }
    },

    stopPolling() {
        if (pollTimer) {
            clearInterval(pollTimer)
            pollTimer = null
        }
    },

    joinActivity() {
        if (joining) return
        if (!hasProfile()) {
            // 没昵称也要能参与（后端只认 JWT 里的 openid），但大屏上的头像会缺名字，
            // 所以先给一句话引导，而不是默默帮他点了。
            wx.showModal({
                title: "留个名字吧",
                content: "参与后你的祝福会显示在大屏上，先去「我的」填个昵称会更热闹～",
                confirmText: "去填写",
                cancelText: "直接参与",
                success: (r) => {
                    if (r.confirm) {
                        wx.switchTab({ url: "/pages/mine/mine" })
                        return
                    }
                    this.joinActivityApi()
                },
            })
            return
        }
        this.joinActivityApi()
    },

    joinActivityApi() {
        joining = true
        this.setData({ busy: true })
        whenTokenReady(() => {
            api.joinActivity({ code: activityCode() })
                .then((res) => {
                    if (res.code == 200) {
                        wx.showToast({ title: "参与成功~" })
                        this.getStatus({ silent: true, openPopup: true })
                    } else {
                        wx.showToast({ title: res.msg, icon: "none" })
                    }
                })
                .catch(() => {
                    wx.showToast({ title: "网络异常，参与失败", icon: "none" })
                })
                .finally(() => {
                    joining = false
                    this.setData({ busy: false })
                })
        })
    },

    finishActivity() {
        // 倒计时归零不等于服务端已经开奖（管理台可能手动延后），
        // 所以这里仍然要去问一次真实状态，拿到后再弹结果。
        this.getStatus({ silent: true, openPopup: true })
    },

    onVisibleChange(e: any) {
        this.setData({ visible: e.detail.visible })
    },

    onClose() {
        this.setData({ visible: false })
    },

    showStatus() {
        this.setData({ visible: true })
    },

    /**
     * 连击 5 次进管理入口 —— **已移除**。
     *
     * <p>历史上这里是现场主持人进管理后台的隐蔽入口（不给普通宾客看见按钮）。
     * 小程序的管理功能已整体下线（现场管理收在电脑上的管理台），所以这个手势连同
     * activity.wxml 上的 bindtap 一起删掉了：留着一个跳「我的」页的手势只会让人困惑。
     */

    // 定义循环动画函数
    scaleAnimation() {
        this.anni()
        this.stopScale()
        scaleTimer = setInterval(() => {
            this.anni()
        }, 2000)
    },

    stopScale() {
        if (scaleTimer) {
            clearInterval(scaleTimer)
            scaleTimer = null
        }
    },

    anni() {
        const animation = wx.createAnimation({
            duration: 1000,
            timingFunction: 'linear'
        })
        animation.scale(1.2).step()
        setTimeout(() => {
            animation.scale(1).step()
            this.setData({
                animationData: animation.export(),
                fontSize: this.data.fontSize
            })
        }, 1000)

        this.setData({
            animationData: animation.export(),
            fontSize: this.data.fontSize
        })
    }
})
