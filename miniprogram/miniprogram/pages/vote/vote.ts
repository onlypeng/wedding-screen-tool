import voteApi from '../../utils/voteApi'
import type { VoteState } from '../../utils/voteApi'
import {
    brandHeadline,
    loadSiteConfig,
    miniShake,
    navBarTitle,
    voteFeatureOn,
} from '../../utils/siteConfig'

/**
 * 心动投票 —— 司仪发起一个新人向的二选一，宾客各投一票，大屏实时出比例。
 *
 * <h3>可以改投，为什么</h3>
 * 现场经常点错，而且「看着对面涨上去忍不住改投」本身就是乐趣。
 * 服务端以最后一次为准（会先把旧票从原阵营扣掉），所以计数不会虚高。
 *
 * <h3>「我投了谁」只能本地记</h3>
 * 状态载荷是全场共享的一份（大屏也读它），带个人选择就得每人一份，
 * 服务端因此<b>不下发</b>「这一票是谁投的」。所以高亮「我站这边」用的是本地变量，
 * 页面被销毁后重进就丢了 —— 表现为「票数里有我，但高亮没了」。这是已知取舍，
 * 比起让服务端为每个人各存一份状态，丢一个高亮划算得多。
 *
 * <h3>倒计时要按服务端时钟算</h3>
 * 与摇一摇同一套做法：每次拉状态记下 {@code serverTs - Date.now()} 的偏移，
 * 再用「结束时刻 - (本机时间 + 偏移)」算剩余。
 */
const STATE_POLL_MS = 1500

/** 本地节拍：只用来刷倒计时 */
const TICK_MS = 250

/** 连续失败到这个次数才提示状态轮询（一次抖动不值得打断宾客） */
const FAIL_TOAST_STREAK = 3

// ---- 模块级：定时器与时钟偏移不属于 data，且必须能在 onUnload 里彻底清掉 ----

let clockOffset = 0
let stateTimer: any = null
let tickTimer: any = null
/** 本轮投了哪边（-1 = 未投）；服务端不下发，只能本地记 */
let pickedRound = 0
let pickedIndex = -1
/**
 * 本页实例还没收到过状态。
 *
 * <p>为什么「是不是新一轮」要排除第一次：这两个变量是模块级的（跨页面实例保留），
 * 宾客投完退出、再在同一轮里进来时，若把「roundId 从 0 变成 3」误判成换轮，
 * 就会把「我站这边」的高亮清掉 —— 票还在，高亮没了，看着像没投上。
 */
let firstState = true
let failStreak = 0

Page({
    data: {
        /** 页头那一行婚礼抬头（新人名 · 短日期），没配就不渲染 */
        headline: brandHeadline(),

        /** 强调色沿用站点下发的主题色（三个玩法共用一套品牌色） */
        accent: miniShake().accent,

        enabled: voteFeatureOn(),
        /** 「为什么不能投」：true = 站点开放但被主持人临时暂停 */
        paused: false,
        running: false,
        /** 轮次序号：0 = 还没发起 */
        roundId: 0,
        endAt: 0,
        durationSec: 60,
        leftSec: 0,
        progress: 0,

        question: '',
        optionA: '',
        optionB: '',
        countA: 0,
        countB: 0,
        totalCount: 0,
        revealed: false,

        /** 我投了哪边（-1 = 未投） */
        myPick: -1,
        /** A / B 的百分比（整数，两边加起来是 100；没人投时都是 0） */
        pctA: 0,
        pctB: 0,
        /**
         * 公布后哪边领先。
         *
         * <p>为什么不直接在 WXML 里写 {@code leader === 'a'}：类名得能被引擎静态看到，
         * 拼在三元里的字符串字面量既不好回归，也会让「赢了」这个状态散落在模板里。
         * 这里落两个布尔，模板只管选类名。
         */
        winA: false,
        winB: false,
        /** 公布后两边同票（都是赢家） */
        tie: false,
    },

    onLoad() {
        this.applyConfig()
        loadSiteConfig().then(() => this.applyConfig())
    },

    onShow() {
        this.startTimers()
        this.join()
    },

    onHide() {
        this.stopTimers()
    },

    onUnload() {
        // 必须清掉：否则返回后定时器还在对已销毁的页面 setData
        this.stopTimers()
        // 下一回进页面要重新判「是不是新一轮」
        firstState = true
    },

    applyConfig() {
        this.setData({ accent: miniShake().accent, headline: brandHeadline() })
        wx.setNavigationBarTitle({ title: navBarTitle() })
    },

    // ==================================================================
    //  状态同步
    // ==================================================================

    join() {
        voteApi.join()
            .then((res) => {
                if (res.code == 200 && res.data) this.applyState(res.data)
                else wx.showToast({ title: (res && res.msg) || '进入投票失败', icon: 'none' })
            })
            .catch((err) => {
                wx.showToast({ title: (err && err.msg) || '网络异常，请重试', icon: 'none' })
            })
    },

    refresh() {
        voteApi.state()
            .then((res) => {
                failStreak = 0
                if (res.code == 200 && res.data) this.applyState(res.data)
            })
            .catch(() => {
                failStreak++
                if (failStreak >= FAIL_TOAST_STREAK) {
                    failStreak = 0
                    wx.showToast({ title: '网络好像不太稳，正在重试…', icon: 'none' })
                }
            })
    },

    applyState(s: VoteState) {
        const enabled = s.enabled !== false
        const paused = !enabled && voteFeatureOn()

        // 时钟偏移：只信服务端的相对差值，不信任本机绝对时间
        clockOffset = (s.serverTs || Date.now()) - Date.now()

        // 换轮：上一轮投的那一票不属于新话题
        const newRound = !firstState && Number(s.roundId) !== Number(this.data.roundId)
        if (newRound) {
            pickedRound = 0
            pickedIndex = -1
        }
        firstState = false

        const a = s.countA || 0
        const b = s.countB || 0
        const total = a + b
        const pctA = total > 0 ? Math.round((a / total) * 100) : 0

        this.setData({
            enabled,
            paused,
            running: !!s.running,
            roundId: s.roundId || 0,
            endAt: s.endAt || 0,
            durationSec: s.durationSec > 0 ? s.durationSec : this.data.durationSec,
            question: s.question || '',
            optionA: s.optionA || '',
            optionB: s.optionB || '',
            countA: a,
            countB: b,
            totalCount: s.totalCount || 0,
            revealed: !!s.revealed,
            // 用 100 - pctA 而不是再算一遍：两边百分比必须正好凑满，四舍五入会漏掉 1
            pctA,
            pctB: total > 0 ? 100 - pctA : 0,
            winA: !!s.revealed && total > 0 && a > b,
            winB: !!s.revealed && total > 0 && b > a,
            tie: !!s.revealed && total > 0 && a === b,
            myPick: pickedRound === Number(s.roundId) ? pickedIndex : -1,
        })
        this.updateCountdown()
    },

    /** 按服务端时钟算剩余时间与进度条 */
    updateCountdown() {
        const endAt = this.data.endAt || 0
        if (!endAt) {
            if (this.data.leftSec !== 0) this.setData({ leftSec: 0, progress: 0 })
            return
        }
        const left = endAt - (Date.now() + clockOffset)
        const leftSec = Math.max(0, Math.ceil(left / 1000))
        const duration = Math.max(1, this.data.durationSec) * 1000
        const progress = Math.max(0, Math.min(100, Math.round((left / duration) * 100)))
        if (leftSec !== this.data.leftSec || progress !== this.data.progress) {
            this.setData({ leftSec, progress })
        }
    },

    // ==================================================================
    //  定时器
    // ==================================================================

    startTimers() {
        this.stopTimers()
        tickTimer = setInterval(() => this.updateCountdown(), TICK_MS)
        stateTimer = setInterval(() => this.refresh(), STATE_POLL_MS)
        this.refresh()
    },

    stopTimers() {
        if (tickTimer) {
            clearInterval(tickTimer)
            tickTimer = null
        }
        if (stateTimer) {
            clearInterval(stateTimer)
            stateTimer = null
        }
    },

    // ==================================================================
    //  投票
    // ==================================================================

    onTapPick(e: any) {
        if (!this.data.enabled || this.data.roundId === 0) return

        const index = Number(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.index)
        if (index !== 0 && index !== 1) return

        // 先落本地再发请求：现场网慢时「点了没高亮」比「票数晚一点涨」难受得多
        pickedRound = Number(this.data.roundId)
        pickedIndex = index
        this.setData({ myPick: index })
        wx.vibrateShort({ type: 'light', fail: () => { } } as any)

        voteApi.pick(index)
            .then((res) => {
                if (res.code == 200 && res.data) this.applyState(res.data)
                else wx.showToast({ title: (res && res.msg) || '投票没成功，再点一次', icon: 'none' })
            })
            .catch((err) => {
                wx.showToast({ title: (err && err.msg) || '网络异常，请再试一次', icon: 'none' })
            })
    },
})
