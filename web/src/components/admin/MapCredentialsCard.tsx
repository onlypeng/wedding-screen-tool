'use client';

/**
 * 地图凭证（服务商 + AK/Key）—— <b>全站唯一一份</b>，不随邀请函模板切换。
 *
 * <p><b>为什么从邀请函编辑器里挪出来</b>：它住在全站配置 {@code site.map} 里，
 * 八个模板（以及小程序导航）共用同一套；可它原来摆在「邀请函 → 地图」的第一组，
 * 看着像是模板的一部分，容易让人以为「换个模板要再填一遍」。
 * 现在它只出现在「公共设置」弹窗里 —— 邀请函编辑区剩下的就都是本场婚礼的内容。
 *
 * <p><b>换服务商为什么要换算坐标</b>：两家坐标系不同（百度 BD-09 / 高德 GCJ-02），
 * 不换算同一个地点会偏出几百米。换算与 Toast 由父级实现（要读整份 map、写回多个字段），
 * 本组件只负责把「用户选了哪家」报上去。
 */

import type { MapProvider } from '@/lib/geo';
import type { PublicMap } from '@/types/models';

interface MapCredentialsCardProps {
  map: PublicMap;
  /** 当前服务商（已归一化；草稿里可能是脏值） */
  provider: MapProvider;
  /** 改凭证字段 */
  onPatch: (patch: Partial<PublicMap>) => void;
  /**
   * 换服务商。父级需自行完成坐标换算 + 提示 —— 本组件拿不到完整草稿。
   */
  onProviderChange: (next: MapProvider) => void;
  disabled?: boolean;
}

export default function MapCredentialsCard({
  map,
  provider,
  onPatch,
  onProviderChange,
  disabled,
}: MapCredentialsCardProps) {
  const isAmap = provider === 'amap';

  return (
    <section
      data-testid="map-credentials-card"
      className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm"
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-gray-900">地图凭证</h3>
        <p className="text-xs text-gray-500" data-testid="map-global-hint">
          全站通用：不随模板切换，改一次所有模板与小程序共用
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-xs font-medium text-gray-700">地图服务商</span>
          <select
            data-testid="map-provider"
            value={provider}
            onChange={(e) => onProviderChange(e.target.value as MapProvider)}
            disabled={disabled}
            className="w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-900 outline-none transition-colors focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
          >
            <option value="baidu">百度地图（坐标 BD-09）</option>
            <option value="amap">高德地图（坐标 GCJ-02）</option>
          </select>
          <span className="text-[11px] leading-tight text-gray-400">
            两家坐标系不同，切换时已保存的坐标会自动换算到新坐标系
          </span>
        </label>

        <label className="flex flex-col gap-1 sm:col-span-2">
          <span className="text-xs font-medium text-gray-700">
            {isAmap ? '高德 Key（Web 端 JS API）' : '百度地图 AK（浏览器端）'}
          </span>
          <input
            data-testid="map-key"
            value={isAmap ? map.amapKey ?? '' : map.ak ?? ''}
            onChange={(e) => onPatch(isAmap ? { amapKey: e.target.value } : { ak: e.target.value })}
            placeholder={isAmap ? '从高德控制台获取' : '从百度地图控制台获取'}
            disabled={disabled}
            className="w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-900 outline-none transition-colors focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
          />
          <span className="text-[11px] leading-tight text-gray-400">
            留空则邀请函与小程序都不显示地图（不会报错，只是没有地图板块）
          </span>
        </label>
      </div>
    </section>
  );
}
