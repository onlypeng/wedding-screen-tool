'use client';

import { useEffect, useRef, useState } from 'react';
import { useInviteConfig } from './InviteConfigContext';
import { buildAmapStaticUrl, buildNavUrl, hasPoint, normalizeProvider } from '@/lib/geo';

/**
 * 婚礼地点地图（纯查看；缺 key 或没配坐标时降级为说明文案）。
 *
 * <p>两家服务商两条路：
 * <ul>
 *   <li><b>百度</b> —— 沿用解析期同步注入的 {@code window.BMap}（见 PublicConfigScripts）；</li>
 *   <li><b>高德</b> —— 用<b>静态图</b>而不是 JS SDK：宾客端本来就禁掉了拖拽缩放，
 *       静态图正好；还省掉高德 v2 的「安全密钥」配置（配错就白屏）。</li>
 * </ul>
 *
 * <p>下面那颗「打开导航」走各家官方 URI：手机上会唤起已装的地图 App，
 * 没装则自动降级到网页版 —— 自拼 scheme 在没装时会直接失败，所以不拼。
 */
interface InviteMapProps {
  /**
   * 铺满父容器（经典邀请函第 6 屏用）。
   *
   * <p>参考 H5 的 page6 是「整屏地图 + 底部 188px 文案板」，地图本身就是背景；
   * 默认（不传）保持「一张 150px 的圆角小图 + 下面一行导航链接」的卡片形态，
   * 供其它模板复用。
   */
  fill?: boolean;
}

export default function InviteMap({ fill = false }: InviteMapProps) {
  const config = useInviteConfig();
  const hostRef = useRef<HTMLDivElement>(null);
  const [notice, setNotice] = useState('');

  const map = config.map;
  const provider = normalizeProvider(map?.provider);
  const longitude = Number(map?.longitude) || 0;
  const latitude = Number(map?.latitude) || 0;
  const zoom = Number(map?.zoom) || 15;
  const address = config.brand?.address || '';
  const ready = hasPoint(longitude, latitude);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    if (!ready) {
      setNotice('地图位置还没设置（在管理台「邀请函 → 地图」里点一下地图即可）');
      return;
    }
    setNotice('');

    if (provider === 'amap') {
      if (!map?.amapKey) {
        setNotice('高德 Key 还没填（管理台「邀请函 → 地图」）');
        return;
      }
      const img = document.createElement('img');
      img.alt = map.placeName || '婚礼地点';
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block';
      img.onerror = () => setNotice('高德地图没能加载（检查 Key 与服务类型）');
      img.src = buildAmapStaticUrl(map.amapKey, longitude, latitude, zoom);
      host.innerHTML = '';
      host.appendChild(img);
      return;
    }

    const BMap = typeof window === 'undefined' ? undefined : window.BMap;
    if (!BMap) {
      setNotice('地图没能加载出来（检查后台配置的百度地图 AK）');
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
  }, [map, provider, longitude, latitude, zoom, ready]);

  return (
    <div style={fill ? { position: 'relative', width: '100%', height: '100%' } : { marginTop: '16px' }}>
      <div
        id="inviteMap"
        ref={hostRef}
        style={{
          width: '100%',
          height: fill ? '100%' : '150px',
          borderRadius: fill ? 0 : '10px',
          overflow: 'hidden',
          background: '#eef1f5',
        }}
      />
      {notice ? (
        <p
          style={
            fill
              ? {
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  transform: 'translate(-50%, -50%)',
                  margin: 0,
                  padding: '8px 12px',
                  borderRadius: '8px',
                  background: 'rgba(255,255,255,.9)',
                  fontSize: '12px',
                  color: '#8b857e',
                  textAlign: 'center',
                  maxWidth: '80%',
                }
              : { marginTop: '8px', fontSize: '12px', color: '#8b857e', textAlign: 'center' }
          }
        >
          {notice}
        </p>
      ) : null}
      {ready && (
        <a
          href={buildNavUrl(provider, longitude, latitude, map.placeName, address)}
          target="_blank"
          rel="noreferrer"
          data-testid="invite-nav-link"
          style={
            fill
              ? {
                  // 参考 H5 这里是一个「回到地点」的小按钮；本站保留更实用的「打开导航」，
                  // 位置与体量对齐原按钮（贴地图右下角、白底小胶囊）
                  position: 'absolute',
                  right: '10px',
                  bottom: '10px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '6px 12px',
                  borderRadius: '999px',
                  background: 'rgba(255, 255, 255, 0.92)',
                  boxShadow: '0 2px 8px rgba(0, 0, 0, 0.15)',
                  fontSize: '13px',
                  color: '#3a3f58',
                  textDecoration: 'none',
                }
              : {
                  display: 'block',
                  marginTop: '10px',
                  textAlign: 'center',
                  fontSize: '13px',
                  color: '#b08d4f',
                  textDecoration: 'underline',
                }
          }
        >
          🧭 打开导航
        </a>
      )}
    </div>
  );
}
