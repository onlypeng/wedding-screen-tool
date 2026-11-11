import api from "../../utils/bulletApi"
import configApi from "../../utils/configApi"
import { hasProfile } from '../../utils/common'
import {
    bulletFeatureOn,
    loadSiteConfig,
    miniBullet,
    navBarTitle,
    resolveUrl,
    screenBgKind,
    type BgKind,
} from '../../utils/siteConfig'

/** 发送节流：两次点击至少间隔 2 秒（现场连点会刷屏，服务端开关只管总闸） */
let lastSendAt = 0

/** 单条弹幕最大字数（与服务端 BulletSendGuard.MAX_LENGTH 对齐；bullet.text 列宽 255，取 60） */
const MAX_BULLET_LENGTH = 60

/** 现场开关轮询间隔：司仪在大屏控制台关掉弹幕后，宾客侧最多 15 秒内就该变灰 */
const STATE_POLL_MS = 15000

/** 离开超过这么久再切回来就整页重拉（否则只靠轮询增量补） */
const STALE_RELOAD_MS = 30000

/** 最近一次成功拉到列表的时刻（模块级：它不参与渲染，不必进 data） */
let lastLoadAt = 0

/**
 * 把服务端一行弹幕修成可直接渲染的样子 —— **核心是头像要补域名**。
 *
 * <p>后端 `BulletManageDto.avatarUrl` 存的是 `/image/raw/{id}` 这种**本站相对路径**
 * （与 `BulletDto` 用于大屏推送的 `url` 是同一个值）。小程序把它直接塞进
 * `<image src>` 会当成**包内资源路径**去解析，必然加载失败；
 * 而因为它不是空串，wxml 里 `item.avatarUrl || 内置图` 的兜底也不会生效 ——
 * 表现就是「头像整片空白，且不报错」（真机非调试模式下连请求都发不出去，
 * `binderror` 也不触发，是最难查的一类）。
 *
 * <p>轮播图早就走 `resolveUrl()` 了，弹幕列表漏了 —— 同文件两套规则，迟早出事。
 */
function normalizeBullet(it: any): any {
    if (!it) return it
    return Object.assign({}, it, {
        // 兼容两种字段：新接口给 avatarUrl，WS 推送 / 旧数据给 url
        avatarUrl: resolveUrl(it.avatarUrl || it.url || ''),
    })
}

/**
 * 氛围背景的漂浮元素数量。
 *
 * 12 而不是大屏的 48：手机屏幕面积只有大屏的几十分之一，按密度折算本就是同一量级；
 * 更关键的是**弹幕页是阅读型页面**，背景动效必须退到「看得见、但不碍读」的程度 ——
 * 有氛围这件事 12 颗就够，48 颗在手机上就成了「满屏乱飞的东西」。
 */
const BG_MOTE_COUNT = 12

/**
 * 生成漂浮元素的**确定性**布局参数（内联 style 串）。
 *
 * <p>为什么必须确定性（同种子、每次一样）而不是 `Math.random()`：
 * 现场反复进出页面时若每次重新随机，列表上方的背景会「整体重排」闪一下；
 * 而且同一次会话里下拉刷新也会抖动。换成固定序列后，视觉锚点始终在同一处。
 *
 * <p>**透明度写在 style 里而不交给 keyframes**：keyframes 里出现 `opacity` 会覆盖内联值，
 * 那样要拿到「每颗各自的静态透明度」就得在 keyframes 里用 `var()`——小程序低版本基础库
 * 对「关键帧内 CSS 变量」支持不稳。于是这里让 keyframes 只管位移，透明度由 style 静态给定。
 */
function buildBgMotes(): string[] {
    // mulberry32：与 web 端 BackgroundFx 同一支朴素 PRNG，同种子恒定输出
    let seed = 0x5f3a7d >>> 0
    const rnd = () => {
        seed = (seed + 0x6d2b79f5) >>> 0
        let t = seed
        t = Math.imul(t ^ (t >>> 15), t | 1)
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const out: string[] = []
    for (let i = 0; i < BG_MOTE_COUNT; i += 1) {
        const left = Math.round(rnd() * 100)
        // 8~26rpx：手机上比大屏最小的粒子还小一档，避免遮字
        const size = Math.round((8 + rnd() * 18) * 10) / 10
        // 14~30s：慢到几乎察觉不出在动，只提供「这一屏是活的」的细微感知
        const dur = Math.round((14 + rnd() * 16) * 10) / 10
        // 负延迟铺满整个周期：12 颗不同相位出场，不会一眼看出「同一批复制出来的」
        const delay = Math.round(rnd() * dur * -10) / 10
        const op = Math.round((0.16 + rnd() * 0.2) * 100) / 100
        // 静态水平微调（**不是**漂移动画）：左右 ±14rpx，给随机出来的位置多一层参差。
        // 之所以不用 transform 做左右摇曳：那要把变量写进 keyframes，而关键帧内的 CSS 变量
        // 在低版本基础库上支持不稳。动效让一步，稳定性优先。
        const shift = Math.round((-14 + rnd() * 28) * 10) / 10
        out.push(
            `left:${left}%;` +
                `margin-left:${shift}rpx;` +
                `width:${size}rpx;height:${size}rpx;` +
                `opacity:${op};` +
                `animation-duration:${dur}s;` +
                `animation-delay:${delay}s;`
        )
    }
    return out
}

/** 模块加载期摇一次即可：页面来回进出不必重复生成同一份序列 */
const BG_MOTES: string[] = buildBgMotes()

/**
 * 该背景要不要在漂浮元素里渲染字形。
 *
 * 只有「爱心」用 `❤` 字符 —— 它是唯一「本身就是符号、缩小后仍认得出」的那一个
 * （樱花瓣改成字符会被渲染成近灰白的 emoji 贴图，这条坑 web 端 `BackgroundFx` 已经踩过：
 * 体检时彩色像素占比只有 0.6%）。其余 8 种一律用圆点 / CSS 形变，见 `bullet.wxss`。
 */
const BG_GLYPH: Record<string, string> = { hearts: '❤' }

/**
 * 背景种类 → **完整类名**（在 TS 里算好，而不是在 wxml 拼 `wb-bg--{{bgKind}}`）。
 *
 * <p>为什么非要这样写：`tools/verify-ui.js` [5] 提取类名时会把 `class` 里的插值抹成空格，
 * 于是 `wb-bg--{{bgKind}}` 被识别成一个**名叫 `wb-bg--` 的类**，而 wxss 里从来没有这个
 * 名字（真实存在的是 `wb-bg--stars` 那 9 个）⇒ 每跑一次校验都报一次「类未定义」。
 * 挪到 TS 里算整名字后，wxml 侧只剩静态的 `wb-bg`，检查器读得到，运行时的类名一模一样。
 *
 * <p>副作用是好的：类名与 {@link BG_KINDS} 白名单同处一处，将来加一种背景不会漏写 wxss ——
 * 真漏了也只是拿到空串、退化成「无氛围」，而不是整页样式崩掉。
 */
function bgClassOf(kind: BgKind): string {
    return kind === 'none' ? '' : 'wb-bg--' + kind
}

let stateTimer: any = null

Page({
    /**
     * 页面的初始数据
     */
    data: {
        /** 站点总开关（features.sendBullet）是否允许发送 */
        featureOn: true,
        /** 现场运行态开关（大屏控制台随时可切），由 /config/screen-state 拉取 */
        liveOn: true,
        /** 两者都开才亮输入框 */
        inputEnabled: true,
        /** 关闭时展示的横幅文案（留空表示不展示） */
        offText: "",

        cfg: miniBullet(),
        /**
         * 大屏背景种类（归一化后；`none` 表示不铺氛围层）。
         *
         * 与大屏同源于 `/config/public` 的 `screen.background` —— 司仪在控制台换了背景，
         * 宾客这边的弹幕页跟着换，两边是同一场婚礼的两块屏。
         */
        bgKind: screenBgKind() as BgKind,
        /** 背景层的完整类名（`wb-bg--stars` 这种），由 {@link bgClassOf} 算出 */
        bgClass: bgClassOf(screenBgKind()),
        /** 氛围背景的漂浮元素（确定性布局，见 {@link buildBgMotes}） */
        bgMotes: BG_MOTES,
        /** 漂浮元素里要渲染的字形（仅爱心背景用；其余为空串） */
        bgGlyph: BG_GLYPH[screenBgKind()] || '',
        text: "",
        pageSize: 20,
        pageNum: 1,
        list: [] as any[],
        /** 是否还有下一页：到底后就别再请求了 */
        hasMore: true,
        loadingMore: false,
        swiperList: [] as string[],
        /** 轮询发现的新弹幕条数（>0 时显示「N 条新弹幕」气泡） */
        newCount: 0,
    },

    /**
     * 生命周期函数--监听页面加载
     */
    onLoad() {
        this.applyConfig()
        loadSiteConfig().then(() => this.applyConfig())
        this.apiSwiper()
    },

    onShow() {
        // 背景可能在别处已经被换了（司仪在大屏控制台点「应用背景」），
        // 走 loadSiteConfig 的 60s 缓存：命中缓存时零请求，冷了才真拉一次
        loadSiteConfig().then(() => this.applyConfig())

        // 从别的页面切回来，先关掉旧定时器再起新的（避免页面上叠两个轮询）
        this.stopStateWatch()
        this.refreshLiveState()
        stateTimer = setInterval(() => {
            this.refreshLiveState()
            this.pollNew()
        }, STATE_POLL_MS)

        // 首屏，或「切走太久才回来」——后者只靠轮询补不齐（可能已经攒了几页之外的新弹幕）
        if (this.data.list.length === 0 || Date.now() - lastLoadAt > STALE_RELOAD_MS) {
            this.getPage(1, this.data.pageSize, true)
        }
    },

    onHide() {
        this.stopStateWatch()
    },

    onUnload() {
        this.stopStateWatch()
    },

    stopStateWatch() {
        if (stateTimer) {
            clearInterval(stateTimer)
            stateTimer = null
        }
    },

    /**
     * 增量补新弹幕（挂在开关轮询上，15 秒一次）。
     *
     * <p>为什么必须有：早先列表只在进页时拉一次，宾客举着手机看祝福，
     * 别人新发的一条都看不到，页面看起来像「死掉的」。而现场没有 WebSocket 可用，
     * 只能轮询 —— 只拉第一页（20 条）足够覆盖 15 秒内的新增量。
     *
     * <p>为什么是「合并到顶部 + 气泡」而不是直接无脑覆盖：
     * 宾客可能正往下翻历史，直接 replace 会把人拽回顶部。
     * 所以新弹幕插到最前面，再给一个「N 条新弹幕」气泡让他自己决定什么时候回去看。
     */
    pollNew() {
        // 首页还没内容时不拉：onShow 里的整页加载会覆盖，白费一次请求
        if (!this.data.list.length) return
        api.getBulletList({ pageSize: this.data.pageSize, pageNum: 1, flag: 1 })
            .then((res) => {
                if (res.code != 200) return
                const rows = (Array.isArray(res.data) ? res.data : []).map((it: any) => normalizeBullet(it))
                if (!rows.length) return
                const known: Record<string, boolean> = {}
                this.data.list.forEach((it: any) => {
                    if (it && it.id != null) known[String(it.id)] = true
                })
                const fresh = rows.filter((it: any) => !(it && it.id != null && known[String(it.id)]))
                if (!fresh.length) return
                this.setData({
                    list: fresh.concat(this.data.list),
                    newCount: this.data.newCount + fresh.length,
                })
            })
            .catch(() => {
                // 增量失败完全无声：主列表还在，没必要打扰正在打字的人
            })
    },

    /** 点气泡回到顶部看新弹幕 */
    tapNew() {
        this.setData({ newCount: 0 })
        wx.pageScrollTo({ scrollTop: 0, duration: 200 })
    },

    /** 把远端配置落到本页面 data 上 */
    applyConfig() {
        const cfg = miniBullet()
        const bgKind = screenBgKind()
        this.setData({
            cfg,
            bgKind,
            bgClass: bgClassOf(bgKind),
            bgGlyph: BG_GLYPH[bgKind] || '',
            // 漂浮元素序列是固定的，不必每次重 setData —— 但首次挂载时 data 里已有，
            // 这里刻意不写 bgMotes，省掉 12 条长字符串在每次配置刷新时的重复 diff
        })
        wx.setNavigationBarTitle({ title: navBarTitle() })
        this.syncInputGate()
    },

    /**
     * 拉一次现场运行态（弹幕总开关）。
     *
     * 为什么不能只在 onShow 拉一次：司仪在大屏控制台里随时可能「静音」弹幕，
     * 而宾客页面常常一直开着 —— 不轮询的话客人会一直以为能发，点了才知道发不出去。
     */
    refreshLiveState() {
        configApi.getScreenState()
            .then((res) => {
                if (res.code == 200 && res.data) {
                    this.setData({ liveOn: res.data.bulletEnabled !== false })
                }
                this.syncInputGate()
            })
            .catch(() => {
                // 拿不到就维持现状：网络抖动不该把正在打字的输入框藏掉
            })
    },

    /**
     * 输入框的可用性 = 站点总开关 && 现场开关。
     *
     * 两个开关是**两个东西**（前者在 yaml/管理台，后者是现场临时静音），
     * 任一关闭都不能发，但**文案也要跟着变** —— 现场静音是临时的，得告诉客人稍后再来。
     */
    syncInputGate() {
        const featureOn = bulletFeatureOn()
        const liveOn = this.data.liveOn
        const inputEnabled = featureOn && liveOn
        const cfg = this.data.cfg || miniBullet()
        this.setData({
            featureOn,
            inputEnabled,
            // 关了才给横幅；开着时不占版面
            offText: inputEnabled ? "" : (cfg.offText || "弹幕已关闭，请稍后再来~"),
        })
    },

    onChange(val: any) {
        this.setData({ text: val.detail.value })
    },

    send() {
        if (!this.data.inputEnabled) {
            wx.showToast({ title: this.data.offText || "弹幕已关闭", icon: "none" })
            return
        }
        // 频率预校验：两连点间隔 < 2 秒不发（对齐参考实现与服务端限流）
        const now = Date.now()
        if (now - lastSendAt < 2000) {
            wx.showToast({ title: "发得太快啦，歇一下~", icon: "none" })
            return
        }
        // 内容预校验：空内容不发
        const text = (this.data.text || "").trim()
        if (!text) {
            wx.showToast({ title: "内容不能为空", icon: "none" })
            return
        }
        // 长度预校验：超限给明确提示，不静默截断（输入框另有 maxlength 兜底）
        if (text.length > MAX_BULLET_LENGTH) {
            wx.showToast({ title: `最多 ${MAX_BULLET_LENGTH} 字`, icon: "none" })
            return
        }
        if (!hasProfile()) {
            // 没昵称也能发（后端只认 JWT），但大屏上会缺名字 —— 给一句提示，让人自己决定
            wx.showModal({
                title: "留个名字吧",
                content: "你的祝福会显示在大屏上，填个昵称更容易被认出来～",
                confirmText: "去填写",
                cancelText: "直接发送",
                success: (r) => {
                    if (r.confirm) {
                        wx.switchTab({ url: "/pages/mine/mine" })
                        return
                    }
                    this.apiSend()
                },
            })
            return
        }
        this.apiSend()
    },

    apiSend() {
        // 记节流时刻：只在真正发起发送时记（预校验失败不占用额度）
        lastSendAt = Date.now()
        wx.showLoading({ title: "发送中…", mask: true })
        api.sendBullet({ text: (this.data.text || "").trim() })
            .then((res) => {
                if (res.code == 200) {
                    wx.showToast({ title: "发送成功" })
                    this.setData({ text: "" })
                    this.getPage(1, this.data.pageSize, true)
                } else {
                    wx.showToast({ title: res.msg || "发送失败", icon: "none" })
                }
            })
            .catch(() => {
                wx.showToast({ title: "网络异常，发送失败", icon: "none" })
            })
            .finally(() => {
                wx.hideLoading()
            })
    },

    /**
     * 轮播图：取服务端给的元信息（含可缓存直链），不再把整张图的 Base64 拉回来。
     */
    apiSwiper() {
        api.getSwiper().then((res) => {
            const rows = Array.isArray(res.data) ? res.data : []
            // 与大屏同一套取图规则（服务端 ImageService#screenWallMeta）：
            // 有勾选的就只显示勾选的那批，一张都没勾选则退回全部。
            let shown = rows.filter((it: any) => it && it.screenEnabled)
            if (!shown.length) shown = rows
            const arr: string[] = []
            shown.forEach((it: any) => {
                // 元信息里已带 /image/raw/{id}；resolveUrl 负责补域名，也容忍纯 id 的旧数据
                const u = resolveUrl(it.url || (it.id != null ? '/image/raw/' + it.id : ''))
                if (u) arr.push(u)
            })
            this.setData({ swiperList: arr })
        }).catch(() => {
            // 轮播失败不影响发弹幕：留空即可
        })
    },

    /**
     * 取一页弹幕。
     *
     * @param replace true = 覆盖（首屏 / 下拉刷新 / 发送后刷新）；false = 追加
     */
    getPage(pageNum: number, pageSize: number, replace: boolean) {
        if (!replace && this.data.loadingMore) return
        if (!replace && !this.data.hasMore) return
        if (!replace) this.setData({ loadingMore: true })

        api.getBulletList({ pageSize, pageNum, flag: 1 })
            .then((res) => {
                if (res.code == 200) {
                    const rows = Array.isArray(res.data) ? res.data : []
                    const list = rows.map((it: any) => normalizeBullet(it))
                    lastLoadAt = Date.now()
                    this.setData({
                        list: replace ? list : this.data.list.concat(list),
                        // 整页覆盖时旧气泡就没意义了（内容已经在顶部）
                        newCount: replace ? 0 : this.data.newCount,
                        pageNum,
                        pageSize,
                        // 不足一页 = 到底了；服务端是先分页再过滤被禁言用户，
                        // 所以这里只是保守估计（宁可多请求一次，也不要画不出后续内容）
                        hasMore: rows.length >= pageSize,
                    })
                }
            })
            .catch(() => {
                wx.showToast({ title: "网络异常，请稍后再试", icon: "none" })
            })
            .finally(() => {
                this.setData({ loadingMore: false })
                wx.stopPullDownRefresh()
            })
    },

    /**
     * 页面相关事件处理函数--监听用户下拉动作
     */
    onPullDownRefresh() {
        this.apiSwiper()
        this.getPage(1, this.data.pageSize, true)
    },

    /**
     * 页面上拉触底事件的处理函数
     */
    onReachBottom() {
        if (!this.data.hasMore || this.data.loadingMore) return
        this.getPage(this.data.pageNum + 1, this.data.pageSize, false)
    }
})
