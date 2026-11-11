"""极简 PNG 读取 + 定点采样（无第三方依赖）。

用途：给「百叶窗 / 擦除类特效」的定格截图做像素级判据 —— 眼睛容易把
「间隙里透出的旧图」看成「背景」，量一下 RGB 就不会错。

用法：python web/scripts/png-probe.py <png> x1,y1 [x2,y2 ...]
     输出每点的 RGB 与所在坐标。
"""
import sys
import zlib
import struct


def read_png(path):
    data = open(path, 'rb').read()
    assert data[:8] == b'\x89PNG\r\n\x1a\n', 'not a png'
    pos = 8
    idat = b''
    w = h = bit = color = None
    while pos < len(data):
        (length,) = struct.unpack('>I', data[pos:pos + 4])
        ctype = data[pos + 4:pos + 8]
        chunk = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if ctype == b'IHDR':
            w, h, bit, color, comp, filt, inter = struct.unpack('>IIBBBBB', chunk)
            assert bit == 8 and inter == 0, f'unsupported png bit={bit} interlace={inter}'
        elif ctype == b'IDAT':
            idat += chunk
        elif ctype == b'IEND':
            break
    channels = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[color]
    raw = zlib.decompress(idat)
    stride = w * channels
    out = bytearray(h * stride)
    prev = bytearray(stride)
    off = 0
    for y in range(h):
        f = raw[off]
        off += 1
        line = bytearray(raw[off:off + stride])
        off += stride
        if f == 1:
            for i in range(channels, stride):
                line[i] = (line[i] + line[i - channels]) & 0xFF
        elif f == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 0xFF
        elif f == 3:
            for i in range(stride):
                left = line[i - channels] if i >= channels else 0
                line[i] = (line[i] + ((left + prev[i]) >> 1)) & 0xFF
        elif f == 4:
            for i in range(stride):
                a = line[i - channels] if i >= channels else 0
                b = prev[i]
                c = prev[i - channels] if i >= channels else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 0xFF
        out[y * stride:(y + 1) * stride] = line
        prev = line
    return w, h, channels, out


def pixel(img, x, y):
    w, h, ch, buf = img
    i = (y * w + x) * ch
    return tuple(buf[i:i + 3])


if __name__ == '__main__':
    img = read_png(sys.argv[1])
    w, h, ch, _ = img
    print(f'{sys.argv[1]}  {w}x{h} ch={ch}')
    for spec in sys.argv[2:]:
        x, y = (int(v) for v in spec.split(','))
        print(f'  ({x},{y}) = {pixel(img, x, y)}')
