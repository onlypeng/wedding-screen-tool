/**
 * 存量一键治理端到端验收（P0-2 收尾，需 8899 后端 + 3000 前端）。
 *
 * 用法：node web/scripts/verify-image-clamp-existing.mjs
 *
 * 背景：P0-2 给「上传」加了超限即夹，但治理之前入库的老图还躺在库里
 * （实测 29 张共 ~46MB，最大一张 21MB 的 PNG）。这个端点补上「存量」这一半。
 *
 * 这里钉的是四件「改了不报错、只会静静失败」的事：
 *   ① 治理必须<b>原地改字节、id 不变</b> —— id 被 share.imageUrl /
 *      invite.photos[].url / 大屏勾选三处引用，换了 id 就是三处 404 裂图
 *      （「删旧封面前先看配置指向谁」那个坑的放大版）；
 *   ② 治理结果必须真的更小、边长夹到 1920 —— 不然点了按钮什么都没发生；
 *   ③ 幂等：第二遍 clamped=0，不会「越压越糊」；
 *   ④ 直链不能断：/image/raw/{id} 与 /image/thumb/{id} 治后仍 200。
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..');
const ROOT = path.resolve(WEB, '..');
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
/** 合成测试行用高位 id，避免与真实数据相撞；跑完即删 */
const SYNTH_ID = 9101;
/** 第二张合成大图：快照前插入，专走 ②b 的「大字节超限」核对分支（库里治干净后也要能测到） */
const SYNTH_ID_2 = 9103;

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '\u2713' : '\u2717'} ${name}${extra ? ' \u00b7 ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** python sqlite3：项目里查 sqlite 的既有姿势（better-sqlite3 在本机不可用）。
 *  注意可执行路径必须用 Windows 形态（C:/...）：node 的 spawnSync 不认
 *  Git-Bash 的 /c/... 路径（Bash 工具里手工跑才会被 shell 转换）。 */
const PYTHON = 'C:/Users/yuanlupeng/.workbuddy/binaries/python/versions/3.13.12/python.exe';
function py(script) {
  const r = spawnSync(PYTHON,
    ['-c', script], { cwd: path.join(ROOT, 'server/weddingServer'), encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`python 失败（status=${r.status}）：${r.stderr || r.stdout || r.error}`);
  return r.stdout.trim();
}

// ================================================================ ① 静态
console.log('\n============ ① 静态：服务/接口/UI 三处齐全 ============');
const svc = readFileSync(path.join(ROOT,
  'server/weddingServer/src/main/java/vip/maosi/weddingServer/service/ImageService.java'), 'utf8');
check('ImageService.clampExisting 存在', /public ExistingClampReport clampExisting\(\)/.test(svc));
check('存量治理复用 clampBytes（与上传同一套规则，不另写一份）',
  /clampBytes\(img\.getFileData\(\)/.test(svc));
check('原地更新不换 id（patch.setId(img.getId())）',
  /patch\.setId\(img\.getId\(\)\)/.test(svc));
check('没变小就不写库（合规图/幂等的防线）', /if \(after >= before\)/.test(svc));

const ctrl = readFileSync(path.join(ROOT,
  'server/weddingServer/src/main/java/vip/maosi/weddingServer/controller/AdminController.java'), 'utf8');
check('AdminController 有 /image/clamp-existing 端点',
  /@PostMapping\("\/image\/clamp-existing"\)/.test(ctrl));

const apiSrc = readFileSync(path.join(WEB, 'src/lib/adminApi.ts'), 'utf8');
check('adminApi 有 clampExistingImages', /export function clampExistingImages\(\)/.test(apiSrc));

const tabSrc = readFileSync(path.join(WEB, 'src/components/admin/MediaLibraryTab.tsx'), 'utf8');
check('MediaLibraryTab 接了治理动作', /doClampExisting/.test(tabSrc) && /setConfirmClamp\(true\)/.test(tabSrc));
check('有二次确认（重编码不可逆，确认文案讲清 id 不变）',
  /confirmClamp \?/.test(tabSrc) && /id 不变/.test(tabSrc));

const tbSrc = readFileSync(path.join(WEB, 'src/components/admin/media-lib/MediaLibraryToolbar.tsx'), 'utf8');
check('工具栏按钮仅图片类渲染（音乐/视频不出现）',
  /kind === 'image' && onClampExisting/.test(tbSrc));

// ================================================================ ② 端到端
console.log('\n============ ② 端到端：合成行治理 / 真实存量 / 幂等 / 直链 ============');
const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const clamp = async () => {
  const r = await fetch(`${API}/admin/api/image/clamp-existing`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: '{}',
  });
  return (await r.json())?.data;
};

/** 库内行概况：id → [字节数, 最长边]（边长只解 JPEG/PNG 头） */
function dbState(ids) {
  return py(`
import sqlite3, struct, json
db = sqlite3.connect('data/wedding_show.db')
out = {}
for iid in ${JSON.stringify(ids)}:
    row = db.execute('select file_data, file_type, filename from image where id=?', (iid,)).fetchone()
    if not row:
        out[iid] = None
        continue
    data = row[0]
    w = h = 0
    try:
        if data[:8] == b'\\x89PNG\\r\\n\\x1a\\n':
            w, h = struct.unpack('>II', data[16:24])
        elif data[:3] == b'\\xff\\xd8\\xff':
            i = 2
            while i < len(data) - 9:
                if data[i] != 0xFF: i += 1; continue
                m = data[i+1]
                if m in (0xD8, 0x01) or 0xD0 <= m <= 0xD7: i += 2; continue
                if m == 0xD9: break
                L = struct.unpack('>H', data[i+2:i+4])[0]
                if 0xC0 <= m <= 0xCF and m not in (0xC4, 0xC8, 0xCC):
                    h, w = struct.unpack('>HH', data[i+5:i+9]); break
                i += 2 + L
    except Exception:
        pass
    out[iid] = {'bytes': len(data), 'type': row[1], 'name': row[2], 'edge': max(w, h)}
print(json.dumps(out))
`);
}

/** 造一张合成超大图（3000×2000 噪声 PNG）插进库，返回插入前的字节数参考 */
function insertSynth(id) {
  return py(`
import sqlite3, struct, zlib, os
def chunk(tag, data):
    return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
W, H = 3000, 2000
# 噪声图（不是渐变！）：渐变 PNG 压缩率极高，可能比夹完的 JPEG 还小，
# 「字节变小」断言会假红。噪声在 PNG 里几乎不可压缩，才是「超大图」的真实样子。
raw = bytearray()
noise = os.urandom(W * H * 3)
for y in range(H):
    raw.append(0)
    raw += noise[y * W * 3:(y + 1) * W * 3]
png = (b'\\x89PNG\\r\\n\\x1a\\n'
       + chunk(b'IHDR', struct.pack('>IIBBBBB', W, H, 8, 2, 0, 0, 0))
       + chunk(b'IDAT', zlib.compress(bytes(raw), 6))
       + chunk(b'IEND', b''))
db = sqlite3.connect('data/wedding_show.db')
db.execute('delete from image where id=?', (${id},))
db.execute('insert into image (id, filename, file_type, file_size, file_data, screen_enabled, group_name, tags)'
           ' values (?,?,?,?,?,0,?,?)', (${id}, 'synth-big.png', 'image/png', len(png), png, '', ''))
db.commit()
print(len(png))
`);
}

try {
  // ---- 先插第二张合成大图（走 ②b 的「大字节超限」核对分支），再拍「治理前」快照
  const synth2Bytes = Number(insertSynth(SYNTH_ID_2));
  check('②b：第二张合成大图插入成功', Number.isFinite(synth2Bytes) && synth2Bytes > 0,
    `${(synth2Bytes / 1048576).toFixed(1)}MB`);

  // ---- 拍「治理前」快照：必须在任何 clamp 之前取，否则第一轮就把证据治没了
  const oversized = py(`
import sqlite3, struct, json
db = sqlite3.connect('data/wedding_show.db')
out = []
for iid, data in db.execute('select id, file_data from image'):
    edge = 0
    try:
        if data[:8] == b'\\x89PNG\\r\\n\\x1a\\n':
            w, h = struct.unpack('>II', data[16:24]); edge = max(w, h)
        elif data[:3] == b'\\xff\\xd8\\xff':
            i = 2
            while i < len(data) - 9:
                if data[i] != 0xFF: i += 1; continue
                m = data[i+1]
                if m in (0xD8, 0x01) or 0xD0 <= m <= 0xD7: i += 2; continue
                if m == 0xD9: break
                L = struct.unpack('>H', data[i+2:i+4])[0]
                if 0xC0 <= m <= 0xCF and m not in (0xC4, 0xC8, 0xCC):
                    h, w = struct.unpack('>HH', data[i+5:i+9]); edge = max(w, h); break
                i += 2 + L
    except Exception:
        pass
    if edge > 1920:
        out.append({'id': iid, 'bytes': len(data), 'edge': edge})
print(json.dumps(out))
`);
  const big = JSON.parse(oversized);
  console.log(`  · 治理前库里超限图：${big.length} 张${big.length ? `（${big.map((b) => `#${b.id} ${(b.bytes / 1048576).toFixed(1)}MB/${b.edge}px`).join('，')}）` : ''}`);

  // ---- ②a 合成行：插入 → 治理 → 变小/夹边/直链通 → 幂等 → 删除
  const synthBytes = Number(insertSynth(SYNTH_ID));
  check('②a：合成行插入成功', Number.isFinite(synthBytes) && synthBytes > 0, `${(synthBytes / 1048576).toFixed(1)}MB`);
  console.log(`  · 合成行：id=${SYNTH_ID}，${(synthBytes / 1048576).toFixed(1)}MB PNG 3000x2000`);

  const r1 = await clamp();
  check('②a：治理接口返回报告', !!r1 && typeof r1.scanned === 'number',
    r1 ? `scanned=${r1.scanned} clamped=${r1.clamped}` : 'no report');
  const synthItem = r1?.items?.find((it) => it.id === SYNTH_ID);
  check('②a：合成行出现在治理明细里', !!synthItem,
    synthItem ? `${(synthItem.beforeBytes / 1048576).toFixed(1)}MB → ${(synthItem.afterBytes / 1024).toFixed(0)}KB` : 'missing');

  const st1 = JSON.parse(dbState([SYNTH_ID]));
  const s1 = st1[String(SYNTH_ID)];
  check('②a：库里字节真的变小', !!s1 && s1.bytes < synthBytes,
    s1 ? `${(synthBytes / 1048576).toFixed(1)}MB → ${(s1.bytes / 1024).toFixed(0)}KB` : 'row gone');
  check('②a：边长夹到 1920', !!s1 && s1.edge <= 1920, s1 ? `edge=${s1.edge}` : '');
  check('②a：不透明 PNG 转 JPEG（类型与扩展名跟着换）',
    !!s1 && s1.type === 'image/jpeg' && s1.name === 'synth-big.jpg',
    s1 ? `${s1.type} / ${s1.name}` : '');

  // 直链不能断：id 没换，raw 与 thumb 都必须还能取到
  const raw = await fetch(`${API}/image/raw/${SYNTH_ID}`);
  check('②a：治后 /image/raw/{id} 仍 200（id 不变，引用不断）', raw.status === 200, `HTTP ${raw.status}`);
  const thumb = await fetch(`${API}/image/thumb/${SYNTH_ID}?w=100`);
  check('②a：治后 /image/thumb/{id} 仍 200', thumb.status === 200, `HTTP ${thumb.status}`);

  const r2 = await clamp();
  check('②a：幂等 —— 第二遍合成行不再被治', !!r2 && !r2.items?.some((it) => it.id === SYNTH_ID),
    r2 ? `clamped=${r2.clamped}` : '');

  py(`import sqlite3; db = sqlite3.connect('data/wedding_show.db'); db.execute('delete from image where id in (?,?)', (${SYNTH_ID},${SYNTH_ID_2})); db.commit()`);
  console.log('  · 合成行已删除');

  // ---- ②b 真实存量：拿治理前的快照逐一核对（合成行是 ②a 的生意，且已删掉，不重复核对）
  const realBig = big.filter((b) => b.id !== SYNTH_ID && b.id !== SYNTH_ID_2);
  if (realBig.length > 0) {
    const after = JSON.parse(dbState(realBig.map((b) => b.id)));
    // 设计口径（与上传同一套规则 + 「没变小就不动」的守卫）：
    //   · 大字节超限图（>1MB）：必须被治到 ≤1MB 且边 ≤1920
    //   · 小字节超限图（≤1MB）：允许原样留着 —— 硬压只会白掉质量，
    //     而显示侧全走 thumb，宾客端本来就看不出边长
    const bigOnes = realBig.filter((b) => b.bytes > 1024 * 1024);
    const smallOnes = realBig.filter((b) => b.bytes <= 1024 * 1024);
    if (bigOnes.length > 0) {
      const allTamed = bigOnes.every((b) => {
        const s = after[String(b.id)];
        return s && s.bytes <= 1024 * 1024 && s.edge <= 1920 && s.bytes < b.bytes;
      });
      check('②b：大字节超限图全部被治（≤1MB 且边 ≤1920）', allTamed,
        bigOnes.map((b) => `#${b.id}:${(after[String(b.id)]?.bytes / 1024).toFixed(0)}KB`).join(' '));
    }
    if (smallOnes.length > 0) {
      const stillBig = smallOnes.filter((b) => (after[String(b.id)]?.bytes ?? 0) > 1024 * 1024);
      check('②b：小字节超限图按设计不动（没变小就不压）', stillBig.length === 0,
        smallOnes.map((b) => `#${b.id}:${(after[String(b.id)]?.bytes / 1024).toFixed(0)}KB`).join(' '));
    }
    // 抽查第一张大图的直链（真实数据的引用面）
    const probeId = big[0].id;
    const raw2 = await fetch(`${API}/image/raw/${probeId}`);
    check('②b：治后真实图 /image/raw/{id} 仍 200', raw2.status === 200, `#${probeId} HTTP ${raw2.status}`);
  } else {
    check('②b：无超限图时接口也正常返回（clamped=0）', !!r1 && r1.clamped === 0);
  }

  const r4 = await clamp();
  check('②b：全库幂等 —— 再跑一遍 clamped=0', !!r4 && r4.clamped === 0, `clamped=${r4?.clamped}`);
} catch (err) {
  check('② 端到端执行', false, err.message);
}

console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
process.exitCode = fail === 0 ? 0 : 1;
