'use client';

import { Anim, AnimScope } from '../Anim';
import { spacedName } from '@/lib/publicConfig';
import { useInviteConfig, useSlotPhoto } from '../InviteConfigContext';

interface SectionProps {
  active: boolean;
  /** 正在划出视野：保持元素可见随整屏滑走（避免切页过渡白屏） */
  leaving?: boolean;
}

/**
 * page3 形容词序列（参考 index.html）：data-time 5500→7300（步进 200），
 * data-sectime 2600→800（步进 -200）——10 项。位置取自参考 inline style。
 */
const ADJECTIVES: ReadonlyArray<{ label: string; top: string; left?: string; right?: string }> = [
  { label: '温柔', top: '25%', left: '18%' },
  { label: '善良', top: '35%', right: '20%' },
  { label: '聪明', top: '48%', left: '22%' },
  { label: '美丽', top: '50%', right: '48%' },
  { label: '可爱', top: '30%', left: '50%' },
  { label: '性感', top: '63%', right: '33%' },
  { label: '贤惠', top: '36%', left: '25%' },
  { label: '萝莉', top: '53%', right: '25%' },
  { label: '御姐', top: '55%', left: '30%' },
  { label: '女王', top: '20%', right: '30%' },
];

const ADJ_START_TIME = 5500;
const ADJ_START_SECTIME = 2600;

/**
 * 第 3 屏：新娘装饰 —— 「她是 人见人爱 花见花开 集 …于一身 的新娘」+ 新娘卡片（复刻 H5 page3）。
 * 新娘姓名与背景照片改为配置驱动（P4-03 / P4-04）。
 * 形容词序列补到 10 项并修正错位；逐元素 data-sec（docs/10 §4.2-A / §4.2-C）。
 */
export default function Section3({ active, leaving = false }: SectionProps) {
  const config = useInviteConfig();
  const slotPhoto = useSlotPhoto();
  const bride = spacedName(config.brand.bride || '陈林');
  return (
    <section className={`inv-section inv-section--red${active ? ' is-active' : ''}${leaving ? ' is-leaving' : ''}`}>
      <AnimScope active={active}>
        <div className="photo-wrap">
          {/* 同 Section1：上游这里也是「无入场 + data-sec=zoomCycle」，进屏即可见 */}
          <Anim
            className="full-bg"
            slot={6}
            noEnter
            name="zoomCycle"
            dur="5s"
            sec="zoomCycle"
            sectime={0}
            style={{ backgroundImage: `url(${slotPhoto(6, '/photo/6.jpg')})`, width: '100%', height: '100%' }}
          />
          <Anim
            className="full-bg"
            slot={4}
            name="zoomIn"
            dur="0.8s"
            delay="10.5s"
            style={{
              backgroundImage: `url(${slotPhoto(4, '/photo/4.jpg')})`,
              width: '100%',
              height: '100%',
              position: 'absolute',
              top: 0,
              left: 0,
            }}
          />
          {/* 上游：上下两个框分别 bounceInUp / bounceInDown 进入，9s 后各自淡出 */}
          <Anim className="text-frame" name="bounceInUp" dur="1s" delay="1s" sec="fadeOutUp" sectime={9000} />
          <Anim className="text-frame" name="bounceInDown" dur="1s" delay="1s" sec="fadeOutDown" sectime={9000} />
        </div>

        <div className="ele-wrap">
          <Anim
            name="myzoomIn"
            dur="0.8s"
            delay="1.5s"
            sec="zoomOut"
            sectime={800}
            style={{ position: 'absolute', top: '40%', width: '100%', textAlign: 'center' }}
          >
            <h4>她是</h4>
          </Anim>
          <Anim
            name="bounceInRight"
            dur="0.5s"
            delay="2.5s"
            sec="flipOutY"
            sectime={1000}
            style={{ position: 'absolute', top: '40%', width: '100%', textAlign: 'center' }}
          >
            <h4>人见</h4>
          </Anim>
          <Anim
            name="bounceInLeft"
            dur="0.5s"
            delay="3s"
            sec="flipOutY"
            sectime={500}
            style={{ position: 'absolute', top: '50%', width: '100%', textAlign: 'center' }}
          >
            <h4>人爱</h4>
          </Anim>
          <Anim
            name="bounceInDown"
            dur="0.5s"
            delay="4s"
            sec="zoomOutDown"
            sectime={500}
            style={{ position: 'absolute', top: '45%', width: '100%', textAlign: 'center' }}
          >
            <h4>花见</h4>
            <h4>花开</h4>
          </Anim>
          <Anim
            name="fadeInUp"
            dur="0.5s"
            delay="5s"
            sec="zoomOut"
            sectime={3000}
            style={{ position: 'absolute', top: '35%', width: '100%', textAlign: 'center' }}
          >
            <h2>集</h2>
          </Anim>

          {ADJECTIVES.map((a, i) => (
            <Anim
              key={a.label}
              name="fadeInRight"
              dur="0.5s"
              delay={`${(ADJ_START_TIME + i * 200) / 1000}s`}
              sec="zoomOut"
              sectime={ADJ_START_SECTIME - i * 200}
              style={{ position: 'absolute', top: a.top, left: a.left, right: a.right, textAlign: 'center' }}
            >
              <h4>{a.label}</h4>
            </Anim>
          ))}

          <Anim
            name="bounceInUp"
            dur="0.8s"
            delay="9s"
            sec="zoomOut"
            sectime={1000}
            style={{ position: 'absolute', top: '30%', width: '100%', textAlign: 'center' }}
          >
            <h4>于一身</h4>
          </Anim>
          <Anim
            name="bounceInLeft"
            dur="0.8s"
            delay="9s"
            sec="zoomOut"
            sectime={1000}
            style={{ position: 'absolute', top: '40%', width: '100%', textAlign: 'center' }}
          >
            <h4>的</h4>
          </Anim>
          <Anim
            name="zoomInDown"
            dur="0.8s"
            delay="9s"
            sec="zoomOut"
            sectime={1000}
            style={{ position: 'absolute', top: '50%', width: '100%', textAlign: 'center' }}
          >
            <h4>新娘</h4>
          </Anim>

          <Anim
            name="fadeInDown"
            dur="0.8s"
            delay="10.5s"
            sec="flashing"
            sectime={900}
            style={{
              position: 'absolute',
              top: '70%',
              width: '40%',
              right: '10%',
              height: '20%',
              textAlign: 'center',
              backgroundColor: 'rgba(255,255,255,.7)',
              borderRadius: '10px',
            }}
          />
          <Anim
            name="fadeInDown"
            dur="0.8s"
            delay="10.5s"
            style={{ position: 'absolute', top: '70%', width: '40%', right: '10%', height: '20%', textAlign: 'center' }}
          >
            <p style={{ marginTop: '43%', color: '#3a3f58' }}>新 娘👰</p>
            <img src="/meta/bride.png" style={{ position: 'absolute', bottom: '-6px', width: '120%', left: '-10%' }} alt="新娘" />
          </Anim>
          <Anim
            name="fadeInRight"
            dur="0.8s"
            delay="10.5s"
            style={{ position: 'absolute', top: '71%', width: '40%', right: '10%', textAlign: 'center' }}
          >
            <h3>{bride}</h3>
          </Anim>
        </div>
      </AnimScope>
    </section>
  );
}
