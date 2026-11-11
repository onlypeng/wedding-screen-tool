/**
 * 裁掉演示照片底部的「AI生成 / WORKBUDDY」水印，并转成 JPEG（顺带压体积）。
 *
 * 为什么用浏览器而不是图像库：这台机器没有 Pillow / sharp / ImageMagick，
 * 而 Edge 的 Canvas 本来就在（截图脚本已经靠它）。canvas 裁切 + toDataURL
 * 是零依赖方案，且 data: URL 的图片不会污染画布（同源），能直接导出。
 *
 * 水印固定在右下角、约 44px 高（1024 宽的画面上），底部裁 90px 足够安全，
 * 不伤构图（竖构图主体在上 2/3）。
 *
 * 用法：node scripts/crop-demo-photos.mjs <输入目录> [裁剪像素=90]
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const SRC = process.argv[2];
const CROP = Number(process.argv[3] || 90);
if (!SRC) {
  console.error('用法：node scripts/crop-demo-photos.mjs <输入目录> [裁剪像素]');
  process.exit(1);
}

const OUT = path.join(SRC, 'clean');
mkdirSync(OUT, { recursive: true });

const PORT = 9481;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const profile = mkdtempSync(path.join(tmpdir(), 'edge-crop-'));
const edge = spawn(
  EDGE,
  ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'],
  { stdio: 'ignore' },
);

let ws;
try {
  for (let i = 0; ; i += 1) {
    try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* 还没起来 */ }
    if (i > 40) throw new Error('DevTools 没起来');
    await sleep(250);
  }
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const wsUrl = list.find((t) => t.type === 'page').webSocketDebuggerUrl;
  ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  const send = (method, params = {}, sid) => {
    const mid = ++id;
    return new Promise((resolve, reject) => {
      pending.set(mid, { resolve, reject });
      const p = { id: mid, method, params };
      if (sid) p.sessionId = sid;
      ws.send(JSON.stringify(p));
    });
  };
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId: sid } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Runtime.enable', {}, sid);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true }, sid);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'evaluate 失败');
    return r.result.value;
  };

  const files = readdirSync(SRC).filter((f) => /\.png$/i.test(f));
  if (!files.length) throw new Error(`${SRC} 里没有 PNG`);

  for (const f of files) {
    const buf = readFileSync(path.join(SRC, f));
    const b64 = buf.toString('base64');
    const out = await ev(`(async () => {
      const img = new Image();
      img.src = 'data:image/png;base64,${b64}';
      await img.decode();
      const w = img.naturalWidth;
      const h = img.naturalHeight - ${CROP};
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d');
      g.drawImage(img, 0, 0, w, h, 0, 0, w, h);
      return { url: c.toDataURL('image/jpeg', 0.9), w, h };
    })()`);
    const outFile = path.join(OUT, f.replace(/\.png$/i, '.jpg'));
    writeFileSync(outFile, Buffer.from(out.url.split(',')[1], 'base64'));
    const kb = Math.round(Buffer.byteLength(out.url.split(',')[1], 'base64') / 1024);
    console.log(`${f} → ${path.basename(outFile)}  ${out.w}x${out.h}  ${kb}KB`);
  }
} finally {
  try { ws?.close(); } catch { /* 忽略 */ }
  spawnSync('taskkill', ['/pid', String(edge.pid), '/T', '/F'], { stdio: 'ignore' });
}
