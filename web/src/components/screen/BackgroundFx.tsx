'use client';

/**
 * 大屏动态背景（docs/08 §4.1 / §6.1，SC1-FE-2；docs/10 §3.2 FX-SC-2）。
 *
 * 10 种样式 `none/stars/hearts/petals/bokeh/snow/aurora/fireflies/confetti/bubbles`
 * （未知值一律回落 `stars`，容错优先）：
 *   - `stars`     → 复用既有 {@link StarBackground}（canvas 五角星 + 流星，能力零回退）；
 *   - `none`      → 纯色底（`backgroundColor`）；
 *   - `aurora`    → 极光（非粒子：4 团渐变光雾缓慢漂移，mix-blend-mode: screen）；
 *   - 其余 6 种   → 零新增依赖的 CSS 粒子层。
 *
 * <p>粒子预设**各自独立**参数（数量 / 字符 / 色板 / 方向 / 速度 / 尺寸 / 更新器 / 底色），
 * 逐条对齐参考项目 `frontend/screen/src/components/Background.vue` 的 tsParticles 配置：
 * <pre>
 *   hearts    ❤ Verdana  48  top    2~5     10~26  wobble(12,4)   opacity .35~.85  #1f090f
 *   petals    🌸         48  bottom 0.8~2.2 8~20   rotate(6~20)   wobble(16,5)     #171019
 *   bokeh     circle     32  none   0.15~.55 24~150 opacity 呼吸(.4~1.2)           #14151f
 *   snow      circle    120  bottom 0.6~2.8 1.2~6  wobble(14,2~5) opacity 闪烁(.3~.9) #0e1622
 *   fireflies circle     34  none   0.5~1.4 3~7    呼吸发光 .5~1                    #0a1119
 *   confetti  ribbon     60  bottom 1.0~2.6 8~18   翻转下落       opacity .7~1     #131028
 *   bubbles   glass      40  top    0.5~1.6 10~42  摇摆上浮 + 椭圆变形  .35~.8     #071722
 * </pre>
 *
 * <h3>二期增强：进出屏幕不再「硬闪」</h3>
 * 以前粒子从屏外平移进来、到屏外才消失，边缘处是**瞬间出现 / 瞬间消失**的。
 * 现在主运动关键帧两端加了透明度包络（0 → 1 → 1 → 0），包络用
 * `calc(var(--bgfx-o) * 1)` 乘上每颗粒子各自的静态透明度 —— 远处的粒子本来就更淡，
 * 包络不会把它们一律拉满。
 *
 * <p>关键约束：粒子布点用**确定性常量表**（种子化伪随机，模块加载期一次性展开）——
 * 绝不在 render 里 `Math.random()`，否则 SSR 与客户端首屏不一致会触发 hydration 抖动。
 * 展开后的落地参数（数量 / 尺寸 / 时序 / 摇摆幅度）可被静态快照与 headless 断言。
 */

import type { CSSProperties } from 'react';
import StarBackground from './StarBackground';

/** 合法背景样式（其余值回落 stars） */
export const BACKGROUND_KINDS = [
  'none',
  'stars',
  'hearts',
  'petals',
  'bokeh',
  'snow',
  'aurora',
  'fireflies',
  'confetti',
  'bubbles',
] as const;

export type BackgroundKind = (typeof BACKGROUND_KINDS)[number];

/** 走粒子层的样式（`none` / `stars` / `aurora` 各走独立分支） */
export type ParticleKind = Exclude<BackgroundKind, 'none' | 'stars' | 'aurora'>;

/** 归一化背景样式：未知 / 空值 → `stars`（容错优先，绝不让大屏只剩黑屏） */
export function normalizeBackground(value: string | undefined | null): BackgroundKind {
  const v = (value ?? '').trim();
  return (BACKGROUND_KINDS as readonly string[]).includes(v) ? (v as BackgroundKind) : 'stars';
}

/** 单预设参数集（1:1 对齐参考 tsParticles 配置） */
export interface BgPreset {
  /** 粒子数量 */
  count: number;
  /** 预设底色（切到该预设时同步切换） */
  background: string;
  /**
   * 粒子形状：
   *  - `character` 文字形状（爱心 ❤ 用字符；**花瓣已不走字符**，见 `petal`）
   *  - `petal`     CSS 绘制的樱花花瓣（水滴形轮廓 + 中脉，见 globals.css）
   *  - `circle`    实心圆点
   *  - `ribbon`    细长矩形（彩带）
   *  - `glass`     空心玻璃球（气泡，样式全交给 CSS）
   */
  shape: 'character' | 'petal' | 'circle' | 'ribbon' | 'glass';
  /** character 形状的字符（爱心 / 花瓣） */
  glyph?: string;
  /** character 形状的字体（参考固定 Verdana） */
  font?: string;
  /** 4 色 / 3 色板 */
  colors: readonly string[];
  /** 运动方向：`top` 上浮 / `bottom` 下落 / `none` 悬浮（决定是否用 top% 定位） */
  direction: 'top' | 'bottom' | 'none';
  /**
   * 主运动关键帧名。缺省按 {@link direction} 取 {@link TRAVEL_KEYFRAME}；
   * 需要特殊轨迹的预设（萤火虫游走 / 彩带翻转 / 气泡摇摆）在这里显式指定。
   */
  travel?: string;
  /** 速度区间（参考像素/帧量级，越大越快） */
  speed: readonly [number, number];
  /** 尺寸区间（px） */
  size: readonly [number, number];
  /** 静态透明度区间 */
  opacity: readonly [number, number];
  /** 自转速度区间（仅 petals） */
  rotate?: readonly [number, number];
  /**
   * wobble 更新器（左右摇曳）：distance=幅度(px)，speed=频率。
   * 参考里 hearts/petals 是单值、snow 是区间 `{ min: 2, max: 5 }`，
   * 故此处放宽为 `number | [number, number]`，避免区间被塌缩成单值。
   */
  wobble?: { distance: number; speed: number | readonly [number, number] };
  /** opacity 动画更新器（呼吸 / 闪烁）速度区间 */
  opacityAnim?: readonly [number, number];
  /** 非正方形粒子的高宽比（彩带 1.9 = 细长条） */
  aspect?: number;
}

/**
 * 7 个粒子预设参数表（可静态断言）。数值来自参考项目 `Background.vue`
 * （fireflies / confetti / bubbles 为二期新增，参数按同量级现场调出）。
 */
export const BG_PRESETS: Record<ParticleKind, BgPreset> = {
  hearts: {
    count: 48,
    background: '#1f090f',
    shape: 'character',
    glyph: '❤',
    font: 'Verdana',
    colors: ['#ff6b8f', '#ff8fa3', '#ffd3de', '#e6395c'],
    direction: 'top',
    speed: [2, 5],
    size: [10, 26],
    opacity: [0.35, 0.85],
    wobble: { distance: 12, speed: 4 },
  },
  petals: {
    count: 48,
    background: '#171019',
    shape: 'petal',
    /**
     * `glyph` 仍保留（仅作语义标记 / 兼容旧快照断言），但**不再渲染成文字** ——
     * 花瓣已改成纯 CSS 画的形状（globals.css `.bgfx-petals .bgfx-s`）。
     * 原因：emoji 🌸 在这些环境里被渲染成近灰白贴图（体检「彩色像素占比」仅 0.6%），
     * 且自带五瓣小花外形，缩小后像贴纸而不是花瓣。
     */
    glyph: '🌸',
    font: 'Verdana',
    colors: ['#ffc2d4', '#ffe3ec', '#f8a5c2', '#fff0f5'],
    direction: 'bottom',
    speed: [0.8, 2.2],
    /**
     * 尺寸从 [8, 20] 上调到 [14, 34]。
     * ★ 为什么必须调：花瓣改成 CSS 形状后，辨识度全在「水滴轮廓 + 中脉」——
     * 8~20px 时这些细节不到 3px，屏幕上就是一颗颗小圆点（实测截图确认）。
     * 真实樱花瓣落在镜头前本来就有大有小，14~34px 既看得清形状、
     * 又不会盖住照片（最亮 34px 的软边形状，不是实心块）。
     */
    size: [14, 34],
    opacity: [0.55, 0.95],
    rotate: [6, 20],
    wobble: { distance: 16, speed: 5 },
    /** 花瓣是**长形**的（高 > 宽），1.35 让它一眼是「一枚花瓣」而不是圆点 */
    aspect: 1.35,
  },
  bokeh: {
    count: 32,
    background: '#14151f',
    shape: 'circle',
    colors: ['#ffd9a0', '#fff3d6', '#f7b267', '#c9b6ff'],
    direction: 'none',
    speed: [0.15, 0.55],
    size: [24, 150],
    opacity: [0.1, 0.5],
    opacityAnim: [0.4, 1.2],
  },
  snow: {
    count: 120,
    background: '#0e1622',
    shape: 'circle',
    colors: ['#ffffff', '#eaf4ff', '#dceaff'],
    direction: 'bottom',
    speed: [0.6, 2.8],
    size: [1.2, 6],
    opacity: [0.3, 0.95],
    // 左右摇曳：参考是**区间** { min: 2, max: 5 }（近大远小两层速度），不可塌缩成单值
    wobble: { distance: 14, speed: [2, 5] },
    opacityAnim: [0.3, 0.9],
  },
  // ---- 二期新增 ----
  fireflies: {
    count: 34,
    background: '#0a1119',
    shape: 'circle',
    colors: ['#ffe89a', '#fff6c9', '#c8ffb0', '#b9f0ff'],
    direction: 'none',
    // 屏内缓慢游走（不出屏，因此不需要进出包络）
    travel: 'bgfxFloat',
    speed: [0.5, 1.4],
    size: [3, 7],
    opacity: [0.5, 1],
    opacityAnim: [0.6, 1.6],
  },
  confetti: {
    count: 60,
    background: '#131028',
    shape: 'ribbon',
    aspect: 1.9,
    colors: ['#ff6b8f', '#ffd166', '#6bd6c4', '#c9a7ff', '#fff1f5'],
    direction: 'bottom',
    // 一边翻面一边下落
    travel: 'bgfxFallSpin',
    speed: [1, 2.6],
    size: [8, 18],
    opacity: [0.7, 1],
    opacityAnim: [0.4, 1.1],
  },
  bubbles: {
    count: 40,
    background: '#071722',
    shape: 'glass',
    colors: ['#bfe9ff', '#dff6ff', '#a8d8ff'],
    direction: 'top',
    // 一边上浮一边左右摆
    travel: 'bgfxRiseSway',
    speed: [0.5, 1.6],
    size: [10, 42],
    opacity: [0.35, 0.8],
    wobble: { distance: 10, speed: 3 },
  },
};

/** 每颗粒子的确定性落地参数（写死展开，可快照 / 断言） */
export interface BgParticle {
  /** 水平位置（%） */
  left: number;
  /** 垂直基准位置（%）：仅 `none` 悬浮预设使用（其余预设从屏外进出） */
  top: number;
  /** 尺寸（px；character 为字号） */
  size: number;
  /** 取自色板 */
  color: string;
  /** 静态透明度（0~1） */
  opacity: number;
  /** 起始延迟（s） */
  delay: number;
  /** 水平漂移（vw，可正可负） */
  drift: number;
  /** 主运动时长（s） */
  duration: number;
  /** 摇摆幅度（px） */
  wobblePx: number;
  /** 纹理动画（摇摆 / 自转 / 呼吸 / 闪烁）时长（s） */
  texture: number;
}

/** 朴素确定性 PRNG（mulberry32）：同种子恒定输出，供 SSR / CSR 一致复现 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 数值夹取 */
function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** 线性插值：t∈[0,1] */
function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** 主运动时长基准（**单位：秒**）：`时长 = 基准 / 速度`，速度越小、历时越长 */
const TRAVEL_BASE: Record<ParticleKind, number> = {
  hearts: 20,
  petals: 16,
  bokeh: 4.2,
  snow: 10,
  fireflies: 14,
  confetti: 14,
  bubbles: 12,
};

/**
 * 时长基准（秒）说明：
 *
 * <p>参考 tsParticles 的 `speed` 是「像素/帧」量级，与 CSS `animation-duration` 不同量纲。
 * 这里按**秒**给基准，`时长 = 基准 / 速度`，保证各预设时长区间**互不相同、且区间内逐粒子不同**：
 * <pre>
 *   hearts    20 / [2, 5]       → [4, 10]    s
 *   petals    16 / [0.8, 2.2]   → [7.3, 20]  s
 *   bokeh     4.2 / [0.15,0.55] → [7.6, 28]  s
 *   snow      10 / [0.6, 2.8]   → [3.6, 16.7] s
 *   fireflies 14 / [0.5, 1.4]   → [10, 28]   s
 *   confetti  14 / [1, 2.6]     → [5.4, 14]  s
 *   bubbles   12 / [0.5, 1.6]   → [7.5, 24]  s
 * </pre>
 * 历史缺陷：曾把基准按**毫秒**写、clamp 上限却按**秒**写，`基准/速度` 量级 ≫ 上限 →
 * 全部钳到上限，四预设速度区间在渲染层完全不可区分。改为「秒」后不再饱和。
 */

/** 主运动时长钳制区间（秒）——上下限对各预设均不饱和 */
const DURATION_RANGE: readonly [number, number] = [2.5, 34];

/* ---- 纹理动画基准（秒）：同样 `时长 = 基准 / 速度`，量纲与参考 speed 对齐 ---- */

/** petals 自转：20 / rotate[6,20]        → [1, 3.33] s（区间不塌缩） */
const ROTATE_BASE = 20;
/** hearts/snow 摇摆：12 / wobbleSpeed    → hearts [2.6,3.5] / snow [2.4,6] s */
const WOBBLE_BASE = 12;
/** bokeh 呼吸：3 / opacityAnimSpeed[0.4,1.2] → [2.5, 7.5] s（区间不塌缩） */
const OPACITY_BASE = 3;

/** texture 兜底时长（秒）：各预设均命中各自分支，此处仅作防御性缺省 */
const TEXTURE_FALLBACK = 3;

/**
 * 解析 wobble 速度（逐粒子）：
 *   - 单值（hearts=4）→ 叠加 ±15% 逐粒子抖动，复现 tsParticles 每颗粒子独立
 *     `wobbleAngle` 相位差异，避免 48 颗同步摆动成机械感；
 *   - 区间（snow [2,5]）→ 直接在区间内线性采样。
 */
function wobbleSpeed(speed: number | readonly [number, number], t: number): number {
  return typeof speed === 'number' ? speed * lerp(0.85, 1.15, t) : lerp(speed[0], speed[1], t);
}

/** 每预设独立种子：保证各张表互不相同 */
const SEED: Record<ParticleKind, number> = {
  hearts: 0x51ed2701,
  petals: 0x51ed2702,
  bokeh: 0x51ed2703,
  snow: 0x51ed2704,
  fireflies: 0x51ed2705,
  confetti: 0x51ed2706,
  bubbles: 0x51ed2707,
};

/**
 * 按预设参数 + 种子展开出确定性粒子表。
 *
 * <p>分布全部落在参考区间内（数量 / 尺寸 / 速度 / 透明度），只是因为零依赖
 * 用 CSS 复刻，把 tsParticles 的「速度」映射为 CSS `animation-duration`（速度越大、历时越短）。
 */
function buildParticles(kind: ParticleKind): BgParticle[] {
  const p = BG_PRESETS[kind];
  const rand = mulberry32(SEED[kind]);
  const base = TRAVEL_BASE[kind];
  const out: BgParticle[] = [];
  for (let i = 0; i < p.count; i += 1) {
    const speed = lerp(p.speed[0], p.speed[1], rand());
    const duration = clamp(base / speed, DURATION_RANGE[0], DURATION_RANGE[1]);
    const size = lerp(p.size[0], p.size[1], rand());
    const color = p.colors[Math.floor(rand() * p.colors.length) % p.colors.length];
    const opacity = lerp(p.opacity[0], p.opacity[1], rand());
    // 延迟铺满整个运动周期，避免所有粒子同相位
    const delay = rand() * duration;
    const drift = lerp(-6, 6, rand());
    const wobblePx = p.wobble ? p.wobble.distance * lerp(0.8, 1.2, rand()) : 0;
    // 纹理动画时长（秒）：自转（petals）优先，其次 wobble / opacity 呼吸
    let texture = TEXTURE_FALLBACK;
    if (p.rotate) {
      const rot = lerp(p.rotate[0], p.rotate[1], rand());
      texture = clamp(ROTATE_BASE / rot, 1, 6);
    } else if (p.wobble) {
      texture = clamp(WOBBLE_BASE / wobbleSpeed(p.wobble.speed, rand()), 1.5, 8);
    } else if (p.opacityAnim) {
      const oa = lerp(p.opacityAnim[0], p.opacityAnim[1], rand());
      texture = clamp(OPACITY_BASE / oa, 1.5, 8);
    }
    out.push({
      left: clamp(rand() * 100, 0, 100),
      top: clamp(rand() * 100, 0, 100),
      size: Math.round(size * 10) / 10,
      color,
      opacity: Math.round(opacity * 1000) / 1000,
      delay: Math.round(delay * 100) / 100,
      drift: Math.round(drift * 100) / 100,
      duration: Math.round(duration * 100) / 100,
      wobblePx: Math.round(wobblePx * 10) / 10,
      texture: Math.round(texture * 100) / 100,
    });
  }
  return out;
}

/** 各预设展开后的确定性粒子表（模块加载期一次性生成） */
export const BG_PARTICLES: Record<ParticleKind, BgParticle[]> = {
  hearts: buildParticles('hearts'),
  petals: buildParticles('petals'),
  bokeh: buildParticles('bokeh'),
  snow: buildParticles('snow'),
  fireflies: buildParticles('fireflies'),
  confetti: buildParticles('confetti'),
  bubbles: buildParticles('bubbles'),
};

/** 主运动关键帧名（按方向；预设显式指定 {@link BgPreset.travel} 时以预设为准） */
const TRAVEL_KEYFRAME: Record<BgPreset['direction'], string> = {
  top: 'bgfxRise',
  bottom: 'bgfxFall',
  none: 'bgfxHover',
};

/** 纹理动画关键帧名（按预设能力） */
function textureKeyframe(kind: ParticleKind): string {
  if (kind === 'petals') return 'bgfxSpinWobble';
  if (kind === 'snow') return 'bgfxFlickerWobble';
  if (kind === 'bokeh') return 'bgfxBreathe';
  if (kind === 'fireflies') return 'bgfxGlow';
  if (kind === 'bubbles') return 'bgfxSquish';
  if (kind === 'confetti') return 'bgfxBreathe';
  return 'bgfxWobble';
}

interface BackgroundFxProps {
  /** 背景样式（10 种，见 {@link BACKGROUND_KINDS}） */
  background: string;
  /** 纯色底 / 兜底底色（`none` 时生效） */
  backgroundColor: string;
  /**
   * 暂停粒子（「全屏静效」）—— 整屏视频期间画面已经很满，背景再飘会抢视线。
   * CSS 粒子靠 `animation-play-state`，星光 canvas 直接停 rAF（停在最后一帧，不清空）。
   */
  paused?: boolean;
}

export default function BackgroundFx({ background, backgroundColor, paused = false }: BackgroundFxProps) {
  const kind = normalizeBackground(background);

  if (kind === 'stars') {
    // 既有能力零回退：星光 canvas 原样复用
    return <StarBackground paused={paused} />;
  }

  if (kind === 'none') {
    return (
      <div
        className="bgfx bgfx-none"
        data-bg-kind="none"
        data-bg-color={backgroundColor || '#000000'}
        style={{ backgroundColor: backgroundColor || '#000000' }}
      />
    );
  }

  // 极光：不用粒子，4 团渐变光雾（样式全在 CSS，这里只装配 DOM）
  if (kind === 'aurora') {
    return (
      <div
        className={`bgfx bgfx-aurora${paused ? ' bgfx-paused' : ''}`}
        data-bg-kind="aurora"
        aria-hidden="true"
      >
        {/* 两层不同周期的光帘 + 4 团光雾。
            光帘挂着 `bgfx-paused` 统一由 CSS 冻住，不需要在这里判 paused。

            ★ 两层光帘都是**内外两层结构**：外层（`.aurora-veil1` / `.aurora-veil2`）
            静态背负 `blur + mix-blend-mode: screen`，只栅格化一次即缓存；
            内层 `<i>` 才是真正在动的那层，只改 `transform`（纯合成属性）——
            挪的是「已经画好的整块帘」。
            怎么区分两层？**看谁带 blur、谁动**：
              · 一旦让带 blur 的外层自己动（不论动 transform 还是 background-position），
                元素边界/像素一变，那记全屏模糊 + screen 混合就得**每帧重做**。
            实测：外层自己动 background-position → 1831ms/帧；
            拆成内外两层 → 回落到个位数毫秒档。 */}
        <span className="aurora-veil1">
          <i />
        </span>
        <span className="aurora-veil2">
          <i />
        </span>
        <span className="aurora-blob b1" />
        <span className="aurora-blob b2" />
        <span className="aurora-blob b3" />
        <span className="aurora-blob b4" />
      </div>
    );
  }

  const preset = BG_PRESETS[kind];
  const particles = BG_PARTICLES[kind];
  const travel = preset.travel || TRAVEL_KEYFRAME[preset.direction];
  const texture = textureKeyframe(kind);
  const aspect = preset.aspect ?? 1;

  return (
    <div
      className={`bgfx bgfx-${kind}${paused ? ' bgfx-paused' : ''}`}
      data-bg-kind={kind}
      data-bg-color={preset.background}
      data-count={preset.count}
      aria-hidden="true"
      style={{ backgroundColor: preset.background }}
    >
      {particles.map((p, i) => (
        <span
          key={i}
          className="bgfx-p"
          data-travel={travel}
          data-texture={texture}
          data-size={p.size}
          data-color={p.color}
          data-dur={p.duration}
          data-tex={p.texture}
          data-wobble={p.wobblePx}
          style={
            {
              left: `${p.left}%`,
              top: preset.direction === 'none' ? `${p.top}%` : '0px',
              width: `${p.size}px`,
              height: `${Math.round(p.size * aspect * 10) / 10}px`,
              // 静态透明度：进出包络（--bgfx-o）与悬浮预设都以它为基准
              opacity: p.opacity,
              animationName: travel,
              animationDuration: `${p.duration}s`,
              animationDelay: `-${p.delay}s`,
              animationTimingFunction: 'linear',
              animationIterationCount: 'infinite',
              '--bgfx-o': p.opacity,
              '--bgfx-drift': `${p.drift}vw`,
              '--bgfx-wobble': `${p.wobblePx}px`,
              '--bgfx-glow': p.color,
            } as CSSProperties
          }
        >
          <b
            className="bgfx-s"
            style={
              {
                fontSize: preset.shape === 'character' ? `${p.size}px` : undefined,
                fontFamily: preset.shape === 'character' ? preset.font : undefined,
                // 花瓣已改成**纯 CSS 绘制的形状**（见 globals.css `.bgfx-petals .bgfx-s`）——
                // 不再给它 `color`（那是字体颜色，对 CSS 画的形状无效），
                // 形状的取色走 `--bgfx-glow`（上面外层已按色板注入）。
                color: preset.shape === 'character' && kind !== 'petals' ? p.color : undefined,
                // ribbon / glass / petal 的样式全在 CSS（渐变、描边、高光），这里只铺纯色圆点
                background:
                  preset.shape === 'circle' ? p.color : undefined,
                animationName: texture,
                animationDuration: `${p.texture}s`,
                animationDelay: `-${p.delay}s`,
                animationTimingFunction: 'ease-in-out',
                animationIterationCount: 'infinite',
              } as CSSProperties
            }
          >
            {/* 花瓣不再渲 emoji（改用 CSS 形状）；爱心仍旧用字符 */}
            {preset.shape === 'character' && kind !== 'petals' ? preset.glyph : null}
          </b>
        </span>
      ))}
    </div>
  );
}
