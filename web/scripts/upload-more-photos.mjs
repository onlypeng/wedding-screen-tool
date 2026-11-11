/**
 * 追加一批演示照片并**重排** invite.photos 顺序。
 *
 * 为什么要重排而不是直接追加：照片槽是按数组顺序循环取图的
 * （`photos[(slot-1) % photos.length]`），所以「第几张」直接决定
 * 哪个板块配哪张 —— 封面要最压得住文字的、拼贴要风格各异的、
 * 16:9 主图要适合横向裁切的。
 *
 * 用法：node scripts/upload-more-photos.mjs <jpg 目录>
 */
import http from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const PWD = 'test-admin-pwd';
const DIR = process.argv[2];
if (!DIR) {
  console.error('用法：node scripts/upload-more-photos.mjs <jpg 目录>');
  process.exit(1);
}

/**
 * 最终 12 张的目标顺序（用完整文件名匹配，时间戳是唯一可靠的部分：
 * 同名模板前缀在批次之间是重复的，`startsWith` 会撞车）。
 */
const TARGET = [
  'Cinematic_wedding_photograph___2026-11-04T14-54-55', // 1  封面：室内暖光
  'Cinematic_wedding_photograph___2026-11-04T14-54-42', // 2  拼贴：森系草坪
  'Minimal_fine_art_wedding_photo_2026-11-04T14-55-28', // 3  拼贴：极简白
  'Cinematic_wedding_detail_photo_2026-11-04T14-55-40', // 4  拼贴：捧花牵手
  'Vintage_film_wedding_photograp_2026-11-04T23-04-44', // 5  拼贴：复古室内
  'Timeless_black_and_white_weddi_2026-11-04T23-05-08', // 6  主图：黑白（16:9 裁切有电影感）
  'Cinematic_wedding_photograph_a_2026-11-04T23-04-27', // 7  轮播：海边日落
  'Elegant_wedding_detail_photogr_2026-11-04T23-04-57', // 8  轮播：花艺戒指
  'Cinematic_wedding_photograph_a_2026-11-04T14-55-15', // 9  星空
  'Cinematic_wedding_photograph___2026-11-04T23-04-02', // 10 中式窗边
  'Cinematic_wedding_photograph___2026-11-04T23-04-14', // 11 森林大树
  'Cinematic_wedding_photograph___2026-11-04T14-54-29', // 12 中式红（原）
];

function req(method, p, { body, token, headers } = {}) {
  return new Promise((resolve) => {
    const q = http.request(
      { host: '127.0.0.1', port: 8899, path: p, method,
        headers: Object.assign({}, headers || {}, token ? { Authorization: 'Bearer ' + token } : {},
          body ? { 'Content-Length': Buffer.byteLength(body) } : {}) },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    q.on('error', (e) => resolve({ status: 0, text: e.message }));
    if (body) q.write(body);
    q.end();
  });
}

function multipart(filename, buf) {
  const boundary = '----wedmore' + Math.random().toString(16).slice(2);
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
    'Content-Type: image/jpeg\r\n\r\n',
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { body: Buffer.concat([head, buf, tail]), boundary };
}

const login = await req('POST', '/manage/login', {
  body: JSON.stringify({ pwd: PWD }),
  headers: { 'Content-Type': 'application/json' },
});
const token = JSON.parse(login.text)?.data?.token;
if (!token) throw new Error('登录失败：' + login.text.slice(0, 160));

// 已有 12 张里，只上传文件里缺的那几张（脚本可重复跑，不会重复入库）
const listBefore = JSON.parse((await req('GET', '/admin/api/image/list?page=1&size=200', { token })).text)?.data?.records || [];
const known = new Set(listBefore.map((x) => x.filename));
const files = readdirSync(DIR).filter((f) => /\.jpg$/i.test(f));

for (const f of files) {
  if (known.has(f)) { console.log(`跳过（已在库）${f.slice(0, 40)}`); continue; }
  const { body, boundary } = multipart(f, readFileSync(path.join(DIR, f)));
  const r = await req('POST', '/admin/api/image/upload', {
    token, body, headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
  });
  console.log(`${f.slice(0, 44)} → ${r.status}`);
}

const list = JSON.parse((await req('GET', '/admin/api/image/list?page=1&size=200', { token })).text)?.data?.records || [];
const byTime = (key) => list.find((x) => (x.filename || '').startsWith(key));

const photos = [];
const missing = [];
for (const key of TARGET) {
  const row = byTime(key);
  if (!row) { missing.push(key); continue; }
  photos.push({ id: row.id, url: `/image/raw/${row.id}` });
}
if (missing.length) console.warn('⚠ 库里找不到（跳过）：', missing);
console.log(`photos ${photos.length} 张：`, photos.map((p) => p.id).join(','));

const save = await req('POST', '/admin/api/setting/public', {
  token,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ invite: { photos } }),
});
console.log('保存：', save.status, save.text.slice(0, 70));

const cfg = JSON.parse((await req('GET', '/config/public')).text)?.data;
console.log('生效照片数：', (cfg?.invite?.photos || []).length);
