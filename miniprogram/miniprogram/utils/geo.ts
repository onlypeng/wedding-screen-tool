/**
 * 坐标系换算（BD-09 ⇄ GCJ-02）。
 *
 * <p>小程序里只需要一件事：把配置里的坐标换算成 **GCJ-02**，交给
 * {@code wx.openLocation} —— 微信内置地图（以及它唤起的导航软件）认这套。
 * 配置里存的是哪一套，由 {@code map.provider} 声明（百度 = BD-09，高德 = GCJ-02）。
 *
 * <p>⚠️ <b>本文件与 web 侧 {@code web/src/lib/geo.ts} 是同一套算法的两份拷贝</b>
 * （小程序不能 import web 代码）。常量与公式改一边必须改另一边 ——
 * {@code web/scripts/verify-map-geo.mjs} 会逐个比对两处常量，防止悄悄走偏。
 */

/** 克拉索夫斯基椭球长半轴（GCJ-02 偏移算法用） */
const A = 6378245.0
/** 偏心率平方 */
const EE = 0.00669342162296594323
const PI = Math.PI
/** BD-09 换算用的 π 系数 */
const X_PI = PI * 3000.0 / 180.0

export type MapProvider = 'baidu' | 'amap'

/** 归一化服务商：未知值一律按百度处理（与后端默认值一致） */
export function normalizeProvider(value?: string | null): MapProvider {
    return String(value ?? '').trim().toLowerCase() === 'amap' ? 'amap' : 'baidu'
}

/** 粗略判断是否在中国大陆（境外不做 GCJ-02 偏移） */
function outOfChina(lng: number, lat: number): boolean {
    return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271
}

function transformLat(x: number, y: number): number {
    let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
    ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0
    ret += (20.0 * Math.sin(y * PI) + 40.0 * Math.sin(y / 3.0 * PI)) * 2.0 / 3.0
    ret += (160.0 * Math.sin(y / 12.0 * PI) + 320 * Math.sin(y * PI / 30.0)) * 2.0 / 3.0
    return ret
}

function transformLng(x: number, y: number): number {
    let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
    ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0
    ret += (20.0 * Math.sin(x * PI) + 40.0 * Math.sin(x / 3.0 * PI)) * 2.0 / 3.0
    ret += (150.0 * Math.sin(x / 12.0 * PI) + 300.0 * Math.sin(x / 30.0 * PI)) * 2.0 / 3.0
    return ret
}

/** WGS-84（GPS 原始）→ GCJ-02 */
export function wgs84ToGcj02(lng: number, lat: number): number[] {
    if (!isFinite(lng) || !isFinite(lat) || outOfChina(lng, lat)) return [lng, lat]
    let dLat = transformLat(lng - 105.0, lat - 35.0)
    let dLng = transformLng(lng - 105.0, lat - 35.0)
    const radLat = lat / 180.0 * PI
    let magic = Math.sin(radLat)
    magic = 1 - EE * magic * magic
    const sqrtMagic = Math.sqrt(magic)
    dLat = dLat * 180.0 / ((A * (1 - EE)) / (magic * sqrtMagic) * PI)
    dLng = dLng * 180.0 / (A / sqrtMagic * Math.cos(radLat) * PI)
    return [lng + dLng, lat + dLat]
}

/** GCJ-02 → BD-09 */
export function gcj02ToBd09(lng: number, lat: number): number[] {
    if (!isFinite(lng) || !isFinite(lat)) return [lng, lat]
    const x = lng
    const y = lat
    const z = Math.sqrt(x * x + y * y) + 0.00002 * Math.sin(y * X_PI)
    const theta = Math.atan2(y, x) + 0.000003 * Math.cos(x * X_PI)
    return [z * Math.cos(theta) + 0.0065, z * Math.sin(theta) + 0.006]
}

/** BD-09 → GCJ-02 */
export function bd09ToGcj02(lng: number, lat: number): number[] {
    if (!isFinite(lng) || !isFinite(lat)) return [lng, lat]
    const x = lng - 0.0065
    const y = lat - 0.006
    const z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * X_PI)
    const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * X_PI)
    return [z * Math.cos(theta), z * Math.sin(theta)]
}

/** 坐标是否有值（0,0 视为「还没配」） */
export function hasPoint(lng: number, lat: number): boolean {
    return isFinite(lng) && isFinite(lat) && (lng !== 0 || lat !== 0)
}

/**
 * 把「配置里的坐标」换算成 GCJ-02 —— 微信 openLocation 与高德都用这套。
 * 百度存的 BD-09 必须先转，直接喂进去会偏出几百米。
 */
export function toGcj02(lng: number, lat: number, provider?: string | null): number[] {
    return normalizeProvider(provider) === 'baidu' ? bd09ToGcj02(lng, lat) : [lng, lat]
}
