import {
    brandHeadline,
    catchFeatureOn,
    loadSiteConfig,
    navBarTitle,
    quizFeatureOn,
    shakeFeatureOn,
    voteFeatureOn,
} from '../../utils/siteConfig'
import shakeApi from '../../utils/shakeApi'

/** 一张入口卡 */
interface Entry {
    /** 稳定标识，给 wx:key 用（别用下标：入口会随开关增减） */
    key: string
    title: string
    desc: string
    /** TDesign 图标名 */
    icon: string
    /** 目标页面 */
    url: string
    /**
     * 右上角状态角标（如「暂停中」）；空 = 不显示。
     *
     * <p>它不是静态文案：摇一摇的现场开关是**运行态**，卡片显隐却只看站点开关，
     * 所以要在这一页 show 的时候拉一次状态把它标出来（见 {@link syncShakeBadge}）。
     */
    badge?: string
}

/**
 * 互动中心 —— 小程序里唯一的「玩」的入口页。
 *
 * <h3>为什么要有这一页，而不是把四个入口平铺到 tabBar</h3>
 * tabBar 只放得下 4~5 项，而互动玩法会随婚礼进程增删（今天想放摇一摇，明天不想）。
 * 收进一个中心页之后，增减玩法只是这一页里加减一张卡，tabBar 永远稳定；
 * 而且这一页天然适合写「和大屏一起玩」这类全局说明。
 *
 * <h3>入口的显隐原则</h3>
 * 站点开关关掉的功能**直接不显示**（不是置灰）：关掉的含义是「这场婚礼不做这件事」，
 * 让宾客看见一个灰按钮只会引起「为什么点不了」的追问。
 */
Page({
    data: {
        /** 一句话婚礼抬头（新人名 + 短日期） */
        headline: '',
        /** 可见的入口卡 */
        entries: [] as Entry[],
        /** 一个入口都没有时的兜底提示 */
        empty: false,
        /**
         * 入口图标色 —— 取活动页那套强调色（服务端下发），
         * 不再写死 #C9A063：同一场婚礼里图标与按钮必须是一个色系，
         * 否则「按钮是珊瑚色、入口图标是金色」会像两套设计。
         */
        accent: '#C9A063',
    },

    onLoad() {
        // 先用缓存 / 内置兜底把页面画出来（慢网络下不白屏），配置到位后再刷一遍
        this.applyConfig()
    },

    onShow() {
        // 强制刷新：这一页的显隐完全由站点开关决定，
        // 司仪在管理台一改，宾客切回本页就该立刻看到（配置缓存只有 60s，代价很小）
        loadSiteConfig(true).then(() => this.applyConfig())
    },

    applyConfig() {
        // 每张卡自己声明「用哪个开关」，避免下面写一堆 if
        const all: Array<Entry & { on: boolean }> = [
            {
                key: 'shake',
                title: '摇一摇',
                desc: '全场比手速，冲榜单',
                icon: 'mobile',
                url: '/pages/shake/shake',
                on: shakeFeatureOn(),
            },
            {
                key: 'quiz',
                title: '默契问答',
                desc: '抢答新人的小问题',
                icon: 'help-circle',
                url: '/pages/quiz/quiz',
                on: quizFeatureOn(),
            },
            {
                key: 'catch',
                title: '接福气',
                desc: '点福袋，攒福气值',
                icon: 'gift',
                url: '/pages/catch/catch',
                on: catchFeatureOn(),
            },
            {
                key: 'vote',
                title: '心动投票',
                desc: '二选一，你站哪边',
                icon: 'chart-bubble',
                url: '/pages/vote/vote',
                on: voteFeatureOn(),
            },
        ]
        const entries: Entry[] = all.filter((it) => it.on)
            // badge 先留空：它是运行态，由 syncShakeBadge() 异步补上
            .map((it) => ({ key: it.key, title: it.title, desc: it.desc, icon: it.icon, url: it.url, badge: '' }))

        this.setData({
            headline: brandHeadline(),
            entries,
            // 理论上进不来（幸运签恒开），但入口被全部关掉时不该给一片空白
            empty: entries.length === 0,
        })
        wx.setNavigationBarTitle({ title: navBarTitle() })
        this.syncShakeBadge()
    },

    /**
     * 拉一次摇一摇状态，把「主持人已暂停」标在卡片上。
     *
     * <p>为什么值得多这一次请求：本页的显隐只看**站点开关**，而现场暂停是运行态 ——
     * 入口还亮着，点进去才发现摇不出成绩，是典型的「白跑一趟」。
     * 一次轻量 GET 就能提前说清楚；而且只在页面 show 时拉一次，不进任何轮询。
     *
     * <p>拉不到时**什么都不标**：宁可少一个角标，也不要给一个可能是错的提示
     * （网络抖动时把正常开放的玩法标成「暂停中」，宾客干脆就不会去点了）。
     */
    syncShakeBadge() {
        if (!shakeFeatureOn()) return
        shakeApi.state()
            .then((res) => {
                const paused = !!(res && res.code === 200 && res.data && res.data.enabled === false)
                this.applyBadge(paused ? '暂停中' : '')
            })
            .catch(() => {
                // 拉不到就不标，理由见上
            })
    },

    /** 把角标写到「摇一摇」那张卡上（值没变就不 setData：切页回来重复拉到同一个值时不白渲染） */
    applyBadge(badge: string) {
        let changed = false
        const entries = this.data.entries.map((it) => {
            if (it.key !== 'shake') return it
            if ((it.badge || '') === badge) return it
            changed = true
            return { ...it, badge }
        })
        if (changed) this.setData({ entries })
    },

    onTapCard(e: any) {
        const url = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.url) || ''
        if (!url) return
        wx.vibrateShort({ type: 'light', fail: () => { } } as any)
        // 用 navigateTo + switchTab 兜底：将来若把某个入口挪进 tabBar，这里不用改
        wx.navigateTo({ url, fail: () => wx.switchTab({ url }) })
    },
})
