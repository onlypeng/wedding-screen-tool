/**
 * 邀请函解析期脚本注入的全局声明。
 *
 * 这些全局由 HTML 里同步 `<script src>` 提供：
 *   - window.__SITE__         ← /config/public.js（解析期同步加载）
 *   - window.__LUNAR__        ← /invite/public/js/lunar.js（零依赖农历换算）
 *   - window.__SITE_API_BASE__← /invite/public/js/site-config.js
 *   - window.BMap             ← 百度地图主脚本（由 document.write 注入）
 *
 * 只声明用到的部分，避免引入额外依赖类型。
 */
export {};

declare global {
  interface BMapPoint {
    lng: number;
    lat: number;
  }

  interface BMapMap {
    centerAndZoom(point: BMapPoint, zoom: number): void;
    disableDragging(): void;
    disableDoubleClickZoom(): void;
    enableScrollWheelZoom(enabled: boolean): void;
    addOverlay(overlay: unknown): void;
    addControl(control: unknown): void;
  }

  interface BMapMarker {
    setLabel(label: unknown): void;
  }

  interface BMapLabel {
    setStyle(style: Record<string, string | number>): void;
  }

  interface BMapNamespace {
    Map: new (host: string | HTMLElement, opts?: Record<string, unknown>) => BMapMap;
    Point: new (lng: number, lat: number) => BMapPoint;
    Marker: new (point: BMapPoint) => BMapMarker;
    Label: new (text: string, opts?: Record<string, unknown>) => BMapLabel;
    Size: new (width: number, height: number) => unknown;
  }

  interface Window {
    /** /config/public.js 写入的公开配置（形状同 PublicConfigDto） */
    __SITE__?: unknown;
    /** 后端基址（同域为空串） */
    __SITE_API_BASE__?: string;
    /** 跨域部署时由注入脚本提供 */
    __WEDDING_API_BASE__?: string;
    /** lunar.js 暴露的农历换算 */
    __LUNAR__?: { fromSolar(date: Date): string | null };
    /** 百度地图命名空间 */
    BMap?: BMapNamespace;
    /** 管理台编辑预览标记 */
    __INVITE_EDIT__?: boolean;
  }
}
