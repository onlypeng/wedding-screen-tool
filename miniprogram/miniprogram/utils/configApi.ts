import { httpRequest } from './request'
import baseUrl from './baseUrl'

/**
 * 站点公开配置（GET /config/public）里小程序真正消费的那部分。
 *
 * 字段与后端 `PublicConfigDto` 的子集一一对应；**默认值必须与
 * `PublicConfigDto.Mini` / `SiteConfigProp.Mini` 逐字段一致** ——
 * 三处一旦漂移，就会出现「管理台改了文案但小程序还是旧的」这种最难查的问题。
 */
export interface MiniActConfig {
    /** 倒计时上方的大标题 */
    title: string
    /** 参与按钮文案 */
    joinText: string
    /** 已参与未开奖的文案 */
    joinedText: string
    /** 中奖文案 */
    winText: string
    /** 未中奖文案 */
    loseText: string
    /** 弹窗里「好的」按钮文案 */
    okText: string
    /** 未参与时的兜底文案 */
    missedText: string
    /** 主题色（标题 / 倒计时 / 爱心 / 按钮） */
    accent: string
    /** 背景图；空串表示用小程序内置背景 */
    bgImage: string
    /** 是否显示奖品列表 */
    showPrizeList: boolean
}

export interface MiniBulConfig {
    /** 输入框占位文案 */
    placeholder: string
    /** 发送按钮文案 */
    sendText: string
    /** 没有弹幕时的空态文案 */
    emptyText: string
    /** 弹幕开关关闭时的横幅文案 */
    offText: string
    /** 主题色 */
    accent: string
    /** 是否显示顶部照片轮播 */
    showSwiper: boolean
}

/** 摇一摇页的设计（文案 + 轮次时长） */
export interface MiniShakeConfig {
    /** 页面标题 */
    title: string
    /** 玩法说明 */
    tipText: string
    /** 主题色 */
    accent: string
    /** 单轮时长（秒） */
    durationSec: number
}

export interface BrandConfig {
    groom: string
    bride: string
    /** 阳历婚期 YYYY-MM-DD */
    weddingDate: string
    /** 短日期，如「10月3日」 */
    dateShort: string
    place: string
    address: string
    contact: string
    title: string
}

/** 婚礼地点（小程序只用它做一键导航，不需要地图 key） */
export interface SiteMapConfig {
    /**
     * 服务商 `baidu` / `amap` —— **它同时声明了下面经纬度是哪套坐标**：
     * 百度 = BD-09，高德 = GCJ-02。喂给 `wx.openLocation` 前必须换算成 GCJ-02，
     * 否则会偏出几百米（换算见 utils/geo.ts）。
     */
    provider: string
    longitude: number
    latitude: number
    /** 地点名（导航终点名） */
    placeName: string
}

export interface SiteFeatures {
    /** 是否允许发送弹幕（站点级） */
    sendBullet: boolean
    /** 是否开放「默契问答」（站点级；关掉则入口消失） */
    quizGame: boolean
    /** 是否开放「接福气」（站点级；关掉则入口消失） */
    catchGame: boolean
    /** 是否开放「心动投票」（站点级；关掉则入口消失） */
    voteGame: boolean
    /**
     * 是否开放「全场摇一摇」。
     *
     * 摇一摇是唯一「宾客一动就占大屏中央」的玩法，致辞等环节会被单独关掉，
     * 所以它的服务端权威状态在 `/shake/state` 的 `enabled` 上（那份是实时的），
     * 这里的 `features.shakeGame` 只是进页面时的初值。
     */
    shakeGame: boolean
}

/**
 * 大屏背景（`/config/public` 的 `screen` 段，小程序只用这两个字段）。
 *
 * <p>小程序侧是它的**浅色转译版**：`background` 决定用 `styles/tokens.wxss` §16 里的
 * 哪一套 `wash / glow / mote`（10 种与大屏 `BackgroundFx` 同名），`backgroundColor` 只在
 * `background === 'none'` 时才有意义（大屏那时的纯色底）。默认值必须与后端
 * `PublicConfigDto.Screen`、`SiteConfigProp.Screen`、`application.yaml` 三处一致。
 */
export interface ScreenBgConfig {
    /**
     * 背景样式：`none / stars / hearts / petals / bokeh / snow / aurora /
     * fireflies / confetti / bubbles`。**服务端保证落在这些值里**，未知值由
     * {@link normalizeBgKind} 回落到 `stars`（与大屏 `normalizeBackground` 同策略）。
     */
    background: string
    /** `background = none` 时的纯色底，如 `#000000` */
    backgroundColor: string
}

export interface SiteConfig {
    /** 默认活动 code（小程序抽奖页与大屏共用） */
    activityCode: string
    brand: BrandConfig
    features: SiteFeatures
    /** 大屏背景（宾客侧据此铺同款氛围，详见 {@link ScreenBgConfig}） */
    screen: ScreenBgConfig
    /** 婚礼地点（一键导航用） */
    map: SiteMapConfig
    mini: {
        activity: MiniActConfig
        bullet: MiniBulConfig
        shake: MiniShakeConfig
    }
}

/**
 * 大屏 / 现场的运行态（GET /config/screen-state）。
 *
 * 这里只声明小程序用得到的字段（该接口还下发大屏的一堆展示配置，与本端无关）。
 */
export interface ScreenState {
    /** 现场弹幕总开关：大屏控制台随时可能切换，小程序靠它实时感知 */
    bulletEnabled: boolean
    /** 主持人公告文本（空串 = 当前没有公告） */
    announce: string
    announcePosition: string
    /** 中奖名单是否正在展示 */
    winnersShowing: boolean
    activityCode: string
}

export default class configApi {
    /**
     * 站点公开配置。
     *
     * `noShowMsg` 的原因：这是每个页面进页面都要拉一次的兜底请求，
     * 网络不好时不该每个页面都弹一个 Toast 刷屏（失败会静默回落到内置默认值）。
     */
    static getPublicConfig = () =>
        httpRequest.get<SiteConfig>(
            baseUrl + '/config/public',
            undefined,
            { auth: false, noShowMsg: true, timeout: 8000 }
        )

    /** 现场运行态：弹幕开关 / 公告 */
    static getScreenState = () =>
        httpRequest.get<ScreenState>(
            baseUrl + '/config/screen-state',
            undefined,
            { auth: false, noShowMsg: true, timeout: 8000 }
        )
}
