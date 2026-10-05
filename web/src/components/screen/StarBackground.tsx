'use client';

import { useEffect, useRef } from 'react';

/**
 * 星光背景（canvas）。
 *
 * <h3>这一版为什么重写</h3>
 * 旧版是「300 颗**完全同质**的五角星，半径固定 16px（直径 32px），12 种互不相干的高饱和马卡龙色，
 * 以 180px/s 匀速下落」。问题很具体：
 * <ul>
 *   <li><b>同质</b>：300 颗一样大、一样清 → 读起来是「撒了一把彩色纸屑」，不是夜空；</li>
 *   <li><b>下落太快太整齐</b>：星星以雪的速度同向匀速落，机械感强（星空应该是几乎静止的）；</li>
 *   <li><b>配色打架</b>：粉 + 薄荷 + 草绿 + 亮黄挨在一起，和婚礼现场的质感不搭；</li>
 *   <li><b>没有纵深</b>：没有远近、没有辉光、没有银河。</li>
 * </ul>
 *
 * <h3>这一版的做法（对齐成熟星空/Night Sky 方案）</h3>
 * <ol>
 *   <li><b>景深三层</b>：远（60%，半径 0.5~1.1px、暗、几乎不动）→ 中（30%，1.1~1.9px）→
 *       近（10%，2~3.2px，仍是经典五角星并带自转）。远近的**速度不同**（视差），
 *       一层一层飘过去才有天空的纵深；</li>
 *   <li><b>统一色板</b>：冷白 / 冰蓝 / 香槟三系（婚礼质感），不再是 12 色随机；</li>
 *   <li><b>加色混合 + 精灵图</b>：远/中景用**预渲染的辉光精灵**（离屏 canvas 画一次）配合
 *       `globalCompositeOperation = 'lighter'`，叠出自然的光晕 —— 逐帧只做 drawImage，
 *       比每颗星现算 radialGradient / shadowBlur 便宜得多；</li>
 *   <li><b>银河洗色</b>：3 团极淡的大面积辉光缓慢漂移（同样加色混合），把纯黑打散成夜空；</li>
 *   <li><b>极慢的纵向漂移</b>：远处 0.05、近处 0.22 px/帧 —— 是「星空在缓缓流动」，不是下雪；</li>
 *   <li><b>流星</b>保留（间隔拉到 6~14s，更细更亮），婚礼现场那一下最有气氛。</li>
 * </ol>
 *
 * <p>暂停语义保持不变：`paused` 时**先画一帧**再停 rAF（停在那一帧，而不是清空画布）。
 * 画布本身是透明的，底色交给 CSS（`.stars-canvas` 的深空渐变），
 * 这样 `clearRect` 之后露出的是渐变夜空而不是死黑。
 */

/** 统一色板：冷白 / 冰蓝 / 香槟（三系，不再 12 色随机打架） */
const TINTS: readonly string[] = ['#ffffff', '#dfe9ff', '#fff0d8'];

/** 三层景深：占比 / 半径区间 / 下落速度（px per 60fps 帧）/ 亮度区间 */
const LAYERS = [
  { share: 0.6, r: [0.5, 1.1] as const, speed: 0.05, alpha: [0.28, 0.62] as const, roll: false },
  { share: 0.3, r: [1.1, 1.9] as const, speed: 0.12, alpha: [0.5, 0.85] as const, roll: false },
  { share: 0.1, r: [2.0, 3.2] as const, speed: 0.22, alpha: [0.75, 1] as const, roll: true },
];

const STAR_COUNT = 300;

/** 闪烁：透明度在 [min, 1] 之间按各自相位呼吸（rad/秒 频率区间） */
const TWINKLE_MIN = 0.45;
const TWINKLE_FREQ = [0.35, 1.5] as const;

/** 横向漂移（与下落合成一个很小的倾角，避免垂直下落过于死板） */
const DRIFT_ANGLE_RAD = (10 * Math.PI) / 180;

/** 流星：间隔（秒）/ 划完耗时（秒） */
const METEOR_GAP = [6, 14] as const;
const METEOR_LIFE = 1.15;

interface Star {
  layer: number;
  x: number;
  y: number;
  r: number;
  tint: number;
  alpha: number;
  speed: number;
  roll: number;
  rollSpeed: number;
  vx: number;
  phase: number;
  freq: number;
}

interface Meteor {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  len: number;
  /** 色值（直接给 canvas 用，不是精灵下标） */
  tint: string;
}

/** 预渲染「辉光精灵」：中心亮、边缘柔（加色叠合后就是自然的光晕） */
function makeGlowSprite(tint: string): HTMLCanvasElement {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  if (!g) return c;
  const half = size / 2;
  const grad = g.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, tint);
  grad.addColorStop(0.16, tint);
  grad.addColorStop(0.42, `${tint}66`);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return c;
}

/** 在 (x, y) 处以 rotation 弧度绘制一个半径 radius 的五角星（近景用） */
function drawStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rotation: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < 5; i += 1) {
    const outerAngle = ((i * 2) * Math.PI) / 5 - Math.PI / 2 + rotation;
    ctx.lineTo(x + Math.cos(outerAngle) * radius, y + Math.sin(outerAngle) * radius);
    const innerAngle = ((i * 2 + 1) * Math.PI) / 5 - Math.PI / 2 + rotation;
    ctx.lineTo(x + Math.cos(innerAngle) * radius * 0.42, y + Math.sin(innerAngle) * radius * 0.42);
  }
  ctx.closePath();
  ctx.fill();
}

/** 画一道流星：从头部往后拉一条渐变尾迹 */
function drawMeteor(ctx: CanvasRenderingContext2D, m: Meteor, tint: string): void {
  const hyp = Math.hypot(m.vx, m.vy) || 1;
  const tailX = m.x - (m.vx / hyp) * m.len;
  const tailY = m.y - (m.vy / hyp) * m.len;
  const grad = ctx.createLinearGradient(m.x, m.y, tailX, tailY);
  grad.addColorStop(0, tint);
  grad.addColorStop(0.35, `${tint}80`);
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.strokeStyle = grad;
  ctx.lineWidth = 1.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(m.x, m.y);
  ctx.lineTo(tailX, tailY);
  ctx.stroke();

  // 头部亮点：同屏最多 2 颗，唯一用 shadowBlur 的地方，开销可控
  ctx.save();
  ctx.shadowBlur = 16;
  ctx.shadowColor = tint;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(m.x, m.y, 1.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export default function StarBackground({ paused = false }: { paused?: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;

    const sprites = TINTS.map(makeGlowSprite);

    /** 按景深分层抽样：第 3 层（近景）在层内再分出一小撮用五角星本身 */
    const pickLayer = (): number => {
      let t = Math.random();
      for (let i = 0; i < LAYERS.length; i += 1) {
        if (t < LAYERS[i].share) return i;
        t -= LAYERS[i].share;
      }
      return LAYERS.length - 1;
    };

    const createStar = (spawnInside: boolean): Star => {
      const layer = pickLayer();
      const L = LAYERS[layer];
      return {
        layer,
        x: Math.random() * width,
        y: spawnInside ? Math.random() * height : -8,
        r: L.r[0] + Math.random() * (L.r[1] - L.r[0]),
        tint: Math.floor(Math.random() * TINTS.length),
        alpha: L.alpha[0] + Math.random() * (L.alpha[1] - L.alpha[0]),
        speed: L.speed * (0.8 + Math.random() * 0.4),
        roll: Math.random() * Math.PI * 2,
        rollSpeed: L.roll ? (Math.random() < 0.5 ? -1 : 1) * (0.08 + Math.random() * 0.12) : 0,
        vx: Math.sin(DRIFT_ANGLE_RAD) * L.speed,
        phase: Math.random() * Math.PI * 2,
        freq: TWINKLE_FREQ[0] + Math.random() * (TWINKLE_FREQ[1] - TWINKLE_FREQ[0]),
      };
    };

    const stars: Star[] = Array.from({ length: STAR_COUNT }, () => createStar(true));
    const meteors: Meteor[] = [];
    let meteorCountdown = METEOR_GAP[0] + Math.random() * (METEOR_GAP[1] - METEOR_GAP[0]);

    const spawnMeteor = (): void => {
      if (meteors.length >= 2) return;
      const speed = Math.hypot(width, height) / METEOR_LIFE;
      meteors.push({
        x: Math.random() * width * 0.65,
        y: -24,
        vx: speed * 0.84,
        vy: speed * 0.54,
        age: 0,
        len: 150 + Math.random() * 170,
        tint: TINTS[Math.floor(Math.random() * TINTS.length)],
      });
    };

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    let raf = 0;
    let last = performance.now();

    /** 银河洗色：3 团极淡的大辉光，位置随 elapsed 极慢漂移（加色混合） */
    const drawNebula = (elapsed: number) => {
      const blobs: Array<[number, number, number, string]> = [
        [0.28, 0.34, 0.62, 'rgba(96, 128, 255, 0.16)'],
        [0.74, 0.6, 0.5, 'rgba(255, 168, 210, 0.11)'],
        [0.52, 0.86, 0.46, 'rgba(150, 230, 255, 0.1)'],
      ];
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      blobs.forEach(([bx, by, br, color], i) => {
        const drift = elapsed * 0.006 * (i % 2 ? 1 : -1);
        const cx = (bx + Math.sin(drift + i) * 0.03) * width;
        const cy = (by + Math.cos(drift * 0.8 + i) * 0.025) * height;
        const rad = br * Math.max(width, height) * 0.5;
        const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
        g.addColorStop(0, color);
        g.addColorStop(1, 'rgba(0, 0, 0, 0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
      });
      ctx.restore();
    };

    const draw = (delta: number, elapsed: number) => {
      const k = delta / 16.667; // 以 60fps 为基准的时间缩放

      ctx.clearRect(0, 0, width, height);
      drawNebula(elapsed);

      // 加色叠合：星与银河互相提亮，光晕更自然
      ctx.globalCompositeOperation = 'lighter';

      for (let i = 0; i < stars.length; i += 1) {
        const star = stars[i];
        star.y += star.speed * k;
        star.x += star.vx * k;
        star.roll += star.rollSpeed * k * 0.06;
        if (star.y - 8 > height) {
          stars[i] = createStar(false);
          continue;
        }
        const twinkle =
          TWINKLE_MIN + (1 - TWINKLE_MIN) * (0.5 + 0.5 * Math.sin(elapsed * star.freq + star.phase));
        ctx.globalAlpha = Math.min(1, star.alpha * twinkle);
        if (star.layer === LAYERS.length - 1) {
          // 近景：经典五角星 + 一层柔光垫（用精灵，不再上 shadowBlur）
          const glow = star.r * 4.2;
          ctx.drawImage(sprites[star.tint], star.x - glow, star.y - glow, glow * 2, glow * 2);
          ctx.globalAlpha = Math.min(1, star.alpha * twinkle * 0.95);
          ctx.fillStyle = TINTS[star.tint];
          drawStar(ctx, star.x, star.y, star.r, star.roll);
        } else {
          // 远 / 中景：辉光精灵，尺寸随半径（大气感来自柔边，不是硬点）
          const glow = star.r * 3.4;
          ctx.drawImage(sprites[star.tint], star.x - glow, star.y - glow, glow * 2, glow * 2);
        }
      }
      ctx.globalAlpha = 1;

      // ---- 流星 ----
      meteorCountdown -= delta / 1000;
      if (meteorCountdown <= 0) {
        spawnMeteor();
        meteorCountdown = METEOR_GAP[0] + Math.random() * (METEOR_GAP[1] - METEOR_GAP[0]);
      }
      for (let i = meteors.length - 1; i >= 0; i -= 1) {
        const m = meteors[i];
        m.age += delta / 1000;
        m.x += m.vx * (delta / 1000);
        m.y += m.vy * (delta / 1000);
        const t = m.age / METEOR_LIFE;
        ctx.globalAlpha = t < 0.12 ? t / 0.12 : Math.max(0, 1 - (t - 0.12) / 0.88);
        drawMeteor(ctx, m, m.tint);
        if (t >= 1 || m.x > width + 200 || m.y > height + 200) meteors.splice(i, 1);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    };

    // 暂停语义：**先画一帧**再决定是否起循环（暂停 = 停在那一帧，不是清空）
    let elapsed = 0;
    const frame = (now: number) => {
      const delta = Math.min(now - last, 50);
      last = now;
      elapsed += delta / 1000;
      draw(delta, elapsed);
      raf = requestAnimationFrame(frame);
    };
    draw(0, 0);
    if (!paused) raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, [paused]);

  return <canvas ref={canvasRef} className="stars-canvas" aria-hidden="true" />;
}
