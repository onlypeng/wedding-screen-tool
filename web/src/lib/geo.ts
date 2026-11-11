/**
 * 坐标系换算（BD-09 ⇄ GCJ-02）与「一键导航」链接构造。
 *
 * <p><b>为什么需要换算：</b>国内三家各说各话 —— 高德/腾讯/微信 {@code wx.openLocation}
 * 用 GCJ-02（火星坐标），百度在 GCJ-02 上又加了一层偏移叫 BD-09。同一个地点，
 * 两套坐标能差出几百米，直接混用会「导航到马路上」。
 *
 * <p><b>约定：坐标跟着服务商存。</b>{@code map.provider = 'baidu'} 时经纬度是 BD-09，
 * {@code 'amap'} 时是 GCJ-02。换服务商的那一刻必须顺带换算（{@link convertStoredPoint}），
 * 否则老坐标会被当成新服务商的坐标系来用。
 *
 * <p>⚠️ <b>本文件与小程序 {@code miniprogram/utils/geo.ts} 是同一套算法的两份拷贝</b>
 * （小程序不能 import web 代码）。常量与公式改一边必须改另一边 ——
 * {@code web/scripts/verify-map-geo.mjs} 会逐个比对两处的常量，防止悄悄走偏。
 */

/** 克拉索夫斯基椭球长半轴（GCJ-02 偏移算法用） */
const A = 6378245.0;
/** 偏心率平方 */
const EE = 0.00669342162296594323;
const PI = Math.PI;
/** BD-09 换算用的 π 系数 */
const X_PI = (PI * 3000.0) / 180.0;

/** 支持的地图服务商 */
export type MapProvider = 'baidu' | 'amap';

/** 归一化服务商：未知值一律按百度处理（与后端默认值一致） */
export function normalizeProvider(value?: string | null): MapProvider {
  return String(value ?? '').trim().toLowerCase() === 'amap' ? 'amap' : 'baidu';
}

/** 粗略判断是否在中国大陆（境外不做 GCJ-02 偏移） */
function outOfChina(lng: number, lat: number): boolean {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function transformLat(x: number, y: number): number {
  let ret =
    -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLng(x: number, y: number): number {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return ret;
}

/** WGS-84（GPS 原始）→ GCJ-02 */
export function wgs84ToGcj02(lng: number, lat: number): [number, number] {
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || outOfChina(lng, lat)) return [lng, lat];
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * PI);
  return [lng + dLng, lat + dLat];
}

/** GCJ-02 → BD-09（百度在火星坐标上再加一层偏移） */
export function gcj02ToBd09(lng: number, lat: number): [number, number] {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return [lng, lat];
  const x = lng;
  const y = lat;
  const z = Math.sqrt(x * x + y * y) + 0.00002 * Math.sin(y * X_PI);
  const theta = Math.atan2(y, x) + 0.000003 * Math.cos(x * X_PI);
  return [z * Math.cos(theta) + 0.0065, z * Math.sin(theta) + 0.006];
}

/** BD-09 → GCJ-02 */
export function bd09ToGcj02(lng: number, lat: number): [number, number] {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return [lng, lat];
  const x = lng - 0.0065;
  const y = lat - 0.006;
  const z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * X_PI);
  const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * X_PI);
  return [z * Math.cos(theta), z * Math.sin(theta)];
}

/**
 * 换算「已保存坐标」的坐标系：换服务商时调用，保证同一个地点不跑偏。
 *
 * @param lng 原经度（按 from 的坐标系解释）
 * @param lat 原纬度
 * @param from 原服务商
 * @param to 新服务商
 */
export function convertStoredPoint(
  lng: number,
  lat: number,
  from: MapProvider,
  to: MapProvider,
): [number, number] {
  if (from === to) return [lng, lat];
  // 先统一到 GCJ-02，再转到目标系：这样以后加第三家也只是一进一出
  const gcj = from === 'baidu' ? bd09ToGcj02(lng, lat) : [lng, lat];
  return to === 'baidu' ? gcj02ToBd09(gcj[0], gcj[1]) : [gcj[0], gcj[1]];
}

/** 坐标是否有值（0,0 视为「还没配」） */
export function hasPoint(lng: number, lat: number): boolean {
  return Number.isFinite(lng) && Number.isFinite(lat) && (lng !== 0 || lat !== 0);
}

/**
 * 一键导航链接（手机浏览器会唤起对应地图 App，唤不起来就打开网页版）。
 *
 * <p>两个服务商都走各自的官方 URI API，而不是自己拼 scheme ——
 * 官方 URI 在「没装 App」时会自动降级到网页版，自拼 scheme 会直接失败。
 */
export function buildNavUrl(
  provider: MapProvider,
  lng: number,
  lat: number,
  name: string,
  address: string,
): string {
  const label = encodeURIComponent(name || '婚礼地点');
  const detail = encodeURIComponent(address || name || '婚礼地点');
  if (provider === 'amap') {
    // coordinate=gaode + callnative=1：坐标按高德（GCJ-02）解释，并优先唤起 App
    return (
      `https://uri.amap.com/marker?position=${lng},${lat}` +
      `&name=${label}&src=weddinginvite&coordinate=gaode&callnative=1`
    );
  }
  // 百度 marker：location 是「纬度,经度」（顺序反着来，写错会导到别的省）
  return (
    `https://api.map.baidu.com/marker?location=${lat},${lng}` +
    `&title=${label}&content=${detail}&output=html&coord_type=bd09ll&src=weddinginvite`
  );
}

/**
 * 高德静态地图（用于「纯查看」的邀请函地图位）。
 *
 * <p>为什么用静态图而不加载高德 JS SDK：宾客端地图本来就禁掉了拖拽缩放（纯查看），
 * 静态图正好；还省掉一整套 SDK 与「安全密钥」配置 —— 高德 JS v2 的部分服务
 * 要额外配 securityJsCode，多一个配错就白屏的地方。
 */
export function buildAmapStaticUrl(
  key: string,
  lng: number,
  lat: number,
  zoom: number,
  width = 600,
  height = 360,
): string {
  const z = Math.min(19, Math.max(3, Math.round(zoom) || 15));
  return (
    `https://restapi.amap.com/v3/staticmap?location=${lng},${lat}` +
    `&zoom=${z}&size=${width}*${height}&scale=2` +
    `&markers=mid,0xC9A063,:${lng},${lat}&key=${encodeURIComponent(key)}`
  );
}
