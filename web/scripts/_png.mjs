/**
 * 极小 PNG 解码器（零依赖）：够用即可的验收工具。
 *
 * 为什么自己写：工程里没有 pngjs / sharp / PIL，而「这个特效到底看不看得见」
 * 靠 DOM/样式是判不出来的（节点在、动画在跑，但元素可能是透明的 —— 彩带就是这样）。
 * 只能真的落到像素上。
 *
 * 支持范围：8bit、非隔行、colorType ∈ {0 灰, 2 RGB, 4 灰+α, 6 RGBA}（Chrome 截图是 RGBA 或 RGB）。
 */
import { inflateSync } from 'node:zlib';

/** @returns {{width:number,height:number,channels:number,data:Buffer}} channels: 1|2|3|4 */
export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG');
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];

  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      bitDepth = body[8];
      colorType = body[9];
      interlace = body[12];
    } else if (type === 'IDAT') {
      idat.push(body);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  if (bitDepth !== 8) throw new Error(`暂不支持 bitDepth=${bitDepth}`);
  if (interlace !== 0) throw new Error('暂不支持隔行 PNG');

  const channelsOf = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = channelsOf[colorType];
  if (!channels) throw new Error(`不支持 colorType=${colorType}`);

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);

  // PNG 滤波逐行还原：每行首字节是 filter type
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const srcStart = y * (stride + 1);
    const ft = raw[srcStart];
    const line = raw.subarray(srcStart + 1, srcStart + 1 + stride);
    const cur = out.subarray(y * stride, (y + 1) * stride);
    line.copy(cur);
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? cur[x - channels] : 0; // 左
      const b = prev[x]; // 上
      const c = x >= channels ? prev[x - channels] : 0; // 左上
      let v = cur[x];
      switch (ft) {
        case 0:
          break;
        case 1:
          v += a;
          break;
        case 2:
          v += b;
          break;
        case 3:
          v += (a + b) >> 1;
          break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          break;
        }
        default:
          throw new Error(`未知 filter=${ft}`);
      }
      cur[x] = v & 0xff;
    }
    prev = cur;
  }
  return { width, height, channels, data: out };
}

/** 取某个像素的 RGB（0-255） */
export function rgbAt(img, x, y) {
  const i = y * img.width * img.channels + x * img.channels;
  if (img.channels >= 3) return [img.data[i], img.data[i + 1], img.data[i + 2]];
  return [img.data[i], img.data[i], img.data[i]];
}

/**
 * 全图统计：亮度分布 + 彩色像素占比 + 「和内容偏色」。
 *
 * 判特效看不看得见，看三件事：
 *   - bright：明显亮于底色的像素占比（粒子本身够不够亮 / 有没有被压成一团黑）；
 *   - colorful：有色偏的像素占比（灰乎乎一片 = 特效没生效或颜色全被抹平）；
 *   - spread：各 16 分区里「最亮平均值」的差异 —— 差异大说明画面有层次，全相等 = 死平。
 */
export function stats(img, step = 2) {
  let n = 0;
  let sumL = 0;
  let bright = 0;
  let colorful = 0;
  const tiles = Array.from({ length: 16 }, () => ({ s: 0, n: 0, max: 0 }));
  const tx = Math.floor(img.width / 4);
  const ty = Math.floor(img.height / 4);
  for (let y = 0; y < img.height; y += step) {
    for (let x = 0; x < img.width; x += step) {
      const [r, g, b] = rgbAt(img, x, y);
      const l = (r * 299 + g * 587 + b * 114) / 1000;
      sumL += l;
      n += 1;
      if (l > 40) bright += 1;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      if (mx - mn > 18) colorful += 1;
      const t = Math.min(3, Math.floor(x / tx)) + 4 * Math.min(3, Math.floor(y / ty));
      const cell = tiles[t];
      cell.s += l;
      cell.n += 1;
      if (l > cell.max) cell.max = l;
    }
  }
  const means = tiles.map((c) => (c.n ? c.s / c.n : 0));
  const maxes = tiles.map((c) => c.max);
  return {
    meanL: +(sumL / n).toFixed(1),
    brightPct: +((bright / n) * 100).toFixed(2),
    colorfulPct: +((colorful / n) * 100).toFixed(2),
    tileMeanSpread: +(Math.max(...means) - Math.min(...means)).toFixed(1),
    tileMaxSpread: +(Math.max(...maxes) - Math.min(...maxes)).toFixed(1),
  };
}
