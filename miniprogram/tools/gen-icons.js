/**
 * 生成小程序用的金色线性 PNG 图标（零依赖，不需要任何图形库）
 *
 * 用法：node miniprogram/tools/gen-icons.js
 * 产出：miniprogram/miniprogram/img/*.png（200×200 透明底，香槟金 #C9A063）
 *
 * 为什么不直接用图标库：
 * 1. tabBar 的 iconPath **只吃本地图片**，TDesign 的 t-icon 是字体图标，塞不进 tabBar；
 * 2. 早期几个入口用的是 TDesign 官方远程示例图（example1.png），与婚礼主题无关且依赖外网。
 * 自绘同风格图标既能离线，也能随时重生成。
 *
 * 尺寸说明：微信 tabBar 官方建议 81×81，但**过大只会等比缩到 81px**，本项目一直用
 * 200×200（与既有的 bell/user/xin-hunli 一致），视觉更锐利且一套尺寸到处能用。
 */
const zlib = require('zlib');
const fs = require('fs');
const path = require('path');

const S = 200;
const GOLD = [201, 160, 99, 255];
const OUT_DIR = path.resolve(__dirname, '..', 'miniprogram', 'img');

/* ---------- PNG 编码（CRC32 + zlib deflate + RGBA） ---------- */
function crc32(buf) {
    let c, crc = 0xffffffff;
    for (let n = 0; n < buf.length; n++) {
        c = (crc ^ buf[n]) & 0xff;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crc = c ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
}

function writePng(file, pixels) {
    const raw = Buffer.alloc((S * 4 + 1) * S);
    let p = 0;
    for (let y = 0; y < S; y++) {
        raw[p++] = 0;
        for (let x = 0; x < S; x++) {
            const i = (y * S + x) * 4;
            raw[p++] = pixels[i];
            raw[p++] = pixels[i + 1];
            raw[p++] = pixels[i + 2];
            raw[p++] = pixels[i + 3];
        }
    }
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(S, 0);
    ihdr.writeUInt32BE(S, 4);
    ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    const png = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
        chunk('IEND', Buffer.alloc(0)),
    ]);
    fs.writeFileSync(file, png);
    console.log('written', path.relative(process.cwd(), file), png.length, 'bytes');
}

/* ---------- 形状（返回 true 表示该像素上色） ---------- */
const rectBorder = (x0, y0, x1, y1, t) => (x, y) =>
    x >= x0 && x <= x1 && y >= y0 && y <= y1 && !(x > x0 + t && x < x1 - t && y > y0 + t && y < y1 - t);

const rectFill = (x0, y0, x1, y1) => (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;

const ring = (cx, cy, r, t) => (x, y) => {
    const d = Math.hypot(x - cx, y - cy);
    return d <= r && d >= r - t;
};

function segDist(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const l2 = dx * dx + dy * dy;
    if (l2 === 0) return Math.hypot(px - x1, py - y1);
    let t = ((px - x1) * dx + (py - y1) * dy) / l2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
const line = (x1, y1, x2, y2, t) => (x, y) => segDist(x, y, x1, y1, x2, y2) <= t / 2;

const tri = (ax, ay, bx, by, cx, cy) => (x, y) => {
    const sign = (px, py, qx, qy, rx, ry) => (px - rx) * (qy - ry) - (qx - rx) * (py - ry);
    const d1 = sign(x, y, ax, ay, bx, by);
    const d2 = sign(x, y, bx, by, cx, cy);
    const d3 = sign(x, y, cx, cy, ax, ay);
    const neg = d1 < 0 || d2 < 0 || d3 < 0;
    const pos = d1 > 0 || d2 > 0 || d3 > 0;
    return !(neg && pos);
};

function render(name, shapes) {
    const px = Buffer.alloc(S * S * 4);
    for (let y = 0; y < S; y++) {
        for (let x = 0; x < S; x++) {
            let hit = false;
            for (const s of shapes) { if (s(x, y)) { hit = true; break; } }
            if (hit) {
                const i = (y * S + x) * 4;
                px[i] = GOLD[0]; px[i + 1] = GOLD[1]; px[i + 2] = GOLD[2]; px[i + 3] = GOLD[3];
            }
        }
    }
    writePng(path.join(OUT_DIR, name + '.png'), px);
}

// 礼物（活动管理）
render('gift', [
    rectBorder(38, 92, 162, 172, 12),
    rectFill(88, 92, 112, 172),
    rectFill(38, 108, 162, 132),
    ring(82, 82, 20, 10),
    ring(118, 82, 20, 10),
]);

// 对话气泡（弹幕管理）
render('chat', [
    rectBorder(28, 46, 172, 142, 12),
    tri(58, 138, 58, 178, 98, 138),
    line(58, 78, 142, 78, 10),
    line(58, 106, 122, 106, 10),
]);

// 照片（轮播图管理）
render('photo', [
    rectBorder(34, 44, 166, 166, 12),
    ring(72, 80, 15, 10),
    tri(48, 152, 104, 96, 158, 152),
    line(34, 152, 166, 152, 10),
]);

// 爱心（「互动」tabBar 图标）
// 造型 = 两个圆做左右两个瓣 + 一个三角收成下方的尖，是绘制心形最稳的拼法：
// 圆心定在 y=76、半径 34，两圆在 y=76 处刚好相接（70+34=104 > 130-34=96，略有交叠），
// 交界处自然形成一个深约 34px 的凹口，比「一个圆 + 一个矩形」那种平顶心形更像心。
render('heart', [
    ring(70, 76, 34, 34),
    ring(130, 76, 34, 34),
    tri(46, 92, 154, 92, 100, 176),
]);
