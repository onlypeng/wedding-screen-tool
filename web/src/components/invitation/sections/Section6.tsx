'use client';

import { Anim, AnimScope } from '../Anim';
import InviteMap from '../InviteMap';
import { useInviteConfig } from '../InviteConfigContext';

interface SectionProps {
  active: boolean;
  /** 正在划出视野：保持元素可见随整屏滑走（避免切页过渡白屏） */
  leaving?: boolean;
}

/**
 * 从一串文本里抠出可拨打的电话号码；不像号码返回 null。
 *
 * <p>与静态模板侧的判定逐字一致（{@code public/invite/public/js/site-config.js}
 * 的 {@code phoneOf}）—— 两个运行环境只能各写一份，规则漂移的后果是
 * 「classic 能点、film 不能点」这种只有真机能发现的问题。验收脚本
 * {@code verify-invite-dial.mjs} 静态兜底。
 */
function phoneOf(text: string): string | null {
  if (!text) return null;
  const m = text.match(/\d[\d\s\-+()]{5,}\d/);
  if (!m) return null;
  const digits = m[0].replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15 ? digits : null;
}

/**
 * 第 6 屏：地点地图 + 底部文案板（复刻 H5 page6）。
 *
 * <p>版式与参考一致：**上半屏是整块地图**（`height: calc(100% - 188px)`），
 * 下半屏是 188px 高的浅灰文案板，四句话分别 bounceInDown/Left/Right/Up 错峰入场
 * （0/1/2/3s，各 1s），最后一句带电话拨号。原来的实现是把四句话和一张 150px 的
 * 小地图塞进一个居中的 flex 列 —— 与参考「大地图铺满 + 底部文案板」差得很远。
 *
 * <p>地址/联系方式与地图坐标改为配置驱动（P4-03 / P4-06）：AK 缺失或坐标未设置时，
 * InviteMap 会在地图区域里给一条说明，不会白屏。
 */
export default function Section6({ active, leaving = false }: SectionProps) {
  const config = useInviteConfig();
  const address = config.brand.address || '邛崃市孔明街道（卧龙镇）胖哥成园（318国道旁）';
  const contact = config.brand.contact || '新郎&新娘';
  const phone = phoneOf(contact);

  return (
    <section
      className={`inv-section${active ? ' is-active' : ''}${leaving ? ' is-leaving' : ''}`}
      style={{ backgroundColor: '#f6f6f6' }}
    >
      <AnimScope active={active}>
        {/* 参考：#map 撑满「屏高 - 188px」，文案板固定 188px 贴在底部 */}
        <div className="inv-map">
          <InviteMap fill />
        </div>

        <div className="inv-map-msg">
          <Anim name="bounceInDown" dur="1s" delay="0s">
            <p>🥂{address}</p>
          </Anim>
          <Anim name="bounceInLeft" dur="1s" delay="1s">
            <p>💎欢迎各位亲朋好友早请~</p>
          </Anim>
          <Anim name="bounceInRight" dur="1s" delay="2s">
            <p style={{ fontWeight: 'bolder', color: 'red' }}>🎊文明婚礼，禁止婚闹。</p>
          </Anim>
          <Anim name="bounceInUp" dur="1s" delay="3s">
            {/*
              一键拨号：联系方式是电话号码才渲染 tel: 链接（存「新郎&新娘」
              这类名称时就是普通文本，点不下去也不该点）。
            */}
            {phone ? (
              <p>
                📞有任何疑问请致电{' '}
                <a href={`tel:${phone}`} style={{ color: 'inherit', textDecoration: 'underline' }}>
                  {contact}
                </a>
              </p>
            ) : (
              <p>📞有任何疑问请致电 {contact}</p>
            )}
          </Anim>
        </div>
      </AnimScope>
    </section>
  );
}
