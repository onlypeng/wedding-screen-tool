/**
 * 照片「智能聚焦」与「主色提取」—— **零依赖、纯前端**。
 *
 * <p>解决两件事：
 * <ol>
 *   <li><b>人脸定位聚焦</b>：照片铺满整屏（`object-fit: cover`）时，默认从正中裁切——
 *       合影一裁就把两边的头切掉。这里算出一个「焦点百分比」，交给 `object-position`
 *       把裁切窗口挪到人脸中心，铺满又不丢人；</li>
 *   <li><b>主色提取</b>：渐变 / 纯色铺底需要一个和照片同色系的背景，从照片均值算出
 *       一深一浅两个色（{@code c1}/{@code c2}）。</li>
 * </ol>
 *
 * <h3>怎么保证「零依赖」也能找到主体</h3>
 * <p>三级策略，按可信度逐级回退：
 * <ol>
 *   <li><b>浏览器原生 FaceDetector</b>（{@code Shape Detection API}）：Chrome/Edge 上
 *       若可用，直接给出多张人脸的包围盒，取面积最大的那张的中心（{@code via=native}）；</li>
 *   <li><b>肤色启发式</b>：把图缩到 112px 画进 canvas，逐像素做 YCbCr 肤色判定，
 *       对肤色像素求质心当作「人脸所在处」。婚礼合影绝大多数是「人在画面中部」，
 *       质心法足够把裁切窗口拉到人身上；背景大片肤色（木墙 / 暖灯）会因占比过高被拒
 *       （{@code via=face}）；</li>
 *   <li><b>显著性启发式</b>：没有可信肤色时，按「局部对比度 × 饱和度 × 中心先验」找画面里
 *       最抢眼的一团，取其质心当主体——花束、蛋糕、舞台、宠物这类**非人主体**靠它定位
 *       （{@code via=subject}）。</li>
 * </ol>
 * <p>三级都失败（读不到像素 / 主体过于分散）才回落正中（{@code via=fallback}）。
 *
 * <p><b>跨域</b>：图片走 `/image/raw/{id}` 直链，若前端与大屏不同源，需要图片响应带
 * CORS 头才能读像素（本工程后端全放行）。读不到（canvas 被污染 / 图加载失败）时
 * 一律回落到「正中 50%」，绝不抛异常打断渲染。
 *
 * <p>结果按 `src` 缓存：一张图只算一次，翻页回来直接命中。
 */

/** 智能聚焦 / 主色的检测结果 */
export interface FocusInsight {
  /** 焦点横向百分比（0–100）：人脸中心；没检出 = 50 */
  x: number;
  /** 焦点纵向百分比（0–100） */
  y: number;
  /** 是否真检出了人脸（原生 API 命中 或 肤色质心可信） */
  hasFace: boolean;
  /** 主色（#rrggbb），渐变/纯色铺底用 */
  c1: string;
  /** 次色（主色压暗后），渐变铺底用 */
  c2: string;
  /** 检测来源：native 原生 API / face 肤色 / subject 显著性 / fallback 读不到像素 */
  via: 'native' | 'face' | 'subject' | 'fallback';
}

/** 读不到像素时的中性回退：正中 + 深蓝灰（与默认渐变兜底色一致） */
const FALLBACK: FocusInsight = {
  x: 50,
  y: 50,
  hasFace: false,
  c1: '#232a3d',
  c2: '#0a0d16',
  via: 'fallback',
};

/** 分析用的缩略尺寸（最长边像素）。112 足够做肤色判定，又便宜到可以每张图都算。 */
const ANALYSIS_MAX = 112;

/** 焦点百分比的夹取区间：别把裁切窗口推到画面边缘，否则主体会被裁到只剩一角 */
const FOCUS_MIN = 14;
const FOCUS_MAX = 86;

/** 肤色像素占比的可信区间：太低是没有、太高多半是木墙/暖光背景 */
const SKIN_MIN_RATIO = 0.015;
const SKIN_MAX_RATIO = 0.8;

const cache = new Map<string, FocusInsight>();

/** 同步取已算好的结果（没算过返回 null），供渲染期直接读，避免闪一下中心裁切 */
export function peekInsight(src: string | undefined | null): FocusInsight | null {
  if (!src) return null;
  return cache.get(src) ?? null;
}

/**
 * 取某张图的检测结果（带缓存）。
 *
 * @param src 图片地址（直链或 data:）
 * @returns 永远 resolve：算不出来就是 {@link FALLBACK}，不 reject
 */
export function imageInsight(src: string | undefined | null): Promise<FocusInsight> {
  if (!src) return Promise.resolve(FALLBACK);
  const hit = cache.get(src);
  if (hit) return Promise.resolve(hit);
  return analyze(src).then((insight) => {
    cache.set(src, insight);
    return insight;
  });
}

async function analyze(src: string): Promise<FocusInsight> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return FALLBACK;
  try {
    const img = await loadImage(src);
    const canvas = drawSmall(img);
    if (!canvas) return FALLBACK;
    const ctx = canvas.getContext('2d');
    if (!ctx) return FALLBACK;
    const { width, height } = canvas;
    const data = ctx.getImageData(0, 0, width, height).data; // 跨域被污染会在这里抛，落到 catch

    const palette = dominantColors(data);

    // ① 原生 FaceDetector（可用就直接信它）
    const native = await detectNative(canvas);
    if (native) {
      return {
        x: clamp(native.x / width * 100),
        y: clamp(native.y / height * 100),
        hasFace: true,
        c1: palette.c1,
        c2: palette.c2,
        via: 'native',
      };
    }

    // ② 肤色质心（大概率是人脸 / 人）
    const skin = skinCentroid(data, width, height);
    if (skin) {
      return {
        x: clamp(skin.x / width * 100),
        y: clamp(skin.y / height * 100),
        hasFace: true,
        c1: palette.c1,
        c2: palette.c2,
        via: 'face',
      };
    }

    // ③ 显著性：没有可信人脸时，找画面里「最抢眼的一团」当主体（花束 / 蛋糕 / 舞台…）
    const subject = salientCentroid(data, width, height);
    if (subject) {
      return {
        x: clamp(subject.x / width * 100),
        y: clamp(subject.y / height * 100),
        hasFace: false,
        c1: palette.c1,
        c2: palette.c2,
        via: 'subject',
      };
    }

    return { ...FALLBACK, c1: palette.c1, c2: palette.c2 };
  } catch {
    // 跨域读不了像素 / 图片解码失败 / 浏览器不支持 canvas：中性回退，不打断渲染
    return FALLBACK;
  }
}

/** 载入图片（跨域时带 anonymous，配合后端全放行 CORS 才能读像素） */
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!src.startsWith('data:')) img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = src;
  });
}

/** 等比缩到 ANALYSIS_MAX 内并画进 canvas（返回 null = 图还没解码好） */
function drawSmall(img: HTMLImageElement): HTMLCanvasElement | null {
  const nw = img.naturalWidth || img.width;
  const nh = img.naturalHeight || img.height;
  if (!nw || !nh) return null;
  const scale = Math.min(1, ANALYSIS_MAX / Math.max(nw, nh));
  const w = Math.max(1, Math.round(nw * scale));
  const h = Math.max(1, Math.round(nh * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, w, h);
  return canvas;
}

/**
 * 原生 Shape Detection API（FaceDetector）。可用则返回**面积最大**那张脸的中心；
 * 不可用 / 抛错 / 没检出，都返回 null 让上层走启发式。
 */
async function detectNative(
  canvas: HTMLCanvasElement,
): Promise<{ x: number; y: number } | null> {
  const FD = (globalThis as unknown as { FaceDetector?: new (opts?: unknown) => unknown })
    .FaceDetector;
  if (typeof FD !== 'function') return null;
  try {
    const detector = new FD({ maxDetectedFaces: 8, fastMode: true }) as {
      detect: (source: unknown) => Promise<Array<{ boundingBox: DOMRectReadOnly }>>;
    };
    const faces = await detector.detect(canvas);
    if (!Array.isArray(faces) || faces.length === 0) return null;
    let best: DOMRectReadOnly | null = null;
    for (const face of faces) {
      const box = face.boundingBox;
      if (!box) continue;
      if (!best || box.width * box.height > best.width * best.height) best = box;
    }
    if (!best) return null;
    return { x: best.x + best.width / 2, y: best.y + best.height / 2 };
  } catch {
    return null;
  }
}

/**
 * 肤色质心：对 YCbCr 肤色像素求平均位置。
 *
 * <p>占比落在 [{@link SKIN_MIN_RATIO}, {@link SKIN_MAX_RATIO}] 之外视为不可信：
 * 太少 = 画面里没人；太多 = 大片肤色背景（木饰面、暖光墙、沙滩），
 * 这时质心会落到墙中央而不是人身上，不如回退到正中。
 */
function skinCentroid(
  data: Uint8ClampedArray,
  w: number,
  h: number,
): { x: number; y: number } | null {
  const total = w * h;
  let count = 0;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < total; i += 1) {
    const p = i * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];
    const a = data[p + 3];
    if (a < 128) continue;
    if (!isSkin(r, g, b)) continue;
    count += 1;
    sumX += i % w;
    sumY += (i / w) | 0;
  }
  if (count === 0) return null;
  const ratio = count / total;
  if (ratio < SKIN_MIN_RATIO || ratio > SKIN_MAX_RATIO) return null;
  return { x: sumX / count, y: sumY / count };
}

/** YCbCr 肤色判定（同时要求有一点色度，压掉灰白的误判） */
function isSkin(r: number, g: number, b: number): boolean {
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  if (cb < 77 || cb > 127 || cr < 133 || cr > 173) return false;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  return mx - mn > 10 && r > 60;
}

/** 显著性入选像素占比低于此值 → 画面太平，没有明确主体，不硬猜 */
const SALIENT_MIN_COUNT = 0.004;

/** 入选像素的空间散布上限（相对画面尺寸）：超过就说明亮部到处都是、不成「一团」 */
const SALIENT_MAX_SPREAD = 0.3;

/**
 * 显著性质心：没有可信人脸时，找画面里「最抢眼的一团」当主体。
 *
 * <p>零依赖做法：在缩略图上逐像素算
 * `局部对比度（中心差分）× 饱和度 × 中心先验` 当兴趣值，取最高的约 12% 像素求质心。
 * 局部对比度抓边缘 / 纹理（五官、烛光、车灯），饱和度压掉灰白的墙与地面，
 * 中心先验避免把边角的一盏灯误当成主体。
 *
 * <p>可信度把关：入选像素太少（画面太平）或**散布太开**（std 超过画面 30%，
 * 说明亮部到处都是而不是「一团主体」）时返回 null，让上层回落到正中。
 */
function salientCentroid(
  data: Uint8ClampedArray,
  w: number,
  h: number,
): { x: number; y: number } | null {
  if (w < 4 || h < 4) return null;
  const total = w * h;
  const lum = new Float32Array(total);
  for (let i = 0; i < total; i += 1) {
    const p = i * 4;
    lum[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  const interest = new Float32Array(total);
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  const maxDist = Math.hypot(cx, cy) || 1;
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const p = i * 4;
      // 局部对比度：4 邻域中心差分（比完整 Sobel 便宜，「是不是边缘」够用）
      const gx = lum[i + 1] - lum[i - 1];
      const gy = lum[i + w] - lum[i - w];
      const edge = Math.hypot(gx, gy);
      const r = data[p];
      const g = data[p + 1];
      const b = data[p + 2];
      const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
      // 中心先验：越靠中间越算数（中心 1.0 → 边角 0.35）
      const prior = 1 - 0.65 * (Math.hypot(x - cx, y - cy) / maxDist);
      interest[i] = (edge / 255) * (0.35 + sat) * prior;
    }
  }

  // 阈值取第 88 百分位（= 入选约 12% 的像素）：固定阈值在不同照片上会失灵
  const sorted = interest.slice().sort();
  const threshold = sorted[Math.floor(sorted.length * 0.88)] ?? 0;
  if (threshold <= 0) return null;

  let count = 0;
  let sumW = 0;
  let sumX = 0;
  let sumY = 0;
  let sumXX = 0;
  let sumYY = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const v = interest[i];
      if (v < threshold) continue;
      count += 1;
      sumW += v;
      sumX += x * v;
      sumY += y * v;
      sumXX += x * x * v;
      sumYY += y * y * v;
    }
  }
  if (!sumW || count / total < SALIENT_MIN_COUNT) return null;

  const mx = sumX / sumW;
  const my = sumY / sumW;
  // 方差用「平方和 − 均值²」一次算完，省掉第二遍扫描
  const stdX = Math.sqrt(Math.max(0, sumXX / sumW - mx * mx));
  const stdY = Math.sqrt(Math.max(0, sumYY / sumW - my * my));
  if (stdX > w * SALIENT_MAX_SPREAD || stdY > h * SALIENT_MAX_SPREAD) return null;
  return { x: mx, y: my };
}

/** 全图均值色 → 主色 + 压暗的次色（都做过一点饱和增强，免得灰扑扑） */
function dominantColors(data: Uint8ClampedArray): { c1: string; c2: string } {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3] < 128) continue;
    r += data[p];
    g += data[p + 1];
    b += data[p + 2];
    n += 1;
  }
  if (!n) return { c1: FALLBACK.c1, c2: FALLBACK.c2 };
  const avg = { r: r / n, g: g / n, b: b / n };
  return {
    c1: toHex(saturate(avg, 1.15, 0.9)),
    c2: toHex(saturate(avg, 1.05, 0.32)),
  };
}

/** 调一点饱和/明度：k 越小越暗（用于把主色压成渐变的暗端） */
function saturate(
  { r, g, b }: { r: number; g: number; b: number },
  sat: number,
  k: number,
): { r: number; g: number; b: number } {
  const gray = 0.299 * r + 0.587 * g + 0.114 * b;
  return {
    r: Math.max(0, Math.min(255, (gray + (r - gray) * sat) * k)),
    g: Math.max(0, Math.min(255, (gray + (g - gray) * sat) * k)),
    b: Math.max(0, Math.min(255, (gray + (b - gray) * sat) * k)),
  };
}

function toHex({ r, g, b }: { r: number; g: number; b: number }): string {
  const h = (v: number) => Math.round(v).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

function clamp(percent: number): number {
  if (!Number.isFinite(percent)) return 50;
  return Math.min(FOCUS_MAX, Math.max(FOCUS_MIN, Math.round(percent)));
}
