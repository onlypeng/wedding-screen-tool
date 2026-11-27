'use client';

import { Anim, AnimScope } from '../Anim';
import { useInviteConfig, useLunarText, useSlotPhoto } from '../InviteConfigContext';

interface SectionProps {
  active: boolean;
  /** 正在划出视野：保持元素可见随整屏滑走（避免切页过渡白屏） */
  leaving?: boolean;
}

/**
 * page1 亲属序列（参考 index.html）：data-time 4500→7300（步进 200），
 * data-sectime 3600→800（步进 -200，递减）——15 项各自错峰入场、同一时刻退场（收尾整齐）。
 * 位置取自参考项目 inline style。
 */
const RELATIVES: ReadonlyArray<{ label: string; top: string; left?: string; right?: string }> = [
  { label: '姨娘', top: '25%', left: '18%' },
  { label: '姨夫', top: '35%', right: '20%' },
  { label: '伯伯', top: '48%', left: '22%' },
  { label: '婶婶', top: '50%', right: '48%' },
  { label: '姑姑', top: '30%', left: '50%' },
  { label: '姑爷', top: '63%', right: '33%' },
  { label: '侄儿', top: '36%', left: '25%' },
  { label: '侄女', top: '53%', right: '25%' },
  { label: '兄弟', top: '55%', left: '30%' },
  { label: '姐妹', top: '20%', right: '30%' },
  { label: '舅舅', top: '60%', left: '35%' },
  { label: '舅妈', top: '40%', right: '40%' },
  { label: '同事', top: '23%', left: '40%' },
  { label: '同学', top: '45%', right: '28%' },
  { label: '好友', top: '58%', right: '20%' },
];

/** 亲属序列起始 data-time 与 data-sectime（逐项 200ms 步进 / -200ms 递减） */
const KIN_START_TIME = 4500;
const KIN_START_SECTIME = 3600;

/**
 * 第 1 屏：主标题序列 —— 「婚礼·邀请函」+ 日期/农历（复刻 H5 page1）。
 *
 * ★ 入场用 `swingIn` 而不是 `swing`：`swing` 的 0% 是 opacity:1（它同时被
 * `data-sec="shake"` 当待机/退场用，那时元素本来就该看得见）。入场元素带着
 * `animation-fill-mode: both`，delay 3.5s 就等于「等待期间按 0% 帧显示」——
 * 实测本屏开头「❤️甜蜜的❤️ / 婚礼 / 邀请函」三行从头就在，和「准备 / 好了吗」压在一起。
 * 日期与农历改为配置驱动（P4-03）：dateShort 直接展示，农历由阳历婚期自动换算。
 * 逐元素 data-sec（docs/10 §4.2-C）：入场后停留 sectime 再退场。
 */
export default function Section1({ active, leaving = false }: SectionProps) {
  const config = useInviteConfig();
  const slotPhoto = useSlotPhoto();
  const dateShort = config.brand.dateShort || '10月3日';
  const lunarText = useLunarText(config.brand.weddingDate) || '癸卯兔年辛酉月甲午日';
  return (
    <section className={`inv-section inv-section--red${active ? ' is-active' : ''}${leaving ? ' is-leaving' : ''}`}>
      <AnimScope active={active}>
        <div className="photo-wrap">
          {/*
            上游写的是 `class="full-bg animated animation-8000" data-sec="zoomCycle" data-time="0"`
            —— **没有 data-animate**：进屏立刻可见，然后才开始 8 秒的缓慢推近（zoomCycle 当退场用）。
            之前把 zoomCycle 当入场，而它前 5% 是 opacity:0，于是进屏三秒内背景是透明的
            （截图里整块空白）。noEnter 就是用来表达这种「无入场」的。
          */}
          <Anim
            className="full-bg"
            slot={1}
            noEnter
            name="zoomCycle"
            dur="8s"
            sec="zoomCycle"
            sectime={0}
            style={{ backgroundImage: `url(${slotPhoto(1, '/photo/1.jpg')})`, width: '100%', height: '100%' }}
          />
          <Anim
            className="full-bg"
            slot={2}
            name="myzoomIn"
            dur="2s"
            delay="12.5s"
            style={{
              backgroundImage: `url(${slotPhoto(2, '/photo/2.jpg')})`,
              width: '100%',
              height: '100%',
              position: 'absolute',
              top: 0,
              left: 0,
            }}
          />
          {/* 上游是两个叠在一起的框：先 rotateIn 转进来一个，再转进来一个并 pulse 呼吸 */}
          <Anim className="text-frame" name="rotateIn" dur="1s" delay="0.5s" />
          <Anim className="text-frame" name="rotateIn" dur="1s" delay="1.2s" sec="pulseing" sectime={1200} />
        </div>

        <div className="ele-wrap">
          <Anim
            name="bounceInDown"
            dur="0.5s"
            delay="0.5s"
            sec="zoomOut"
            sectime={700}
            style={{ position: 'absolute', top: '40%', width: '100%', textAlign: 'center' }}
          >
            <h4>准备</h4>
          </Anim>
          {/*
            ★ 入场方向要跟站位一致：左边这句从**左**边进（bounceInLeft）、右边这句从**右**边进。
            原来写反了（左边 bounceInRight、右边 bounceInLeft），两句都从屏幕另一端斜穿整屏
            飞到自己位置，中途在正中相遇 —— 实测 1.85s 两行完全叠在一起（各 48% 交叠）。
            改成「各从自己那侧进场」后不再穿行，观感也更像「两边一起冒出来」。
          */}
          <Anim
            name="bounceInLeft"
            dur="0.5s"
            delay="1.5s"
            sec="bounceOutUp"
            sectime={500}
            style={{ position: 'absolute', top: '40%', left: '15%' }}
          >
            <h4>准备</h4>
          </Anim>
          <Anim
            name="bounceInRight"
            dur="0.5s"
            delay="1.5s"
            sec="bounceOutDown"
            sectime={500}
            style={{ position: 'absolute', top: '40%', right: '15%' }}
          >
            <h4>好了吗</h4>
          </Anim>
          <Anim
            name="bounceInDown"
            dur="0.5s"
            delay="2.5s"
            sec="rotateOutDownLeft"
            sectime={500}
            style={{ position: 'absolute', top: '40%', width: '100%', textAlign: 'center' }}
          >
            <h4>这</h4>
            <h4 style={{ marginTop: '10%' }}>是一个</h4>
          </Anim>
          {/*
            退场用 zoomOut（原地缩小淡出）而不是 zoomOutDown：后者是「边缩边往下掉
            2000px」，会从 20% 一路掉穿 30% 的「婚礼」——实测 3.95s 那一帧两行压在一起
            （「❤️甜蜜的❤️」还剩 0.89 不透明度）。原地淡出既没有穿行，收得也更干净。
          */}
          <Anim
            name="swingIn"
            dur="0.5s"
            delay="3s"
            sec="zoomOut"
            sectime={500}
            style={{ position: 'absolute', top: '20%', width: '100%', textAlign: 'center' }}
          >
            <h4>❤️甜蜜的❤️</h4>
          </Anim>
          <Anim
            name="swingIn"
            dur="0.5s"
            delay="3.5s"
            sec="fadeOutUpBig"
            sectime={500}
            style={{ position: 'absolute', top: '30%', width: '100%', textAlign: 'center' }}
          >
            <h4>婚礼</h4>
          </Anim>
          <Anim
            name="swingIn"
            dur="0.5s"
            delay="3.5s"
            sec="fadeOutDownBig"
            sectime={500}
            style={{ position: 'absolute', top: '40%', width: '100%', textAlign: 'center' }}
          >
            <h4>邀请函</h4>
          </Anim>
          <Anim
            name="fadeInUp"
            dur="0.5s"
            delay="4s"
            sec="fadeOutUp"
            sectime={500}
            style={{ position: 'absolute', top: '35%', width: '100%', textAlign: 'center' }}
          >
            <h4>各位</h4>
          </Anim>

          {RELATIVES.map((r, i) => (
            <Anim
              key={r.label}
              name="myzoomIn"
              dur="0.5s"
              delay={`${(KIN_START_TIME + i * 200) / 1000}s`}
              sec="zoomOut"
              sectime={KIN_START_SECTIME - i * 200}
              style={{ position: 'absolute', top: r.top, left: r.left, right: r.right, textAlign: 'center' }}
            >
              <h4>{r.label}</h4>
            </Anim>
          ))}

          <Anim
            name="bounceInDown"
            dur="0.6s"
            delay="8s"
            sec="zoomOut"
            sectime={1500}
            style={{ position: 'absolute', top: '30%', width: '100%', textAlign: 'center' }}
          >
            <h4>
              诚
              <br />
              挚
            </h4>
          </Anim>
          <Anim
            name="bounceInUp"
            dur="0.6s"
            delay="8.5s"
            sec="zoomOut"
            sectime={1000}
            style={{ position: 'absolute', top: '45%', width: '100%', textAlign: 'center' }}
          >
            <h4>
              邀
              <br />
              请
            </h4>
          </Anim>
          <Anim
            name="zoomInLeft"
            dur="0.6s"
            delay="9.5s"
            sec="slideOutUp"
            sectime={1100}
            style={{ position: 'absolute', top: '30%', width: '100%', textAlign: 'center' }}
          >
            <h4>您</h4>
          </Anim>
          <Anim
            name="zoomInLeft"
            dur="0.6s"
            delay="10s"
            sec="slideOutDown"
            sectime={600}
            style={{ position: 'absolute', top: '45%', width: '100%', textAlign: 'center' }}
          >
            <h4>携家人</h4>
          </Anim>
          <Anim
            name="bounceInUp"
            dur="0.5s"
            delay="11s"
            sec="zoomOutDown"
            sectime={600}
            style={{
              position: 'absolute',
              top: '20%',
              width: '100%',
              textAlign: 'center',
              letterSpacing: '3px',
              lineHeight: '40px',
            }}
          >
            <h3>
              参加
              <br />
              我们的婚礼
            </h3>
          </Anim>
          <Anim
            name="bounceInDown"
            dur="1s"
            delay="12.5s"
            style={{ position: 'absolute', top: '28%', width: '100%', textAlign: 'center' }}
          >
            {/*
              ★ 字号/字重写在 h2 自己身上，不能写在外层 Anim 上：
              参考是 `<h2 style="...; font-size:32px; font-weight:500">`，而 h2 默认字号是 1.5em。
              写在外层（父级 32px）会让 h2 的 1.5em 再乘一次 → 实际 48px（实测），日期那块大了一圈。
            */}
            <h2 style={{ fontSize: '32px', fontWeight: 500 }}>
              ❤️{dateShort}❤️
              <br />
              {lunarText}
              <br />
              我
              <br />
              们
              <br />
              结
              <br />
              婚
              <br />
              啦
              <br />
              👩‍❤️‍👨
            </h2>
          </Anim>
        </div>
      </AnimScope>
    </section>
  );
}
