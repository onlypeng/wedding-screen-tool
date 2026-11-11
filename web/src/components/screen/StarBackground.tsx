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
 *   <li><b>流星</b>：2026-11-07 调过两轮 —— 现在是「5~12s 一颗、同屏最多 4 颗，只朝左上→右下，
 *       多条出现时时间与横向位置都会错开」（细节见 {@link METEOR_GAP} 那段注释）。</li>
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

/**
 * 流星（2026-11-07 第二次调，用户「不要出现的太勤、不要从右往左飞、多条要错开」）。
 *
 * <p>上一版为了「多几个」把间隔压到 1.6~5s、同屏 5 颗、还带 22% 反向（从右往左划），
 * 现场反馈太密、而且反向那几颗看着像「倒放」。现在：
 * <ul>
 *   <li><b>频率</b>：间隔 5~12s（约 8.5s 一颗，再加 18% 跟星 ⇒ 约 8 颗/分钟），同屏最多 4 颗；</li>
 *   <li><b>方向</b>：只有「左上 → 右下」一个走向（25°~62°，vx 恒为正），不再有反向；</li>
 *   <li><b>错开</b>：不再有「瞬间同时来两颗」。偶尔（18%）会有一颗**跟星**，但它要
 *       晚 0.35~0.95s 才出现，并且横向离前一颗至少 25% 屏宽；随时有流星在场时，
 *       新的一颗也会在 8 个候选位置里挑「离现有流星最远」的那个（至少 16% 屏宽）。</li>
 * </ul>
 * 长度 / 粗细 / 颜色 / 速度仍逐颗随机，观感不会变成「同一颗重复播放」。
 *
 * <p>上限仍卡在 {@link METEOR_MAX}：每颗都要画一条渐变尾迹，太多会让 4K 大屏掉帧。
 */
const METEOR_MAX = 4;
const METEOR_GAP = [5, 12] as const;
/** 划完耗时区间（秒）：越快越"利落"，慢的显"飘"，混着来才自然 */
const METEOR_LIFE = [0.9, 1.7] as const;
/** 「跟星」概率与延迟区间（秒）—— 宁可慢一点出现，也不要两颗糊在同一片天区 */
const METEOR_FOLLOW_RATE = 0.18;
const METEOR_FOLLOW_DELAY = [0.35, 0.95] as const;
/** 同屏两颗流星的最小横向间距（占屏宽）：跟星 25%、随机 16% */
const METEOR_FOLLOW_GAP_X = 0.25;
const METEOR_NEAR_GAP_X = 0.16;

/**
 * 流星色板（比星点更彩一点）。
 *
 * <p>星点刻意收在冷白/冰蓝/香槟三系里保持夜空质感；流星是"事件"，彩色一点反而好看：
 * 白 / 冰蓝 / 樱粉 / 香槟金 / 薄荷 / 淡紫。
 */
const METEOR_TINTS: readonly string[] = [
  '#ffffff', '#cfe3ff', '#ffd7e8', '#fff0cc', '#d6fff2', '#e6dcff',
];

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

/**
 * 调试用的「流星出生记录」。
 *
 * <p>只有页面在加载前注入 `window.__STAR_DEBUG__ = true` 时才会记录（生产/现场零成本）：
 * 流星是 canvas 里随手画的一笔，没有 DOM 可查，验收脚本想断言「频率 / 方向 / 错开」
 * 就只能靠这份记录。见 `web/scripts/verify-star-meteors.mjs`。
 */
interface StarDebugWindow extends Window {
  __STAR_DEBUG__?: boolean;
  __STAR_SPAWNS__?: Array<{ t: number; x: number; vx: number; deg: number; life: number }>;
}

interface Meteor {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  /** 这次划完用多久（秒）—— 每颗不同，才有快有慢 */
  life: number;
  /** 尾迹长度 / 线宽 / 头部半径：逐颗随机 */
  len: number;
  width: number;
  head: number;
  /** 色值（直接给 canvas 用，不是精灵下标） */
  tint: string;
}

/** 已生成的辉光精灵（按色值缓存；流星颜色是随机的，不能再用「三个固定色」那一套下标） */
const glowCache = new Map<string, HTMLCanvasElement>();

function glowSprite(tint: string): HTMLCanvasElement {
  const hit = glowCache.get(tint);
  if (hit) return hit;
  const made = makeGlowSprite(tint);
  glowCache.set(tint, made);
  return made;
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

/** 画一道流星：从头部往后拉一条渐变尾迹（粗细、长度、头部大小都吃这颗自己的参数） */
function drawMeteor(ctx: CanvasRenderingContext2D, m: Meteor): void {
  const tint = m.tint;
  const hyp = Math.hypot(m.vx, m.vy) || 1;
  const tailX = m.x - (m.vx / hyp) * m.len;
  const tailY = m.y - (m.vy / hyp) * m.len;
  const grad = ctx.createLinearGradient(m.x, m.y, tailX, tailY);
  grad.addColorStop(0, tint);
  grad.addColorStop(0.35, `${tint}80`);
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.strokeStyle = grad;
  ctx.lineWidth = m.width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(m.x, m.y);
  ctx.lineTo(tailX, tailY);
  ctx.stroke();

  /*
   * 头部亮点：**用预渲染辉光精灵，不再上 shadowBlur**。
   * 同屏最多 5 颗，shadowBlur 会让每帧多 5 次大范围模糊（4K 下很贵）；
   * 精灵是 64px 位图，`drawImage` 成本几乎为零，加色叠合后的观感一样。
   */
  const glow = m.head * 7;
  ctx.drawImage(glowSprite(tint), m.x - glow, m.y - glow, glow * 2, glow * 2);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(m.x, m.y, m.head, 0, Math.PI * 2);
  ctx.fill();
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
    /**
     * 「跟星」队列：晚一点点再出，避免两颗在同一瞬间糊在一起。
     * `avoidX` 是前一颗的起点，用来强制横向错开。
     */
    const followQueue: Array<{ delay: number; avoidX: number }> = [];
    let meteorCountdown = METEOR_GAP[0] + Math.random() * (METEOR_GAP[1] - METEOR_GAP[0]);

    /**
     * 起点横向范围：右侧留 27% 余量。
     *
     * <p>流星朝右下飞，起得越靠右「能飞的路」越短 —— 从 0.86W 起跑的那颗不到 0.4 秒
     * 就撞到右边缘，看着像「闪了一下就没了」。压到 0.73W 以后，最靠右的那颗也还有
     * 约 0.5 秒的行程，尾巴拉得开、观感完整。
     */
    const X_MIN = 0.03;
    const X_SPAN = 0.70;

    /**
     * 生成一颗流星：只朝「左上 → 右下」，长度 / 粗细 / 速度 / 颜色逐颗随机。
     *
     * <p>角度用「与 +x 轴的夹角」表示（0=向右、90°=竖直向下），落 25°~62° ⇒ vx、vy 都为正，
     * 从顶边飞入、朝右下划过。
     * 2026-11-07 用户要求「不要有从右侧飘向左侧」⇒ 反向那一支已删除，不再有负向 vx。
     *
     * @param avoidX 需要避开的横坐标（跟星：前一颗的起点）；null = 只避开同屏现有的
     * @returns 这颗的起点 x（供后续跟星避开），因上限被拒时返回 null
     */
    const spawnMeteor = (avoidX: number | null = null): number | null => {
      if (meteors.length >= METEOR_MAX) return null;
      const life = METEOR_LIFE[0] + Math.random() * (METEOR_LIFE[1] - METEOR_LIFE[0]);
      const deg = 25 + Math.random() * 37;
      const rad = (deg * Math.PI) / 180;
      // 速度按对角线长度算：大屏上同一颗流星要划得够快，小窗上又不至于一闪而过
      const speed = (Math.hypot(width, height) / life) * (0.75 + Math.random() * 0.35);
      const len = 120 + Math.random() * 240;
      /*
       * 选起点：在 8 个候选里挑「离现有流星最远」的那个，命中最小间距就提前收工。
       * 目的是「多条流星出现位置稍微错开」—— 纯随机会出现两颗挨着飞、像一串连体光斑。
       */
      const need = width * (avoidX != null ? METEOR_FOLLOW_GAP_X : METEOR_NEAR_GAP_X);
      const others = meteors.map((m) => m.x);
      if (avoidX != null) others.push(avoidX);
      let x = 0;
      let best = -1;
      for (let i = 0; i < 8; i += 1) {
        const cand = (X_MIN + Math.random() * X_SPAN) * width;
        const score = others.length
          ? Math.min(...others.map((o) => Math.abs(o - cand)))
          : width;
        if (score > best) {
          best = score;
          x = cand;
        }
        if (best >= need) break;
      }
      meteors.push({
        x,
        y: -30 - Math.random() * height * 0.14,
        vx: Math.cos(rad) * speed,
        vy: Math.sin(rad) * speed,
        age: 0,
        life,
        len,
        width: 1.1 + Math.random() * 1.5,
        head: 1.3 + Math.random() * 1.2,
        tint: METEOR_TINTS[Math.floor(Math.random() * METEOR_TINTS.length)],
      });
      // 调试记录（默认不写，见 StarDebugWindow 的说明）
      const dbg = window as StarDebugWindow;
      if (dbg.__STAR_DEBUG__) {
        (dbg.__STAR_SPAWNS__ ??= []).push({
          t: performance.now(),
          x,
          vx: Math.cos(rad) * speed,
          deg,
          life,
        });
      }
      return x;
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
      // ① 跟星队列：到点再出，天然把「两条流星」的时间错开
      for (let i = followQueue.length - 1; i >= 0; i -= 1) {
        followQueue[i].delay -= delta / 1000;
        if (followQueue[i].delay <= 0) {
          const q = followQueue[i];
          followQueue.splice(i, 1);
          spawnMeteor(q.avoidX);
        }
      }
      // ② 常规节拍：到点长出一颗，偶尔再排一颗「跟星」
      meteorCountdown -= delta / 1000;
      if (meteorCountdown <= 0) {
        const x = spawnMeteor();
        if (x != null && Math.random() < METEOR_FOLLOW_RATE) {
          followQueue.push({
            delay: METEOR_FOLLOW_DELAY[0]
              + Math.random() * (METEOR_FOLLOW_DELAY[1] - METEOR_FOLLOW_DELAY[0]),
            avoidX: x,
          });
        }
        meteorCountdown = METEOR_GAP[0] + Math.random() * (METEOR_GAP[1] - METEOR_GAP[0]);
      }
      for (let i = meteors.length - 1; i >= 0; i -= 1) {
        const m = meteors[i];
        m.age += delta / 1000;
        m.x += m.vx * (delta / 1000);
        m.y += m.vy * (delta / 1000);
        const t = m.age / m.life;
        // 淡入很急（12%）、淡出很长：头亮尾虚，才像流星而不是一根亮棍
        ctx.globalAlpha = t < 0.12 ? t / 0.12 : Math.max(0, 1 - (t - 0.12) / 0.88);
        drawMeteor(ctx, m);
        if (t >= 1 || m.x > width + 260 || m.x < -260 || m.y > height + 260) meteors.splice(i, 1);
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
