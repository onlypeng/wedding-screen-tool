'use client';

import { useEffect, useRef } from 'react';

/**
 * 樱花飘落：**逐帧受力积分**的仿真，不是一条预烘焙的 CSS 关键帧。
 *
 * <p>为什么不再用 CSS：CSS 只能用「一条固定形状的关键帧 × 每颗粒子不同的时长」。
 * 结果是所有花瓣走**同一条曲线**，只是快慢不同 —— 屏幕上看到的就是「整齐地左一下右一下」。
 * 真实花瓣不是这样落的：它会被重力加速、被空气阻力拖住、被自身涡流掀起侧滑、
 * 翻面时迎风面积骤变（于是突然掉一段）、遇阵风整片被推着走。
 * 这些**互相耦合**，所以只能积分，不能摆参数。
 *
 * <p>运动方程（每个花瓣各一套系数）：
 * <pre>
 *   a_x = wind(t + lag) + flutter·sin(φ) − v_x · drag
 *   a_y = g · (1 − bob · max(0, cos(ψ))) − v_y · drag
 * </pre>
 * <ul>
 *   <li><b>drag 线性阻力</b>：让速度收敛到**各自的终端速度**（小花瓣轻、飘得慢；大花瓣落得快），
 *       而不是一直加速；</li>
 *   <li><b>flutter</b>：花瓣形状不对称，下落时两侧涡脱落不均，产生交变侧向力 —— 这是「飘」的
 *       物理来源。振幅逐颗随机（含接近 0 的：总有几片几乎笔直落下，`wobbleAmp ≈ 0`）；</li>
 *   <li><b>bob</b>：周期性**减小重力**（迎风面托起），于是下落速度时快时慢，会有「顿一下」；</li>
 *   <li><b>wind</b>：三条**互不通约**周期的正弦叠加（0.17 / 0.43 / 0.91 Hz 量级），
 *       于是风永远不重复；每颗花瓣带不同 `lag`，整片看起来是「阵风扫过」而不是齐步走。</li>
 * </ul>
 *
 * <p>翻面（tumble）用 `scaleX = cos(tumble)` 模拟绕竖轴转动：侧面时投影变窄、随之变暗，
 * 越过 90° 后是背面（镜像）—— 真人眼里就是「一片花瓣翻了个身」。曾经的 CSS 版
 * 绕平面转 360°，180° 时侧立成一条线、等于消失，这里不会。
 *
 * <p>三层景深（远/中/近）各带尺寸、速度、透明度、模糊，粒子表在初始化时按 depth 排序，
 * 远的先画。**远端用预模糊精灵**而不是每帧 `ctx.filter`（后者在大屏上会掉帧）。
 *
 * <p>验证钩子：页面在加载前注入 `window.__SAKURA_DEBUG__ = true` 时，会把前
 * {@link TRACE_PETALS} 片花瓣的逐帧轨迹记到 `window.__SAKURA_TRACE__`，
 * 供 `scripts/verify-sakura-physics.mjs` 断言「竖向为主 / 速度有起伏 / 确实在翻面」。
 */

/** 参考屏高（px）：所有速度、尺寸都按 `实际高 / 1080` 缩放，保证 1080p 与 4K 观感一致 */
const REF_HEIGHT = 1080;

/**
 * 线性阻力系数（1/s）：终端速度 = 重力加速度 / drag，时间常数 τ = 1/drag。
 *
 * <p>这个数决定「迎风托举」能不能体现在速度上：τ=0.87s（drag 1.15）时，托举周期
 * 只有 1~2.6s，速度**跟不上**力的变化，实测速度起伏只有 1.3 倍 —— 仍然像个匀速下落。
 * 提到 2.2（τ=0.45s）后速度能跟着力走，起伏到 1.8~2.4 倍，「一顿一顿」看得出来。
 * 重力随之等比放大（g = 终端速度 × drag），所以终端速度不变、只改了「响应快慢」。
 */
const DRAG = 2.2;

/** 精灵长边（px）：预渲染一次，之后只做缩放绘制。取 96 是为了 4K 上放大也不糊 */
const SPRITE = 96;

/**
 * 精灵的高宽比（高/宽）。
 *
 * <p>真实樱花瓣是**横宽**的（宽 ≈ 1.25 倍高），这里按 0.78 画 —— 横宽 + 尖端缺口
 * 是「一眼认出是樱花瓣」的两个形状特征，缺一个就退回「粉色圆点」。
 */
const PETAL_RATIO = 0.78;

/**
 * 调试时逐帧记录的瓣数。
 *
 * <p>6 片不够：验收要判「速度有起伏」，6 片的 P90/P10 中位数会被随机抽到的低速片拉低
 * （实测同一份代码 petals 中位 2.4、sakuraLight 中位 1.26 —— 差别只在抽到谁）。
 * 12 片的中位数稳定得多，样本量翻倍仍然可以忽略。
 */
const TRACE_PETALS = 12;

/** 轨迹采样上限（条）：12 片 × 60fps × 8s ≈ 5800，多留一倍余量 */
const TRACE_CAP = 14000;

interface Petal {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 长边（px） */
  size: number;
  /** 景深 0（远）~ 1（近） */
  depth: number;
  color: string;
  alpha: number;
  /** 平面自转（rad）与角速度 */
  spin: number;
  spinVel: number;
  /** 绕竖轴翻面（rad）与角速度 */
  tumble: number;
  tumbleVel: number;
  /** 涡流侧向力：相位 / 角频率（rad/s） / 加速度振幅（px/s²） */
  flutterPhase: number;
  flutterFreq: number;
  flutterAmp: number;
  /** 迎风托举：相位 / 角频率 / 托举强度（占重力比例） */
  bobPhase: number;
  bobFreq: number;
  bobAmp: number;
  /** 终端速度对应的重力加速度（px/s²）＝ 终端速度 × DRAG */
  gravity: number;
  /** 风场相位滞后（s）：让同屏花瓣对同一阵风的反应错开 */
  windLag: number;
}

/** 调试窗口上的字段（默认都不写，现场零成本） */
interface SakuraDebugWindow extends Window {
  __SAKURA_DEBUG__?: boolean;
  /**
   * 定格（测试用）：为真时只重绘、不推进时间。
   *
   * <p>为什么需要：canvas 里的花瓣没有 DOM 可查，验收脚本想「把某一片花瓣的位置标出来
   * 再裁一张放大图」就必须先定格 —— 否则脚本读到坐标、注入标记、再截图这几百毫秒里
   * 花瓣已经又落下十几像素，标记框和花瓣永远对不上（第一版就被这个骗了半天）。
   */
  __SAKURA_FREEZE__?: boolean;
  __SAKURA_TRACE__?: Array<{ id: number; t: number; x: number; y: number; tumble: number; vy: number }>;
  __SAKURA_INFO__?: Record<string, unknown>;
}

const TAU = Math.PI * 2;

/** 区间随机 */
function rnd(a: number, b: number): number {
  return a + Math.random() * (b - a);
}

/** 颜色按比例向白靠拢（k=0 原色，k=1 纯白）：花瓣根部透光发白用 */
function lighten(hex: string, k: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = Number.parseInt(m[1], 16);
  const mix = (c: number) => Math.round(c + (255 - c) * k);
  return `rgb(${mix((n >> 16) & 255)}, ${mix((n >> 8) & 255)}, ${mix(n & 255)})`;
}

/** 颜色按比例压暗（用于花瓣边缘：外缘更深，才有「厚度」） */
function shade(hex: string, k: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = Number.parseInt(m[1], 16);
  const r = Math.round(((n >> 16) & 255) * k);
  const g = Math.round(((n >> 8) & 255) * k);
  const b = Math.round((n & 255) * k);
  return `rgb(${r}, ${g}, ${b})`;
}

/** 精灵缓存：同一「颜色 × 模糊」只画一次（每帧都建渐变会明显掉帧） */
const spriteCache = new Map<string, HTMLCanvasElement>();

/**
 * 画一枚花瓣精灵。
 *
 * <p>形状：基部（花柄）收窄 → 两侧外扩 → 尖端带一个**缺口**。缺口是樱花区别于
 * 桃花/梅花的标志，也是「不是圆点」的关键细节；`border-radius` 拼不出这个形状，
 * 所以这里用贝塞尔画路径、预渲染成位图。
 *
 * <p>@param blur 预模糊半径（远景层用）：画一次即固化，运行时不再调 `ctx.filter`
 */
function petalSprite(color: string, blur: number): HTMLCanvasElement {
  const key = `${color}|${blur}`;
  const hit = spriteCache.get(key);
  if (hit) return hit;

  const canvas = document.createElement('canvas');
  canvas.width = SPRITE;
  canvas.height = Math.round(SPRITE * PETAL_RATIO);
  const g = canvas.getContext('2d');
  if (!g) return canvas;
  const w = canvas.width;
  const h = canvas.height;
  if (blur > 0) g.filter = `blur(${blur}px)`;

  // 形状（归一化后按 w/h 铺开）：
  //   ① 花柄收窄（基部只占中间一小段）—— 花瓣不是椭圆，它有个「把」；
  //   ② 两侧鼓到最宽再收尖；
  //   ③ 尖端有**缺口**（樱花区别于桃花/梅花的标志）。
  const shape = () => {
    g.beginPath();
    g.moveTo(w * 0.5, h);
    g.bezierCurveTo(w * 0.99, h * 0.86, w * 1.0, h * 0.3, w * 0.76, h * 0.02);
    g.quadraticCurveTo(w * 0.62, h * 0.2, w * 0.5, h * 0.2);
    g.quadraticCurveTo(w * 0.38, h * 0.2, w * 0.24, h * 0.02);
    g.bezierCurveTo(w * 0.0, h * 0.3, w * 0.01, h * 0.86, w * 0.5, h);
    g.closePath();
  };

  // 先描一圈同色暗边：深底上「边缘」比内部细节更能说明形状（20px 时内部纹理全部糊掉）
  shape();
  g.lineJoin = 'round';
  g.lineWidth = 3.5;
  g.strokeStyle = shade(color, 0.42);
  g.stroke();

  /*
   * 根部偏白、外缘压深：模拟薄花瓣的透光与厚度。
   *
   * ★ 三个停点**必须都不透明**。上一版第一档写的是 `rgba(255,255,255,0.5)`，
   * 于是整枚花瓣的中心只有 50% alpha，再乘上逐片 globalAlpha(≈0.6) 只剩 30% ——
   * 合成到深底上就是「脏灰」而不是粉色（截图确认）。要「透光」应该用**颜色变浅**
   * 表达，不是用透明度。
   */
  const grad = g.createRadialGradient(w * 0.5, h * 0.8, 0, w * 0.5, h * 0.45, h);
  grad.addColorStop(0, lighten(color, 0.26));
  grad.addColorStop(0.24, color);
  grad.addColorStop(0.86, color);
  grad.addColorStop(1, shade(color, 0.56));
  shape();
  g.fillStyle = grad;
  g.fill();

  spriteCache.set(key, canvas);
  return canvas;
}

/**
 * 风场：三条互不通约周期的正弦叠加。
 *
 * <p>周期分别约 37s / 15s / 7s，最小公倍数大到「一场婚礼看不完一轮」，
 * 所以画面不会出现「每隔几秒重来一次」的规律感。返回的是**侧向加速度**（px/s²）。
 */
function windAt(t: number): number {
  return 26 * Math.sin(t * 0.17) + 14 * Math.sin(t * 0.43 + 1.7) + 7 * Math.sin(t * 0.91 + 3.9);
}

/** 生成一片花瓣（`respawn=true` 时只重摆位置，保留个体参数） */
function spawn(w: number, h: number, colors: readonly string[], light: boolean, reuse?: Petal): Petal {
  /*
   * 缩放**只放大不缩小**：`h/1080` 被夹到 [1, 1.9]。
   * 小窗口（900 高）按比例缩会让花瓣掉到 7~9px —— 那个尺寸在屏幕上只是一粒粉色噪点，
   * 形状（含尖端缺口）全丢，又回到「白点」的老问题。4K 上则必须放大，否则像灰尘。
   */
  const scale = Math.min(1.9, Math.max(1, h / REF_HEIGHT));
  const sizeScale = light ? 0.8 : 1;
  if (reuse) {
    reuse.x = rnd(-40, w + 40);
    reuse.y = -rnd(20, h * 0.5);
    reuse.vx = 0;
    reuse.vy = 0;
    return reuse;
  }
  // 景深：远端更小更淡更慢，近端更大更亮更快 —— 平面感就来自「所有花瓣同一尺寸同一速度」
  const depth = Math.random();
  // 14~27px：单枚花瓣的轮廓（含缺口）在这个量级才读得出来，再小就退化成圆点
  const size = rnd(14, 27) * scale * sizeScale * (0.82 + 0.42 * depth);
  /*
   * 终端速度 42~95px/s（1080p）：横穿一屏约 14~26 秒（托举会再吃掉约两成，见 stepPetal）。
   *
   * <p>上一版是 80~170，实测「落得太赶」——樱花在婚礼大屏上是**氛围底片**，不是雨：
   * 一屏花十几秒才落完，视线才不会被拽着往下走。数值区间保持 1:2.3 的宽比例，
   * 让「慢瓣 / 快瓣」的差异仍然看得出来。
   */
  const terminal = rnd(42, 95) * scale * (0.78 + 0.5 * depth);
  return {
    x: rnd(0, w),
    // 首帧就铺满整屏：否则开场是一片空屏、要等十几秒才「落满」
    y: rnd(-h * 0.15, h),
    vx: 0,
    vy: 0,
    size,
    depth,
    color: colors[Math.floor(Math.random() * colors.length) % colors.length],
    // 透明度下限不能再低：深底上 0.4 出头会让粉色压成灰，形状和颜色一起丢
    alpha: light ? rnd(0.62, 0.92) : rnd(0.6, 0.85) + depth * 0.15,
    spin: rnd(0, TAU),
    spinVel: rnd(-0.5, 0.5),
    tumble: rnd(0, TAU),
    tumbleVel: rnd(0.4, 1.5) * (Math.random() < 0.5 ? -1 : 1),
    flutterPhase: rnd(0, TAU),
    flutterFreq: rnd(0.45, 1.5),
    /*
     * 振幅给到接近 0：真实世界里总有几片几乎笔直落下。
     * 全部都给大振幅，反而又变成「集体摇摆」—— 现在这个区间里约 1/5 的花瓣
     * 几乎不横摆，它们的存在让画面的「合唱感」散掉。
     */
    flutterAmp: rnd(0, 240),
    bobPhase: rnd(0, TAU),
    bobFreq: rnd(0.38, 1.05),
    bobAmp: rnd(0.2, 0.95),
    gravity: terminal * DRAG,
    windLag: rnd(0, 9),
  };
}

interface SakuraBackgroundProps {
  /** 色板（来自 BG_PRESETS，与 `--bgfx-glow` 同源） */
  colors: readonly string[];
  /** 花瓣数量 */
  count: number;
  /** 亮界面（浅樱日光）：花瓣更小、更透 */
  light?: boolean;
  /** 全屏静效：停在当前帧（不是清空） */
  paused?: boolean;
}

export default function SakuraBackground({ colors, count, light = false, paused = false }: SakuraBackgroundProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return undefined;

    let width = 0;
    let height = 0;
    let petals: Petal[] = [];

    const layout = (initial: boolean) => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const nextW = canvas.clientWidth || window.innerWidth;
      const nextH = canvas.clientHeight || window.innerHeight;
      const oldW = width;
      const oldH = height;
      width = nextW;
      height = nextH;
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (initial || petals.length === 0) {
        petals = Array.from({ length: count }, () => spawn(width, height, colors, light));
        // 远的先画：同一帧内靠「画的顺序」表达前后，不需要额外排序每帧
        petals.sort((a, b) => a.depth - b.depth);
        return;
      }
      // 窗口变化：按比例挪位置、按新高缩放尺寸与速度，不重建（重建会整屏闪一下）
      const kx = width / oldW;
      const ky = height / oldH;
      const kSize = ky;
      petals.forEach((p) => {
        p.x *= kx;
        p.y *= ky;
        p.size *= kSize;
        p.gravity *= kSize;
      });
    };

    /**
     * 单片花瓣走一步（dt 秒）。
     *
     * <p>抽成函数是为了**预热**：首帧如果直接用「随机撒点 + 速度 0」的初始态，
     * 上屏看到的是「一整块正在下坠的方块」—— 顶部先空掉，十几秒后才被补满
     * （现场打开大屏的第一眼就是半屏空）。初始化时先空跑几秒仿真，画面一开始
     * 就是稳定态的密度。
     */
    const stepPetal = (p: Petal, dt: number, t: number): Petal => {
      const wind = windAt(t + p.windLag);
      const flutter = Math.sin(p.flutterPhase) * p.flutterAmp;
      /*
       * 迎风托举：`cos` 的正半周托举、负半周照常落。
       *
       * <p>指数 <1 把圆顶**压平**（不是磨尖）：真花瓣在托举相里是「挂着不动一小会儿」，
       * 而不是匀速抖动一下。压平后托举持续的时间变长，速度才真的能掉到接近 0
       * 再骤然加速 —— 指数取 1.6（尖顶）时实测速度起伏只有 1.3 倍，看着仍像匀速下落。
       */
      const bob = Math.pow(Math.max(0, Math.cos(p.bobPhase)), 0.62);
      const ax = wind + flutter - p.vx * DRAG;
      const ay = p.gravity * (1 - p.bobAmp * bob) - p.vy * DRAG;

      p.vx += ax * dt;
      p.vy += ay * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      p.flutterPhase += p.flutterFreq * TAU * dt;
      p.bobPhase += p.bobFreq * TAU * dt;
      p.spin += p.spinVel * dt;
      p.tumble += p.tumbleVel * dt;

      // 横向出界即从另一侧回来：与「被风吹走」观感一致，也不会在边缘堆成一排
      const pad = p.size * 2;
      if (p.x < -pad) p.x = width + pad;
      else if (p.x > width + pad) p.x = -pad;

      if (p.y - p.size > height) return spawn(width, height, colors, light, p);
      return p;
    };

    layout(true);

    // 预热 6 秒（360 步 × 64 片，初始化开销可忽略）
    let warm = 0;
    for (let i = 0; i < 360; i += 1) {
      warm += 1 / 60;
      for (let k = 0; k < petals.length; k += 1) petals[k] = stepPetal(petals[k], 1 / 60, warm);
    }

    const debugWindow = window as SakuraDebugWindow;

    const draw = (dt: number, elapsed: number) => {
      ctx.clearRect(0, 0, width, height);
      const trace = debugWindow.__SAKURA_DEBUG__ ? (debugWindow.__SAKURA_TRACE__ ??= []) : null;

      for (let i = 0; i < petals.length; i += 1) {
        if (dt > 0 && !debugWindow.__SAKURA_FREEZE__) petals[i] = stepPetal(petals[i], dt, elapsed);
        const p = petals[i];

        if (trace && i < TRACE_PETALS && trace.length < TRACE_CAP) {
          trace.push({ id: i, t: Math.round(elapsed * 1000) / 1000, x: p.x, y: p.y, tumble: p.tumble, vy: p.vy });
        }

        const sprite = petalSprite(p.color, p.depth < 0.34 ? 2.2 : 0);
        const w = p.size;
        const h = p.size * PETAL_RATIO;
        const flip = Math.cos(p.tumble);
        /*
         * 侧立时投影面积趋近 0。真花瓣是**有弧度的杯状**，永远不会薄成一条线，
         * 所以留 30% 最小投影 —— 既保住了「翻身」的观感，又不会让屏幕上一大片
         * 花瓣在某一瞬集体消失（第一版夹到 0.04，截图里满屏细线）。
         */
        const sx = Math.sign(flip || 1) * (0.38 + 0.62 * Math.abs(flip));
        // 翻面时顺带一点纵向压缩，模拟斜看时的透视
        const sy = 1 + 0.12 * Math.sin(p.tumble * 2);

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.spin);
        ctx.scale(sx, sy);
        // 侧面朝观众时受光面积小 → 略暗，翻过来才亮（下限不能太低，否则像消失了）
        ctx.globalAlpha = p.alpha * (0.6 + 0.4 * Math.abs(flip));
        ctx.drawImage(sprite, -w / 2, -h / 2, w, h);
        ctx.restore();
      }
      ctx.globalAlpha = 1;

      if (debugWindow.__SAKURA_DEBUG__) {
        /*
         * 全量导出个体参数（64 个数字，成本可忽略）：验收要断言「个体差异」——
         * 只看 6 片轨迹的话，「有没有几乎笔直落下的」这类判断会时红时绿（随机抽到谁的问题），
         * 而参数分布是确定的，能稳定判。
         */
        debugWindow.__SAKURA_INFO__ = {
          count: petals.length,
          widths: petals.map((p) => Math.round(p.size * 10) / 10),
          speeds: petals.map((p) => Math.round(p.vy * 10) / 10),
          amps: petals.map((p) => Math.round(p.flutterAmp)),
        };
      }
    };

    // 暂停语义与星光背景一致：**先画一帧**再决定是否循环（暂停 = 停在那一帧）
    let elapsed = 0;
    let last = performance.now();
    let raf = 0;
    const frame = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      elapsed += dt;
      draw(dt, elapsed);
      raf = requestAnimationFrame(frame);
    };
    draw(0, 0);
    if (!paused) raf = requestAnimationFrame(frame);

    const onResize = () => layout(false);
    window.addEventListener('resize', onResize);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      // 调试数组由验收脚本自己清，这里不主动写 window：
      // React 严格模式下 effect 会跑两遍，写/清交错反而把数据弄丢。
    };
  }, [colors, count, light, paused]);

  return <canvas ref={canvasRef} className="sakura-canvas" data-engine="sakura-physics" aria-hidden="true" />;
}
