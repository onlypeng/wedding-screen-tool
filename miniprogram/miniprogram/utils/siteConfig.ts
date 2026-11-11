import configApi from './configApi'
import baseUrl from './baseUrl'
import { hasPoint } from './geo'
import type {
    BrandConfig,
    MiniActConfig,
    MiniBulConfig,
    MiniShakeConfig,
    ScreenBgConfig,
    SiteConfig,
    SiteMapConfig,
} from './configApi'

/**
 * 站点配置中心 —— 小程序与后端之间唯一的配置入口。
 *
 * 为什么要有这一层（而不是每个页面各自 GET /config/public）：
 *
 * 1. **去重**：抽奖页与弹幕页几乎同时进 plugins，两个页面各拉一次就是两条一样的请求；
 *    这里用「单飞 promise」合并，同一次冷启动只有一条。
 * 2. **永不失败**：配置拿不到时（后端没起 / 网络抖动 / 正式域名还没配）页面必须照常能玩，
 *    所以失败一律静默回落到 {@link FALLBACK}，而不是把错误抛到页面上。
 * 3. **默认值要「六处一致」**：{@link FALLBACK} 必须与后端
 *    `PublicConfigDto.Mini` / `SiteConfigProp.Mini` / `application.yaml`
 *    以及管理台的 `web/src/lib/publicConfig.ts` 逐字段对齐，否则会出现
 *    「配置中心显示一个色、活动页渲染另一个色」这种最难查的不一致。
 */

/**
 * 与后端等多处保持一致的内置兜底。
 *
 * `accent` 用低饱和珊瑚 #E08A76（设计体系的主强调色），
 * 必须与 `styles/tokens.wxss` 的 `--wb-accent`、后端三处默认值、管理台默认值全部相同。
 */
const FALLBACK: SiteConfig = {
    activityCode: 'timePrize',
    brand: {
        groom: '',
        bride: '',
        weddingDate: '',
        dateShort: '',
        place: '',
        address: '',
        contact: '',
        title: '',
    },
    features: {
        sendBullet: true,
        shakeGame: true,
        quizGame: true,
        catchGame: true,
        voteGame: true,
    },
    // 与大屏 PublicConfigDto.Screen / SiteConfigProp.Screen / application.yaml /
    // 管理台 publicConfig.ts 逐字段一致（色值款式在 styles/tokens.wxss §16）
    screen: {
        background: 'stars',
        backgroundColor: '#000000',
    },
    // 坐标 0 = 还没配，导航入口据此隐藏（与后端 application.yaml 的 map.* 一致）
    map: {
        provider: 'baidu',
        longitude: 0,
        latitude: 0,
        placeName: '',
    },
    mini: {
        activity: {
            title: '开奖倒计时',
            joinText: '点击送祝福 参与抽奖',
            joinedText: '已参与，等待开奖',
            winText: '恭喜你，已中奖！',
            loseText: '未中奖，谢谢参与~',
            okText: '好的',
            missedText: '哎呀，手速慢了~',
            accent: '#E08A76',
            bgImage: '',
            showPrizeList: true,
        },
        bullet: {
            placeholder: '新婚快乐~',
            sendText: '立即发送',
            emptyText: '赶快发送祝福吧~',
            offText: '弹幕已关闭，请稍后再来~',
            accent: '#E08A76',
            showSwiper: true,
        },
        shake: {
            title: '摇一摇',
            tipText: '用力摇动手机，冲上大屏榜单！',
            accent: '#E08A76',
            durationSec: 30,
        },
    },
}

/** 缓存有效期：配置不会秒级变化，但现场改了文案希望能在一两分钟内看到 */
const CACHE_TTL_MS = 60 * 1000

let cache: SiteConfig | null = null
let cacheAt = 0
/** 单飞：并发调用共享同一个 promise，避免同一时刻发出多条相同请求 */
let inflight: Promise<SiteConfig> | null = null

/** 当前可用的配置（没拉到过就给内置默认值）。**同步、永远不会抛错** */
export function currentConfig(): SiteConfig {
    return cache || FALLBACK
}

/**
 * 拉取配置。
 *
 * @param force true = 忽略缓存强制刷新（下拉刷新时用）
 */
export function loadSiteConfig(force = false): Promise<SiteConfig> {
    const fresh = cache && Date.now() - cacheAt < CACHE_TTL_MS
    if (!force && fresh && cache) return Promise.resolve(cache)
    if (inflight) return inflight

    inflight = configApi.getPublicConfig()
        .then((res) => {
            const next = normalize(res && res.code === 200 && res.data ? res.data : null)
            cache = next
            cacheAt = Date.now()
            return next
        })
        .catch(() => {
            // 拿不到就用兜底：现场网络抖动不该让宾客打不开页面
            return currentConfig()
        })
        .finally(() => {
            inflight = null
        }) as Promise<SiteConfig>
    return inflight
}

/**
 * 把后端返回的（可能缺字段的）配置收敛成完整形状。
 *
 * 后端字段是有默认值的，但万一网关/老版本返回缺斤少两，缺一个 `accent`
 * 就会让整页文字变透明 —— 这里逐列补默认，保证下游拿到的永远是完整对象。
 */
function normalize(raw: any): SiteConfig {
    if (!raw || typeof raw !== 'object') return clone(FALLBACK)
    const act = (raw.mini && raw.mini.activity) || {}
    const bul = (raw.mini && raw.mini.bullet) || {}
    const shake = (raw.mini && raw.mini.shake) || {}
    const brand = raw.brand || {}
    const feat = raw.features || {}
    const scr = raw.screen || {}
    const mp = raw.map || {}
    return {
        activityCode: str(raw.activityCode, FALLBACK.activityCode),
        brand: {
            groom: str(brand.groom),
            bride: str(brand.bride),
            weddingDate: str(brand.weddingDate),
            dateShort: str(brand.dateShort),
            place: str(brand.place),
            address: str(brand.address),
            contact: str(brand.contact),
            title: str(brand.title),
        },
        features: {
            // 缺省必须是 true：这几个功能都是「默认开着」的，
            // 不能因为字段缺失或老版本网关不返回就把入口关掉
            sendBullet: bool(feat.sendBullet, true),
            shakeGame: bool(feat.shakeGame, true),
            quizGame: bool(feat.quizGame, true),
            catchGame: bool(feat.catchGame, true),
            voteGame: bool(feat.voteGame, true),
        },
        /** 缺字段时回落 stars（同一个 {@link normalizeBgKind}，保证渲染层拿到的永远是合法种类） */
        screen: {
            background: normalizeBgKind(scr.background),
            backgroundColor: str(scr.backgroundColor, FALLBACK.screen.backgroundColor),
        },
        map: {
            provider: str(mp.provider, FALLBACK.map.provider),
            longitude: num(mp.longitude, 0, -180, 180),
            latitude: num(mp.latitude, 0, -90, 90),
            placeName: str(mp.placeName),
        },
        mini: {
            activity: {
                title: str(act.title, FALLBACK.mini.activity.title),
                joinText: str(act.joinText, FALLBACK.mini.activity.joinText),
                joinedText: str(act.joinedText, FALLBACK.mini.activity.joinedText),
                winText: str(act.winText, FALLBACK.mini.activity.winText),
                loseText: str(act.loseText, FALLBACK.mini.activity.loseText),
                okText: str(act.okText, FALLBACK.mini.activity.okText),
                missedText: str(act.missedText, FALLBACK.mini.activity.missedText),
                accent: color(act.accent, FALLBACK.mini.activity.accent),
                bgImage: str(act.bgImage),
                showPrizeList: bool(act.showPrizeList, true),
            },
            bullet: {
                placeholder: str(bul.placeholder, FALLBACK.mini.bullet.placeholder),
                sendText: str(bul.sendText, FALLBACK.mini.bullet.sendText),
                emptyText: str(bul.emptyText, FALLBACK.mini.bullet.emptyText),
                offText: str(bul.offText, FALLBACK.mini.bullet.offText),
                accent: color(bul.accent, FALLBACK.mini.bullet.accent),
                showSwiper: bool(bul.showSwiper, true),
            },
            shake: {
                title: str(shake.title, FALLBACK.mini.shake.title),
                tipText: str(shake.tipText, FALLBACK.mini.shake.tipText),
                accent: color(shake.accent, FALLBACK.mini.shake.accent),
                durationSec: num(shake.durationSec, FALLBACK.mini.shake.durationSec, 10, 300),
            },
        },
    }
}

// ------------------------------------------------------------------
//  取值辅助：把「undefined / null / 空串」统一折算成一个确定的值
// ------------------------------------------------------------------

function clone<T>(v: T): T {
    return JSON.parse(JSON.stringify(v)) as T
}

/** 字符串：undefined/null 回落 */
function str(v: any, fallback = ''): string {
    return typeof v === 'string' && v.length > 0 ? v : fallback
}

function bool(v: any, fallback: boolean): boolean {
    return typeof v === 'boolean' ? v : fallback
}

/** 数字：非法值回落，并夹到给定区间（摇一摇轮次时长等） */
function num(v: any, fallback: number, min: number, max: number): number {
    const n = Number(v)
    if (!Number.isFinite(n)) return fallback
    return Math.min(Math.max(n, min), max)
}

/**
 * 只放行 CSS 能解析的颜色写法：3/6/8 位 hex、rgb()/rgba()、hsl()/hsla()。
 *
 * **为什么不能只判断空串**：accent 是直接写进根节点 style 的自定义属性
 * （`style="--wb-accent: {{accent}}"`）。若存进一个非法值（比如「红色」、`#GGG`），
 * 所有 `var(--wb-accent)` 的声明都会在 computed-value 阶段整条失效 ——
 * 表现为**爱心、按钮、标题全部透明/无背景**这种致命退化，而且页面不报任何错。
 * 所以这里做白名单，非法值一律回落内置主题色。
 */
const COLOR_RE = /^(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|rgba?\([\d\s.,%/]+\)|hsla?\([\d\s.,%deg]+\))$/

function color(v: any, fallback: string): string {
    const s = str(v).trim()
    return COLOR_RE.test(s) ? s : fallback
}

// ------------------------------------------------------------------
//  页面侧常用取值
// ------------------------------------------------------------------

export function activityCode(): string {
    return currentConfig().activityCode || FALLBACK.activityCode
}

export function miniActivity(): MiniActConfig {
    return currentConfig().mini.activity
}

export function miniBullet(): MiniBulConfig {
    return currentConfig().mini.bullet
}

export function miniShake(): MiniShakeConfig {
    return currentConfig().mini.shake
}

export function brand(): BrandConfig {
    return currentConfig().brand
}

/**
 * 页头那一行抬头（新人名 + 短日期），例如 `张一 & 李二 · 10.18`。
 *
 * <p>为什么要收成函数而不是各页各拼一遍：拼法里有两个「差一点点就会不一致」的细节 ——
 * 缺任一新人名时回落到 `brand.title`（只有一方名字时写 `张一 & ` 很怪），
 * 以及日期为空时不能留一个悬空的 ` · `。六个页面各自实现一遍，必然出现
 * 「我的页有日期、摇一摇页没有」这种最难受的不一致。
 *
 * <p>配了什么都没有时返回空串 —— 调用方一律用 `wx:if` 判空，别渲染一个空抬头。
 */
export function brandHeadline(): string {
    const b = brand()
    const names = (b.groom && b.bride) ? `${b.groom} & ${b.bride}` : (b.title || '')
    return [names, b.dateShort].filter((s) => !!s).join(' · ')
}

/** 婚礼地点（一键导航用；坐标仍是配置里的原始坐标系，取用前要过 geo.toGcj02） */
export function siteMap(): SiteMapConfig {
    return currentConfig().map
}

/** 是否配了坐标（0,0 视为「还没配」，导航入口据此隐藏） */
export function hasVenue(): boolean {
    const m = currentConfig().map
    return hasPoint(m.longitude, m.latitude)
}

/**
 * 大屏背景样式白名单 —— **与大屏 `BackgroundFx.BACKGROUND_KINDS` 逐项同名**。
 *
 * 同名这件事不是巧合：`/config/public` 下发的值直接决定小程序用
 * `styles/tokens.wxss` §16 的哪一套 `--wb-bg-{kind}-*`，两边一旦漂移就会出现
 * 「大屏飘雪、弹幕页却是花瓣」这种跨端不一致。
 */
export const BG_KINDS = [
    'none',
    'stars',
    'hearts',
    'petals',
    'bokeh',
    'snow',
    'aurora',
    'fireflies',
    'confetti',
    'bubbles',
] as const

export type BgKind = (typeof BG_KINDS)[number]

/**
 * 归一化背景种类：未知 / 空值一律回落 `stars`。
 *
 * 与大屏 `normalizeBackground()` 同一策略 —— 背景是**每进页面就要用一次**的值，
 * 宁可回落到最常见的一幕，也不能让页面落到「没有对应样式」的空底。
 */
export function normalizeBgKind(value: string): BgKind {
    const v = str(value)
    return (BG_KINDS as readonly string[]).indexOf(v) >= 0 ? (v as BgKind) : 'stars'
}

/** 当前大屏背景（含 `none` 时的纯色底） */
export function screenBg(): ScreenBgConfig {
    return currentConfig().screen
}

/** 当前大屏背景种类（已归一化，可直接拼 class 或 CSS 变量名） */
export function screenBgKind(): BgKind {
    return normalizeBgKind(screenBg().background)
}

/** 是否允许发送弹幕（站点级总开关，与现场临时开关是两个东西） */
export function bulletFeatureOn(): boolean {
    return currentConfig().features.sendBullet
}

/** 是否开放「默契问答」（站点级；关掉则入口消失） */
export function quizFeatureOn(): boolean {
    return currentConfig().features.quizGame
}

/** 是否开放「接福气」（站点级；关掉则入口消失） */
export function catchFeatureOn(): boolean {
    return currentConfig().features.catchGame
}

/** 是否开放「心动投票」（站点级；关掉则入口消失） */
export function voteFeatureOn(): boolean {
    return currentConfig().features.voteGame
}

/**
 * 是否开放「全场摇一摇」（站点级）。
 *
 * <p>只是进页面时的初值 —— 摇一摇页每次刷新状态都读 `/shake/state` 的 `enabled`，
 * 那一份才是服务端实时权威值（关掉后服务端会直接拒绝计数）。
 */
export function shakeFeatureOn(): boolean {
    return currentConfig().features.shakeGame
}

/**
 * 把后端给的（可能相对）地址拼成可直接用的 URL。
 *
 * - `/image/raw/3` 这类本站路径 → 补上 baseUrl（部署域名一改，图片不会全部失效）；
 * - `http(s)://…` 外链 → 原样返回；
 * - 空串 → 返回空串，由调用方决定要不要用内置资源。
 */
export function resolveUrl(url: string): string {
    const u = str(url)
    if (!u) return ''
    if (/^https?:\/\//i.test(u)) return u
    if (u.charAt(0) === '/') return baseUrl + u
    return u
}

/** 抽奖页背景图：没配就用小程序内置那张 */
export function activityBg(): string {
    return resolveUrl(miniActivity().bgImage)
}

/**
 * 导航栏标题：优先用新人名字组合，其次 brand.title，都没有才退回通用文案。
 */
export function navBarTitle(): string {
    const b = brand()
    if (b.title) return b.title
    if (b.groom && b.bride) return `${b.groom} & ${b.bride}`
    return '婚礼活动'
}

export default loadSiteConfig
