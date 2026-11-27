'use client';

import { Anim } from '../Anim';
import { useInviteConfig, useSlotPhoto } from '../InviteConfigContext';

interface SectionProps {
  active: boolean;
  /** 正在划出视野：保持元素可见随整屏滑走（避免切页过渡白屏） */
  leaving?: boolean;
}

/**
 * 照片墙槽位数据（复刻 H5 page5 的 photo-box 堆叠，多图渐入）。
 * 每个槽位保留本地兜底素材；配置了 invite.photos 时按槽位循环取用（P4-04）。
 */
const PHOTOS: Array<{
  slot: number;
  fallback: string;
  anim: string;
  delay: string;
  top?: string;
  height?: string;
  z: number;
}> = [
  { slot: 9, fallback: '/photo/9.jpg', anim: 'fadeIn', delay: '0.5s', z: 1 },
  { slot: 10, fallback: '/photo/10.jpg', anim: 'fadeInDown', delay: '3s', z: 2 },
  { slot: 11, fallback: '/photo/11.jpg', anim: 'fadeInUp', delay: '6s', z: 3 },
  { slot: 12, fallback: '/photo/12.jpg', anim: 'fadeIn', delay: '9s', z: 4 },
  { slot: 18, fallback: '/photo/18.jpg', anim: 'rollIn', delay: '12s', z: 5 },
  { slot: 14, fallback: '/photo/14.jpg', anim: 'rotateInDownRight', delay: '15s', z: 6 },
  { slot: 15, fallback: '/photo/15.jpg', anim: 'rotateIn', delay: '18s', top: '0', height: '38%', z: 7 },
  { slot: 16, fallback: '/photo/16.jpg', anim: 'rotateInDownRight', delay: '18s', top: '38%', height: '62%', z: 8 },
  { slot: 17, fallback: '/photo/17.jpg', anim: 'rotateInDownRight', delay: '21s', z: 9 },
  { slot: 13, fallback: '/photo/13.jpg', anim: 'zoomIn', delay: '24s', z: 10 },
];

/**
 * 第 5 屏：照片墙（多图渐入）+ 地址/时间（复刻 H5 page5）。
 * 照片与日期/地点改为配置驱动（P4-04 / P4-03）。
 */
export default function Section5({ active, leaving = false }: SectionProps) {
  const config = useInviteConfig();
  const slotPhoto = useSlotPhoto();
  const dateShort = config.brand.dateShort || '10月3日';
  const place = config.brand.place || '邛崃市孔明街道（卧龙镇）胖哥成园';

  return (
    <section className={`inv-section inv-section--red inv-section--stack${active ? ' is-active' : ''}${leaving ? ' is-leaving' : ''}`}>
      <div className="photo-wrap">
        {PHOTOS.map((photo) => (
          <Anim
            key={photo.slot}
            name={photo.anim}
            dur="2s"
            delay={photo.delay}
            slot={photo.slot}
            style={{
              position: 'absolute',
              width: '100%',
              height: photo.height ?? '100%',
              top: photo.top ?? 0,
              left: 0,
              zIndex: photo.z,
              backgroundImage: `url(${slotPhoto(photo.slot, photo.fallback)})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center',
            }}
          />
        ))}

        <Anim
          name="myzoomIn"
          dur="2s"
          delay="24s"
          style={{
            position: 'absolute',
            width: '100%',
            bottom: '6%',
            left: 0,
            zIndex: 11,
            textAlign: 'center',
            lineHeight: '28px',
            color: 'red',
          }}
        >
          <h4>
            {dateShort}
            <br />
            💍{place}
          </h4>
        </Anim>

        {/*
          上游这里有两个空的 .text-frame 装饰框（zoomInLeft / zoomInRight + 呼吸）。
          它们在本站被改成背景继承后只剩一圈白边，落在照片墙上像两个空方块，
          已按需求删除 —— 照片墙本身已是整屏画面，不再需要这层空相框。
        */}
      </div>

      <div className="ele-wrap" />
    </section>
  );
}
