'use client';

import { Anim, AnimScope } from '../Anim';
import GuestSalute from '../GuestSalute';
import { useInviteConfig, useSlotPhoto } from '../InviteConfigContext';

interface SectionProps {
  active: boolean;
  /** 正在划出视野：保持元素可见随整屏滑走（避免切页过渡白屏） */
  leaving?: boolean;
}

/**
 * 第 2 屏：日期/新人 —— 「婚礼」花字 + 新娘/新郎姓名 + 钻石装饰（复刻 H5 page2）。
 * 姓名与背景照片改为配置驱动（P4-03 / P4-04）。
 * 时长逐项对齐参考（docs/10 §4.2-B）；钻戒补二次退场 shake 800（§4.2-C / IN-P2-04）。
 */
export default function Section2({ active, leaving = false }: SectionProps) {
  const config = useInviteConfig();
  const slotPhoto = useSlotPhoto();
  const bride = config.brand.bride || '陈林';
  const groom = config.brand.groom || '魏鹏';
  return (
    <section className={`inv-section inv-section--red${active ? ' is-active' : ''}${leaving ? ' is-leaving' : ''}`}>
      <AnimScope active={active}>
        <div className="photo-wrap">
          <Anim
            className="full-bg"
            slot={3}
            name="myzoomIn"
            dur="1s"
            style={{ backgroundImage: `url(${slotPhoto(3, '/photo/3.jpg')})`, width: '100%', height: '100%' }}
          />
        </div>

        <div className="ele-wrap">
          {/* 一客一链接：?to=称呼 时显示「谨呈」（无参数整个不渲染） */}
          <GuestSalute />

          <Anim
            name="bounceInDown"
            dur="1s"
            delay="0s"
            style={{ position: 'absolute', top: '60%', width: '80%', left: '15%', textAlign: 'center' }}
          >
            <img style={{ maxWidth: '100%' }} src="/meta/wedding.png" alt="婚礼" />
          </Anim>

          <div style={{ position: 'absolute', top: '69%', left: 0, width: '100%', textAlign: 'center', height: '20%' }}>
            <Anim name="minzoomCycle" iter="infinite" ease="ease-out" dur="1s" delay="0.5s" style={{ position: 'absolute', left: '15%' }}>
              <img src="/meta/hun.png" alt="婚" />
            </Anim>
            <Anim name="minzoomCycle" iter="infinite" ease="ease-out" dur="1s" delay="0.6s" style={{ position: 'absolute', left: '30%' }}>
              <img src="/meta/li.png" alt="礼" />
            </Anim>
            <Anim name="minzoomCycle" iter="infinite" ease="ease-out" dur="1s" delay="0.7s" style={{ position: 'absolute', left: '44%', top: '5%' }}>
              <img src="/meta/yao.png" alt="邀" />
            </Anim>
            <Anim name="minzoomCycle" iter="infinite" ease="ease-out" dur="1s" delay="0.8s" style={{ position: 'absolute', left: '56%', top: '5%' }}>
              <img src="/meta/qing.png" alt="请" />
            </Anim>
            <Anim name="minzoomCycle" iter="infinite" ease="ease-out" dur="1s" delay="0.9s" style={{ position: 'absolute', left: '69%', top: '5%' }}>
              <img src="/meta/han.png" alt="函" />
            </Anim>
          </div>

          <Anim
            name="rotateIn"
            dur="0.5s"
            delay="1.5s"
            className="radius-box"
            style={{ position: 'absolute', top: '80%', textAlign: 'center' }}
          />

          <Anim
            name="rotateIn"
            dur="0.5s"
            delay="2s"
            className="radius-box"
            style={{ position: 'absolute', top: '80%', textAlign: 'center' }}
          >
            <Anim name="fadeInRight" dur="0.5s" delay="2.5s" style={{ position: 'absolute', left: '10%' }}>
              <span>新娘: {bride}</span>
            </Anim>
            <Anim name="fadeInLeft" dur="0.5s" delay="2.5s" style={{ position: 'absolute', right: '10%' }}>
              <span>新郎: {groom}</span>
            </Anim>
            <Anim name="myzoomIn" dur="0.8s" delay="3s" sec="shake" sectime={800} className="circle-box">
              <img src="/meta/zuanshi.png" alt="钻戒" />
            </Anim>
          </Anim>

          <Anim
            name="bounceInUp"
            dur="1s"
            delay="3.8s"
            style={{
              position: 'absolute',
              top: '88%',
              left: 0,
              width: '100%',
              textAlign: 'center',
              color: '#3a3f58',
              fontSize: '16px',
            }}
          >
            <div>邀请你参加我们的婚礼</div>
          </Anim>

          <Anim
            name="zoomIn"
            dur="2s"
            delay="5s"
            style={{ position: 'absolute', top: '95%', left: 0, width: '100%', textAlign: 'center' }}
          >
            <img src="/meta/invitation.png" style={{ maxWidth: '75%' }} alt="邀请函" />
          </Anim>
        </div>
      </AnimScope>
    </section>
  );
}
