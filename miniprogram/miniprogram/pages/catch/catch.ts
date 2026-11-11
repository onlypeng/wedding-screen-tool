import catchApi from '../../utils/catchApi'
import type { CatchState } from '../../utils/catchApi'
import { nickName } from '../../utils/common'
import {
    brandHeadline,
    catchFeatureOn,
    loadSiteConfig,
    miniShake,
    navBarTitle,
} from '../../utils/siteConfig'

/**
 * 接福气 —— 司仪开一轮，手机屏幕上飘落福袋，宾客点中一个记一份福气。
 *
 * <h3>福袋全在客户端生成，不走网络</h3>
 * 一轮 30 秒里每个客户端会飘出几十个福袋；若由服务端下发位置，全场几百人就是
 * 每秒几万条消息。所以位置 / 时机 / 飘落速度全是本地随机出来的，
 * 服务端只认「你又点中了几个」这个结果，并按单次增量上限夹取（改包狂点刷不爆榜）。
 *
 * <h3>为什么用 CSS 动画而不是 canvas</h3>
 * 真机上 canvas 的逐帧绘制在「低端机 + 页面还有其他轮询」时会掉帧，
 * 而且各家基础库对 canvas 2d / 旧版 canvas 的支持不一致。
 * 这里给每个福袋一个独立的 {@code animation-duration} / {@code animation-delay}，
 * 交给合成层去做 —— 客户端侧每 200ms 只有一次倒计时 setData。
 *
 * <h3>倒计时要按服务端时钟算</h3>
 * 与摇一摇同一套做法：每次拉状态记下 {@code serverTs - Date.now()} 的偏移，
 * 再用「结束时刻 - (本机时间 + 偏移)」算剩余。
 */
const STATE_POLL_MS = 1500

/** 本地节拍：倒计时刷新 + 到点上报 */
const TICK_MS = 200

/** 上报间隔 / 攒够就报：现场几百人同时点，不能点一个报一条 */
const FLUSH_GAP_MS = 800
const FLUSH_AT = 4

/** 待报数上限：与服务端 CatchService.MAX_DELTA 对齐，攒多了上报也会被夹掉 */
const PENDING_MAX = 10

/** 同屏福袋个数：够热闹，又不至于让低端机掉帧 */
const BAG_COUNT = 7

/** 同一个福袋的重复点击冷却：连点同一个袋子不该连加好几次 */
const HIT_COOLDOWN_MS = 400

/** 点中后福袋隐藏多久再出现 */
const HIT_HIDE_MS = 420

/** 失败提示的最小间隔：上报是每 800ms 一次，网络断时不能每 800ms 弹一次 toast */
const TOAST_GAP_MS = 8000

/** 连续失败到这个次数才提示状态轮询（一次抖动不值得打断宾客） */
const FAIL_TOAST_STREAK = 3

/** 一个飘落中的福袋 */
interface Bag {
    id: number
    /** 起始横向位置（容器百分比） */
    left: number
    /** 一次飘落的时长（毫秒） */
    dur: number
    /** 负的 animation-delay：让袋子一开始就处在飘落的不同阶段，不用等第一轮 */
    delay: number
    /** 左右摇摆的周期（毫秒） */
    sway: number
    /** 刚被点中：短暂隐藏，给「点中了」一个视觉交代 */
    hit: boolean
}

/** 福气榜一行（在服务端 Row 基础上补了渲染要用的派生字段） */
interface BoardRow {
    rank: number
    nickName: string
    avatarUrl: string
    count: number
    isMe: boolean
}

// ---- 模块级：定时器 / 时钟偏移 / 待报数都不属于 data，且必须能在 onUnload 里彻底清掉 ----

let clockOffset = 0
let stateTimer: any = null
let tickTimer: any = null
/** 待上报的福袋个数 */
let pending = 0
let lastFlushAt = 0
/** 每个福袋上次被点中的时刻（按下标对齐 bags） */
let hitAt: number[] = []
/** 「点中后恢复显示」的延时器，退页时要一起清掉 */
let hitTimers: any[] = []
let failStreak = 0
let lastToastAt = 0

/** 频繁操作（上报失败）走节流提示，避免断网时每 800ms 弹一次 */
function toastThrottled(title: string) {
    const now = Date.now()
    if (now - lastToastAt < TOAST_GAP_MS) return
    lastToastAt = now
    wx.showToast({ title, icon: 'none' })
}

Page({
    data: {
        /** 页头那一行婚礼抬头（新人名 · 短日期），没配就不渲染 */
        headline: brandHeadline(),

        /** 强调色沿用站点下发的主题色（三个玩法共用一套品牌色） */
        accent: miniShake().accent,
        /** 没头像时的占位图（直接给 image src，空串会让头像位裂图） */
        defAvatar: '../../img/valentine_011-hearts-love-affection-like.png',

        enabled: catchFeatureOn(),
        /** 「为什么不能玩」：true = 站点开放但被主持人临时暂停 */
        paused: false,
        running: false,
        /**
         * 是否真的在飘福袋。
         *
         * <p>为什么不直接用 {@code running}：服务端轮询有 1.5s 的窗口，
         * 到点了服务端会置 running=false，但本机可能还要再过最多 1.5s 才知道。
         * 只看 running 的话，倒计时已经归零而袋子还在往下飘，宾客会继续点、点了却不计分。
         * 所以这里再与「按服务端时钟算的剩余秒数」相与。
         */
        playing: false,
        roundId: 0,
        endAt: 0,
        durationSec: 30,
        leftSec: 0,
        progress: 0,

        /** 我接到的福袋个数（本地即时计数；权威值在服务端，用于出榜） */
        myCount: 0,
        total: 0,
        totalCount: 0,
        ranking: [] as BoardRow[],

        /** 飘落中的福袋 */
        bags: [] as Bag[],
    },

    onLoad() {
        this.applyConfig()
        loadSiteConfig().then(() => this.applyConfig())
    },

    onShow() {
        // 待报数是模块级的：上一回进页面没送出去的那些属于上一轮，不能算到这一轮头上
        pending = 0
        lastFlushAt = 0
        this.startTimers()
        this.join()
    },

    onHide() {
        this.stop()
    },

    onUnload() {
        // 必须清掉：否则返回后定时器还在对已销毁的页面 setData
        this.stop()
    },

    /** 离开页面：停定时器，并把待报数尽力送出去（别把用户点的福袋丢在这里） */
    stop() {
        this.flush()
        this.stopTimers()
        for (const t of hitTimers) clearTimeout(t)
        hitTimers = []
    },

    applyConfig() {
        this.setData({ accent: miniShake().accent, headline: brandHeadline() })
        wx.setNavigationBarTitle({ title: navBarTitle() })
    },

    // ==================================================================
    //  状态同步
    // ==================================================================

    join() {
        catchApi.join()
            .then((res) => {
                if (res.code == 200 && res.data) this.applyState(res.data)
                else wx.showToast({ title: (res && res.msg) || '进入接福气失败', icon: 'none' })
            })
            .catch((err) => {
                wx.showToast({ title: (err && err.msg) || '网络异常，请重试', icon: 'none' })
            })
    },

    refresh() {
        catchApi.state()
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

    applyState(s: CatchState) {
        const enabled = s.enabled !== false
        const paused = !enabled && catchFeatureOn()

        // 时钟偏移：只信服务端的相对差值，不信任本机绝对时间
        clockOffset = (s.serverTs || Date.now()) - Date.now()

        // 换轮：本地计数与待报数都属于上一轮，必须丢掉
        const newRound = Number(s.roundId) !== Number(this.data.roundId)
        if (newRound) {
            pending = 0
        }

        const me = nickName()
        const ranking: BoardRow[] = (Array.isArray(s.ranking) ? s.ranking : []).map((r) => ({
            rank: r.rank,
            nickName: r.nickName || '',
            avatarUrl: r.avatarUrl || '',
            count: r.count || 0,
            isMe: !!me && r.nickName === me,
        }))

        this.setData({
            enabled,
            paused,
            running: !!s.running,
            roundId: s.roundId || 0,
            endAt: s.endAt || 0,
            durationSec: s.durationSec > 0 ? s.durationSec : this.data.durationSec,
            total: s.total || 0,
            totalCount: s.totalCount || 0,
            ranking,
            myCount: newRound ? 0 : this.data.myCount,
        })

        // 进页面时可能已经是「轮次进行中」，那时没有 newRound，得靠袋子还是空的来补生成
        if (newRound || this.data.bags.length === 0) this.spawnBags()

        if (!enabled) pending = 0
        this.updateCountdown()
    },

    /** 按服务端时钟算剩余时间与进度条，并顺带把 playing 校准掉 */
    updateCountdown() {
        const endAt = this.data.endAt || 0
        let leftSec = 0
        let progress = 0
        if (endAt) {
            const left = endAt - (Date.now() + clockOffset)
            leftSec = Math.max(0, Math.ceil(left / 1000))
            const duration = Math.max(1, this.data.durationSec) * 1000
            progress = Math.max(0, Math.min(100, Math.round((left / duration) * 100)))
        }
        const playing = this.data.enabled && this.data.running && leftSec > 0
        if (leftSec !== this.data.leftSec || progress !== this.data.progress) {
            this.setData({ leftSec, progress })
        }
        if (playing !== this.data.playing) this.setData({ playing })
    },

    // ==================================================================
    //  定时器
    // ==================================================================

    startTimers() {
        this.stopTimers()
        tickTimer = setInterval(() => this.onTick(), TICK_MS)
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

    onTick() {
        this.updateCountdown()
        if (!this.data.enabled) return
        const now = Date.now()
        if (pending > 0 && (pending >= FLUSH_AT || now - lastFlushAt >= FLUSH_GAP_MS)) {
            lastFlushAt = now
            this.flush()
        }
    },

    // ==================================================================
    //  福袋
    // ==================================================================

    /**
     * 生成一屏福袋。
     *
     * <p><b>用负的 animation-delay</b>：正延迟会让所有袋子在一开始齐刷刷地在屏幕外排队，
     * 前两秒空荡荡。负延迟等于「动画已经跑了 N 毫秒」，一开局就是错落有致的一片。
     */
    spawnBags() {
        const bags: Bag[] = []
        hitAt = []
        for (let i = 0; i < BAG_COUNT; i++) {
            bags.push({
                id: i,
                left: 4 + Math.floor(Math.random() * 84),
                dur: 2600 + Math.floor(Math.random() * 1500),
                delay: -Math.floor(Math.random() * 4000),
                sway: 1100 + Math.floor(Math.random() * 1000),
                hit: false,
            })
            hitAt.push(0)
        }
        this.setData({ bags })
    },

    onTapBag(e: any) {
        // 结算期点了也不计分（服务端按轮次记账），直接拦住比给一个假反馈诚实
        if (!this.data.enabled || !this.data.playing) return

        const i = Number(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.index)
        if (!Number.isInteger(i) || i < 0 || i >= this.data.bags.length) return

        const now = Date.now()
        if (now - (hitAt[i] || 0) < HIT_COOLDOWN_MS) return
        hitAt[i] = now

        // 先落本地再攒着上报：等 800ms 回来才变数字，手感会非常糟
        pending = Math.min(PENDING_MAX, pending + 1)
        const bags = this.data.bags.slice()
        bags[i] = { ...bags[i], hit: true }
        this.setData({ bags, myCount: this.data.myCount + 1 })
        wx.vibrateShort({ type: 'light', fail: () => { } } as any)

        const t = setTimeout(() => {
            const cur = this.data.bags
            if (i < cur.length && cur[i].hit) {
                const next = cur.slice()
                next[i] = { ...next[i], hit: false }
                this.setData({ bags: next })
            }
        }, HIT_HIDE_MS)
        // 按袋子下标存而不是往数组里堆：一轮下来会有几百次点击，堆着就几百个延时器
        hitTimers[i] = t

        if (pending >= FLUSH_AT) this.flush()
    },

    /**
     * 上报待报数。
     *
     * <p><b>失败必须回填</b>：直接把 pending 清零的话，一次网络抖动就白点一大截，
     * 而用户完全看不出发生了什么（数字还在涨，榜单不动）。
     */
    flush() {
        if (pending <= 0) return
        const count = pending
        pending = 0
        catchApi.report(count)
            .then((res) => {
                if (res.code == 200 && res.data) this.applyState(res.data)
                else toastThrottled((res && res.msg) || '福气值没记上，再点几个~')
            })
            .catch((err) => {
                pending = Math.min(PENDING_MAX, pending + count)
                toastThrottled((err && err.msg) || '网络异常，福气值稍后补上')
            })
    },
})
