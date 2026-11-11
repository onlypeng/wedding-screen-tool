import shakeApi from '../../utils/shakeApi'
import type { ShakeRow, ShakeState } from '../../utils/shakeApi'
import { nickName } from '../../utils/common'
import {
    brandHeadline,
    loadSiteConfig,
    miniShake,
    navBarTitle,
    shakeFeatureOn,
} from '../../utils/siteConfig'

/**
 * 摇一摇 —— 全场一起摇手机、大屏实时榜单的集体游戏。
 *
 * <h3>权威计数在服务端，客户端只是个「计数器 + 上报器」</h3>
 * 客户端改包最多摇到服务端设的上限，刷不爆榜单；名次一律以服务端返回的为准。
 * 客户端本地那个大数字（{@code myCount}）只是为了「摇一下马上有反馈」——
 * 如果等 800ms 的上报回来再变，手感会非常糟。
 *
 * <h3>三条容易踩的坑，改这个页面之前先看</h3>
 * <ol>
 *   <li><b>别每摇一下发一条请求</b>：几百人 × 每秒 5 下 = 每秒上千请求。
 *       这里累积到 {@value #FLUSH_GAP_MS}ms 才上报一次，且失败要<b>回填</b>待报数，
 *       否则一丢包就白摇了；</li>
 *   <li><b>倒计时要按服务端时钟算</b>：客户端时间被改过就会与「满 30 秒结算」对不上
 *       （表现为倒计时归零后榜单迟迟不动）。所以每次都记下 {@code serverTs - Date.now()}
 *       的偏移量，再用「结束时刻 - (本机时间 + 偏移)」算剩余；</li>
 *   <li><b>换轮必须归零本地计数</b>：判据是 {@code roundId} 变化，不是 {@code running}。
 *       只判 running 的话，结算期仍然 running=false，下一轮开始时本地数字会接着往上加。</li>
 * </ol>
 *
 * <h3>开关（两层）</h3>
 * 站点开关 {@code features.shakeGame} 管「本场是否提供这个玩法」，现场开关
 * （大屏控制台一键、运行态落库）管「此刻开不开」；服务端把两者相与后放进 {@code enabled}。
 * 这里每次拉状态都看它：变 false 立刻停采集、清掉待报数、把玩法区收起。
 * 前端藏按钮不算数，但服务端拒收时也必须让用户看到原因，而不是一直摇不出成绩。
 * 两种「不能摇」在页面上分开说（见 {@code paused}）—— 现场暂停是临时的，站点未开放不是。
 */

/** 判定为「摇了一下」的加速度阈值（g）。静止时模长约 1，正常甩动会到 2 以上 */
const ACC_THRESHOLD = 1.75

/** 两次计数的最小间隔：一次甩动会产生好几个加速度峰值，不设冷却会一次甩出十下 */
const SHAKE_COOLDOWN_MS = 200

/** 上报间隔：越短越准（结算那一刻丢得越少），越长越省。800ms 是手感与负载的平衡点 */
const FLUSH_GAP_MS = 800

/** 轮次状态轮询间隔：用来对齐轮次 / 榜单 / 开关 */
const STATE_POLL_MS = 2500

/** 本地节拍：倒计时刷新 + 到点上报表 */
const TICK_MS = 250

/** 待报数上限：网络一直不通时别无限攒着（攒多了上报也会被服务端按 MAX_DELTA 夹掉） */
const PENDING_MAX = 60

// ---- 模块级：这些访问器（加速度回调 / 定时器）不属于 data，且必须能在 onUnload 里彻底清掉 ----

/** 待上报的摇动次数 */
let pending = 0
/** 上一次上报时刻 */
let lastFlushAt = 0
/** 上一次有效摇动时刻（冷却用） */
let lastShakeAt = 0
/** 服务端时钟 - 本机时钟（毫秒）。放模块级而不是 data：它每次拉状态都变，进 data 会白引起渲染 */
let clockOffset = 0
/** 已注册的加速度回调（wx.offAccelerometerChange 要靠同一个引用才能摘掉） */
let accHandler: ((res: any) => void) | null = null
let stateTimer: any = null
let tickTimer: any = null

Page({
    data: {
        /** 页头那一行婚礼抬头（新人名 · 短日期），没配就不渲染 */
        headline: brandHeadline(),

        cfg: miniShake(),

        /**
         * 服务端权威开关：现在能不能摇。
         *
         * 它是**合成值** —— 站点开关（本场是否提供这个玩法）与现场开关（司仪此刻开没开）
         * 相与的结果。客户端不需要自己算，服务端每次拉状态都会给最新的。
         */
        enabled: shakeFeatureOn(),
        /**
         * 「为什么不能摇」：true = 站点是开放的，只是被主持人临时暂停了。
         *
         * <p>为什么不只用 `enabled` 一个布尔：两种情况给宾客的说法完全不同 ——
         * 临时暂停要说「稍后再来」（否则宾客会以为整场都没有这个环节了），
         * 而站点没开放根本不必解释。
         * 客户端能分辨，是因为它自己知道站点开关（`shakeFeatureOn()`），
         * 而服务端给的 `enabled` 已是两者相与的结果。
         */
        paused: false,
        /** 本轮是否进行中 */
        running: false,
        /**
         * 是否处于**手动开轮**模式（司仪点「开始新一轮」才开）。
         *
         * <p>它只决定「下一轮什么时候来」，**不决定能不能摇**（那是 `enabled`）。
         * 拿它是为了把 `running=false` 说清楚：自动模式是「马上开始下一轮」，
         * 手动模式是「等主持人喊开始」—— 只按 running 说，手动模式下会给出一句
         * 永远兑现不了的承诺，宾客对着不动的榜单一直摇。
         */
        manual: false,
        /** 是否有人摇过 */
        active: false,

        /** 本轮已摇次数（本地计数，只为即时反馈） */
        myCount: 0,
        /** 剩余秒数（按服务端时钟算） */
        leftSec: 0,
        /** 倒计时条的百分比，0–100 */
        progress: 0,

        roundId: 0,
        endAt: 0,

        /** 全场数据 */
        total: 0,
        totalCount: 0,
        ranking: [] as ShakeRow[],

        /** 自己的昵称，用于在榜单里高亮「我」 */
        meNick: '',

        /** 加速度计是否已启动（没启动就提示「摇一摇没生效」比默默无用要好） */
        listening: false,
    },

    onLoad() {
        this.applyConfig()
        loadSiteConfig().then(() => this.applyConfig())
    },

    onShow() {
        // 回到本页：重新开始采集与轮询
        this.startTimers()
        this.join()
        this.startListen()
    },

    onHide() {
        this.pause()
    },

    onUnload() {
        this.pause()
    },

    /** 离开页面：停采集 + 停定时器，并把待报数尽力送出去（别把用户摇的几十下丢在这里） */
    pause() {
        this.flush()
        this.stopListen()
        this.stopTimers()
    },

    applyConfig() {
        this.setData({ cfg: miniShake(), meNick: nickName(), headline: brandHeadline() })
        wx.setNavigationBarTitle({ title: navBarTitle() })
    },

    // ==================================================================
    //  状态同步
    // ==================================================================

    /** 报到：把资料预热到服务端，顺便拿到第一份状态 */
    join() {
        shakeApi.join()
            .then((res) => {
                if (res.code == 200 && res.data) this.applyState(res.data)
            })
            .catch(() => {
                // 报到失败不影响后续（第一次上报时会再建一次计数项）
            })
    },

    /** 拉一次状态（定时器与 onShow 都会调，一律静默） */
    refresh() {
        shakeApi.state()
            .then((res) => {
                if (res.code == 200 && res.data) this.applyState(res.data)
            })
            .catch(() => {
                // 网络抖动就沿用上一份状态：不清空倒计时，也不弹提示
            })
    },

    /** 把服务端状态落到本页 */
    applyState(s: ShakeState) {
        const enabled = s.enabled !== false
        const paused = !enabled && shakeFeatureOn()

        // 时钟偏移：只信服务端的相对差值，不信任本机绝对时间
        clockOffset = (s.serverTs || Date.now()) - Date.now()

        // 换轮：本地计数与待报数都属于上一轮，必须丢掉
        const newRound = Number(s.roundId) !== Number(this.data.roundId)
        if (newRound) {
            pending = 0
        }

        this.setData({
            enabled,
            paused,
            running: !!s.running,
            manual: !!s.manual,
            active: !!s.active,
            roundId: s.roundId || 0,
            endAt: s.endAt || 0,
            total: s.total || 0,
            totalCount: s.totalCount || 0,
            ranking: Array.isArray(s.ranking) ? s.ranking : [],
            myCount: newRound ? 0 : this.data.myCount,
        })

        if (!enabled) {
            // 被关掉：停采集与上报，别让用户对着一个摇不出成绩的页面使劲
            pending = 0
            this.stopListen()
        } else if (!this.data.listening) {
            // 从「关闭」恢复过来（或首次进入）时补上采集
            this.startListen()
        }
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
        const duration = (this.data.cfg.durationSec || 30) * 1000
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
        if (pending > 0 && now - lastFlushAt >= FLUSH_GAP_MS) {
            lastFlushAt = now
            this.flush()
        }
    },

    // ==================================================================
    //  采集与上报
    // ==================================================================

    startListen() {
        if (!this.data.enabled) return
        // 每次都先摘掉旧的：onShow 可能被反复触发，直接 on 会叠加出多份回调
        this.stopListen()
        accHandler = (res: any) => this.countShake(res)
        wx.startAccelerometer({
            interval: 'game',
            success: () => this.setData({ listening: true }),
            fail: () => {
                accHandler = null
                this.setData({ listening: false })
            },
        })
        wx.onAccelerometerChange(accHandler)
    },

    stopListen() {
        if (accHandler) {
            // 摘回调要用同一个函数引用，所以 accHandler 存在模块级
            if (typeof wx.offAccelerometerChange === 'function') {
                wx.offAccelerometerChange(accHandler)
            }
            accHandler = null
        }
        wx.stopAccelerometer({ fail: () => { } })
        if (this.data.listening) this.setData({ listening: false })
    },

    /** 加速度回调：判一次「有效摇动」 */
    countShake(res: any) {
        if (!this.data.enabled || !this.data.running) return
        const x = Number(res && res.x) || 0
        const y = Number(res && res.y) || 0
        const z = Number(res && res.z) || 0
        const magnitude = Math.sqrt(x * x + y * y + z * z)
        if (magnitude < ACC_THRESHOLD) return

        const now = Date.now()
        if (now - lastShakeAt < SHAKE_COOLDOWN_MS) return
        lastShakeAt = now

        pending = Math.min(PENDING_MAX, pending + 1)
        const myCount = this.data.myCount + 1
        this.setData({ myCount })
        // 每 10 下一震：太密会把手震麻，完全不振又缺少「在计数」的实感
        if (myCount % 10 === 0) {
            wx.vibrateShort({ type: 'light', fail: () => { } } as any)
        }
    },

    /**
     * 上报待报数。
     *
     * <p><b>失败必须回填</b>：直接把 pending 清零的话，一次网络抖动就白摇一大截，
     * 而用户完全看不出发生了什么（数字还在跳，榜单不动）。
     */
    flush() {
        if (pending <= 0) return
        const count = pending
        pending = 0
        shakeApi.report(count)
            .then((res) => {
                if (res.code == 200 && res.data) this.applyState(res.data)
            })
            .catch(() => {
                pending = Math.min(PENDING_MAX, pending + count)
            })
    },
})
