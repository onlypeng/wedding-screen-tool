/**
 * 极简 PNG 解码 + 画面统计（零依赖，只用 node:zlib）。
 *
 * <p>用途：`shot-fx.mjs` 对截图做「像素体检」——判断某个背景特效到底看不看得见。
 * 只支持**非隔行、8 位深**的常见 PNG（CDP 的 `Page.captureScreenshot` 正好是这一种）。
 *
 * <p>为什么自己写而不是引三方库：项目里没有图片处理依赖，为了一个探针脚本引
 * `pngjs` 会把整棵依赖树带进来；PNG 的「zlib 解压 + 逐行反过滤」本身就是几十行。
 */

import { inflateSync } from 'node:zlib';

/**
 * 解码 PNG → `{ width, height, channels, data }`（RGBA 或 RGB，8 位）。
 *
 * @param {Buffer} buf PNG 字节
 */
export function decodePng(buf) {
  if (buf.length < 8 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG');
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (data[12] !== 0) throw new Error('不支持隔行扫描的 PNG');
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  if (bitDepth !== 8) throw new Error(`不支持 ${bitDepth} 位深的 PNG`);
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0;
  if (!channels) throw new Error(`不支持 colorType=${colorType}`);

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
    const cur = Buffer.alloc(stride);
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? cur[x - channels] : 0;
      const b = prev[x];
      const c = x >= channels ? prev[x - channels] : 0;
      let v = line[x];
      switch (filter) {
        case 0:
          break;
        case 1:
          v = (v + a) & 0xff;
          break;
        case 2:
          v = (v + b) & 0xff;
          break;
        case 3:
          v = (v + ((a + b) >> 1)) & 0xff;
          break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          v = (v + pr) & 0xff;
          break;
        }
        default:
          throw new Error(`未知行过滤器 ${filter}`);
      }
      cur[x] = v;
    }
    cur.copy(out, y * stride);
    prev = cur;
  }
  return { width, height, channels, data: out };
}

/**
 * 画面统计（`shot-fx` 的判据）。
 *
 * @param {{width:number,height:number,channels:number,data:Buffer}} png
 * @param {number} grid 分区数（3 = 3×3）
 */
export function stats(png, grid = 3) {
  const { width, height, channels, data } = png;
  const px = width * height;
  let lSum = 0;
  let bright = 0;
  let colorful = 0;
  const tiles = new Array(grid * grid).fill(0);
  const tileCounts = new Array(grid * grid).fill(0);
  const tilePeak = new Array(grid * grid).fill(0);

  for (let y = 0; y < height; y += 1) {
    const ty = Math.min(grid - 1, Math.floor((y / height) * grid));
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * channels;
      const r = data[i] / 255;
      const g = channels >= 3 ? data[i + 1] / 255 : r;
      const b = channels >= 3 ? data[i + 2] / 255 : r;
      // 感知亮度：绿色的权重最大，直接算算术平均会把深红判得比实际亮
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      lSum += l;
      if (l > 0.55) bright += 1;
      if (l > 0.15) {
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const sat = max <= 0 ? 0 : (max - min) / max;
        if (sat > 0.2) colorful += 1;
      }
      const t = ty * grid + Math.min(grid - 1, Math.floor((x / width) * grid));
      tiles[t] += l;
      tileCounts[t] += 1;
      if (l > tilePeak[t]) tilePeak[t] = l;
    }
  }

  const tileMean = tiles.map((sum, idx) => (tileCounts[idx] ? sum / tileCounts[idx] : 0));
  const meanL = lSum / px;
  return {
    meanL: meanL.toFixed(3),
    brightPct: ((bright / px) * 100).toFixed(1),
    colorfulPct: ((colorful / px) * 100).toFixed(1),
    tileMeanSpread: (Math.max(...tileMean) - Math.min(...tileMean)).toFixed(3),
    tileMaxSpread: (Math.max(...tilePeak) - Math.min(...tilePeak)).toFixed(3),
  };
}
