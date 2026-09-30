'use client';

import { Anim } from '../Anim';
import InviteMap from '../InviteMap';
import { useInviteConfig } from '../InviteConfigContext';

interface SectionProps {
  active: boolean;
}

/**
 * 第 6 屏：祝福语 + 婚礼地点地图（复刻 H5 page6）。
 * 地址/联系方式与地图改为配置驱动（P4-03 / P4-06）：AK 缺失或坐标未设置时，
 * InviteMap 会降级成说明文案，不会白屏。
 */
export default function Section6({ active }: SectionProps) {
  const config = useInviteConfig();
  const address = config.brand.address || '邛崃市孔明街道（卧龙镇）胖哥成园（318国道旁）';
  const contact = config.brand.contact || '新郎&新娘';

  return (
    <section className={`inv-section${active ? ' is-active' : ''}`} style={{ backgroundColor: '#f6f6f6' }}>
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          padding: '0 8%',
          color: '#3a3f58',
          textAlign: 'center',
          lineHeight: '28px',
        }}
      >
        <Anim name="bounceInDown" dur="0.8s" delay="0s" style={{ marginBottom: '12px' }}>
          <p>🥂{address}</p>
        </Anim>
        <Anim name="bounceInLeft" dur="0.8s" delay="1s" style={{ marginBottom: '12px' }}>
          <p>💎欢迎各位亲朋好友早请~</p>
        </Anim>
        <Anim name="bounceInRight" dur="0.8s" delay="2s" style={{ marginBottom: '12px' }}>
          <p style={{ fontWeight: 'bolder', color: 'red' }}>🎊文明婚礼，禁止婚闹。</p>
        </Anim>
        <Anim name="bounceInUp" dur="0.8s" delay="3s">
          <p>📞有任何疑问请致电 {contact}</p>
        </Anim>

        <InviteMap />

        <p style={{ marginTop: '28px', fontSize: '14px', color: '#9aa0ae' }}>—— 上滑返回 ——</p>
      </div>
    </section>
  );
}
