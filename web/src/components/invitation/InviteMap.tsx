'use client';

import { useEffect, useRef } from 'react';
import { useInviteConfig } from './InviteConfigContext';

/**
 * 婚礼地点地图（BMap 纯查看模式；AK 缺失或坐标未设置时降级为说明文案）。
 *
 * 依赖解析期同步注入的百度地图主脚本（window.BMap）；地图脚本是否加载成功
 * 取决于 /config/public.js 里的 map.ak，与站点配置一致（PRD P4-06）。
 */
export default function InviteMap() {
  const config = useInviteConfig();
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const map = config.map;
    const longitude = Number(map?.longitude) || 0;
    const latitude = Number(map?.latitude) || 0;
    const zoom = Number(map?.zoom) || 15;

    const BMap = typeof window === 'undefined' ? undefined : window.BMap;
    if (!BMap) {
      host.innerHTML =
        '<p class="map-failed">地图没能加载出来<br><span>检查后台配置的百度地图 AK</span></p>';
      return;
    }
    if (!longitude || !latitude) {
      host.innerHTML =
        '<p class="map-failed">地图位置还没设置<br><span>在管理台「邀请函 → 婚礼地点」里点一下地图即可</span></p>';
      return;
    }

    host.innerHTML = '';
    const bmap = new BMap.Map(host);
    const point = new BMap.Point(longitude, latitude);
    bmap.centerAndZoom(point, zoom);
    // 纯查看模式：宾客只需看，交互式地图会跟页面翻页抢手势
    bmap.disableDragging();
    bmap.disableDoubleClickZoom();
    const marker = new BMap.Marker(point);
    bmap.addOverlay(marker);
    const label = new BMap.Label(map.placeName || '婚礼地点', { offset: new BMap.Size(12, -14) });
    label.setStyle({ padding: '4px 10px', fontSize: '12px', borderColor: '#b08d4f', color: '#2c2a26' });
    marker.setLabel(label);
  }, [config.map]);

  return (
    <div
      id="inviteMap"
      ref={hostRef}
      style={{
        width: '100%',
        height: '150px',
        marginTop: '16px',
        borderRadius: '10px',
        overflow: 'hidden',
        background: '#eef1f5',
      }}
    />
  );
}
