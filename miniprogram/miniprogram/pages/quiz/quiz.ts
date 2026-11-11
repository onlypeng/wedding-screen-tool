import quizApi from '../../utils/quizApi'
import type { QuizState } from '../../utils/quizApi'
import { nickName } from '../../utils/common'
import {
    brandHeadline,
    loadSiteConfig,
    miniShake,
    navBarTitle,
    quizFeatureOn,
} from '../../utils/siteConfig'

/**
 * 默契问答 —— 主持人出一题，全场抢答，答对先后上榜。
 *
 * <h3>三条与服务端对齐的规则，改这个页面之前先看</h3>
 * <ol>
 *   <li><b>公布前拿不到答案</b>：{@code revealed=false} 时 {@code answerIndex} 恒为 -1，
 *       这是服务端故意的（公开读的载荷一旦带答案，抓包就能作弊）。
 *       所以「标出正确选项」必须挂在 {@code revealed} 上，不能提前画；</li>
 *   <li><b>只在 running 期间作答有效</b>：出题前 / 结算后提交的答案服务端是直接丢弃的，
 *       客户端提前把按钮锁掉，比让宾客点了没反应要好；</li>
 *   <li><b>一人只记一次</b>：重复提交是空操作。客户端照样要本地记 {@code answered}
 *       —— 服务端为了不让「谁答了」变成可枚举信息，没有把「我答了没」下发。</li>
 * </ol>
 *
 * <h3>倒计时按服务端时钟算</h3>
 * 与摇一摇同一套做法：每次拉状态记下 {@code serverTs - Date.now()} 的偏移，
 * 再用「结束时刻 - (本机时间 + 偏移)」算剩余。本机时钟被改过时，
 * 直接拿 {@code endAt - Date.now()} 会与「满 45 秒结算」对不上。
 */
const STATE_POLL_MS = 1200

/** 本地节拍：只用来刷倒计时 */
const TICK_MS = 250

/** 连续失败到这个次数才提示：一次抖动不值得打断宾客，连续三次说明真连不上 */
const FAIL_TOAST_STREAK = 3

/** 榜单里「用了几秒」的展示精度：小数位对宾客没有意义，只让人看不懂 */
function secText(seconds: number): string {
    const s = Number(seconds)
    if (!Number.isFinite(s) || s <= 0) return '0.0'
    return (Math.round(s * 10) / 10).toFixed(1)
}

/** 榜单一行（在服务端 Row 基础上补了渲染要用的派生字段） */
interface BoardRow {
    rank: number
    nickName: string
    avatarUrl: string
    secText: string
    /** 是否是「我」（按昵称比对，重名会误伤，但榜单本来就不带 openid） */
    isMe: boolean
}

// ---- 模块级：定时器与时钟偏移不属于 data，且必须能在 onUnload 里彻底清掉 ----

/** 服务端时钟 - 本机时钟（毫秒） */
let clockOffset = 0
let stateTimer: any = null
let tickTimer: any = null
/** 本轮已提交：服务端不下发「我答了没」，只能本地记 */
let answeredRound = 0
/** 本轮选了哪个选项，-1 = 没选 */
let pickedIndex = -1
/**
 * 本页实例还没收到过状态。
 *
 * <p>为什么「是不是新一轮」要排除第一次：这两个变量是模块级的（跨页面实例保留），
 * 宾客答完退出、再在同一轮里进来时，若把「roundId 从 0 变成 5」误判成换轮，
 * 就会把「已作答」清掉 —— 宾客再点一次，服务端按「一人一次」丢弃，点了没反应。
 * 保留反而是对的：本轮确实答过了。
 */
let firstState = true
/** 状态轮询连续失败次数 */
let failStreak = 0

Page({
    data: {
        /** 页头那一行婚礼抬头（新人名 · 短日期），没配就不渲染 */
        headline: brandHeadline(),

        /** 强调色沿用站点下发的主题色（三个玩法共用一套品牌色） */
        accent: miniShake().accent,
        /** 没头像时的占位图（直接给 image src，空串会让头像位裂图） */
        defAvatar: '../../img/valentine_011-hearts-love-affection-like.png',

        enabled: quizFeatureOn(),
        /** 「为什么不能答」：true = 站点开放但被主持人临时暂停 */
        paused: false,
        running: false,
        /** 轮次序号：0 = 还没出题 */
        roundId: 0,
        endAt: 0,
        /** 本轮时长（秒）：进度条要按它算百分比，服务端没给就用 45 秒 */
        durationSec: 45,
        /** 剩余秒数（按服务端时钟算） */
        leftSec: 0,
        /** 倒计时条百分比 0–100 */
        progress: 0,

        question: '',
        options: [] as string[],
        /** 选项前缀 A/B/C/D；预置而不是在 WXML 里拼三元，是为了少一层渲染分支 */
        optLabels: ['A', 'B', 'C', 'D'],
        revealed: false,
        /** 正确选项下标；公布前恒为 -1 */
        answerIndex: -1,

        /** 参与人数 / 答对人数 */
        total: 0,
        correctCount: 0,
        ranking: [] as BoardRow[],

        /** 我选了哪个（-1 = 未作答） */
        myPick: -1,
        /** 是否已作答（服务端不下发，落本地；换轮归零） */
        answered: false,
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

    /** 报到：把资料预热到服务端，顺便拿到第一份状态 */
    join() {
        quizApi.join()
            .then((res) => {
                if (res.code == 200 && res.data) this.applyState(res.data)
                else wx.showToast({ title: (res && res.msg) || '进入题目失败', icon: 'none' })
            })
            .catch((err) => {
                wx.showToast({ title: (err && err.msg) || '网络异常，请重试', icon: 'none' })
            })
    },

    /** 拉一次状态（定时器也会调；失败要提示，但连续失败才提示，见 FAIL_TOAST_STREAK） */
    refresh() {
        quizApi.state()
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

    applyState(s: QuizState) {
        const enabled = s.enabled !== false
        const paused = !enabled && quizFeatureOn()

        // 时钟偏移：只信服务端的相对差值，不信任本机绝对时间
        clockOffset = (s.serverTs || Date.now()) - Date.now()

        // 换轮：上一轮的「已作答 / 选了啥」不属于新题
        const newRound = !firstState && Number(s.roundId) !== Number(this.data.roundId)
        if (newRound) {
            answeredRound = 0
            pickedIndex = -1
        }
        firstState = false

        const me = nickName()
        const ranking: BoardRow[] = (Array.isArray(s.ranking) ? s.ranking : []).map((r) => ({
            rank: r.rank,
            nickName: r.nickName || '',
            avatarUrl: r.avatarUrl || '',
            secText: secText(r.seconds),
            isMe: !!me && r.nickName === me,
        }))

        this.setData({
            enabled,
            paused,
            running: !!s.running,
            roundId: s.roundId || 0,
            endAt: s.endAt || 0,
            durationSec: s.durationSec > 0 ? s.durationSec : this.data.durationSec,
            question: s.question || '',
            options: Array.isArray(s.options) ? s.options : [],
            revealed: !!s.revealed,
            answerIndex: typeof s.answerIndex === 'number' ? s.answerIndex : -1,
            total: s.total || 0,
            correctCount: s.correctCount || 0,
            ranking,
            answered: answeredRound === Number(s.roundId) && pickedIndex >= 0,
            myPick: answeredRound === Number(s.roundId) ? pickedIndex : -1,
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
    //  作答
    // ==================================================================

    onTapOption(e: any) {
        // 结算期 / 暂停期点了也没用（服务端会丢弃），直接拦住比给一个假反馈诚实
        if (!this.data.enabled || !this.data.running || this.data.answered) return

        const index = Number(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.index)
        if (!Number.isFinite(index) || index < 0) return

        // 先落本地再发请求：现场网慢时「点了没反应」比「榜单晚一点更新」难受得多
        answeredRound = Number(this.data.roundId)
        pickedIndex = index
        this.setData({ answered: true, myPick: index })
        wx.vibrateShort({ type: 'light', fail: () => { } } as any)

        quizApi.answer(index)
            .then((res) => {
                if (res.code == 200 && res.data) this.applyState(res.data)
                else wx.showToast({ title: (res && res.msg) || '提交失败，请再试一次', icon: 'none' })
            })
            .catch((err) => {
                wx.showToast({ title: (err && err.msg) || '网络异常，请再试一次', icon: 'none' })
            })
    },
})
