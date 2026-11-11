/**
 * 把演示照片上传到媒体库，并按「封面优先」的顺序写进 invite.photos。
 *
 * 为什么不用 curl：本机 curl 一跑就被回收（SIGTERM），所有外呼统一走 node 原生 http。
 * 为什么上传后要回查列表：`/admin/api/image/upload` 只返回「上传成功」，不带 id，
 * 而 photos 里要的是 `{id, url:"/image/raw/{id}"}` —— 只能按文件名回查。
 *
 * 用法：node scripts/upload-demo-photos.mjs <jpg 目录> [按顺序的文件名前缀,逗号分隔]
 */
import http from 'node:http';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const PWD = 'test-admin-pwd';
const DIR = process.argv[2];
if (!DIR) {
  console.error('用法：node scripts/upload-demo-photos.mjs <jpg 目录>');
  process.exit(1);
}

/** 上传顺序 = 照片槽位顺序：槽 1 是封面，所以最「压得住文字」的那张排第一 */
const ORDER = [
  'Cinematic_wedding_photograph___2026-11-04T14-54-55', // 室内暖光（封面）
  'Cinematic_wedding_photograph___2026-11-04T14-54-42', // 森系草坪
  'Minimal_fine_art_wedding_photo_2026-11-04T14-55-28', // 极简白
  'Cinematic_wedding_photograph_a_2026-11-04T14-55-15', // 星空
  'Cinematic_wedding_detail_photo_2026-11-04T14-55-40', // 捧花细节
  'Cinematic_wedding_photograph___2026-11-04T14-54-29', // 中式红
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
  const boundary = '----weddemo' + Math.random().toString(16).slice(2);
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

const files = readdirSync(DIR).filter((f) => /\.jpg$/i.test(f));
const ordered = ORDER.map((prefix) => files.find((f) => f.startsWith(prefix))).filter(Boolean);
const rest = files.filter((f) => !ordered.includes(f));
const queue = [...ordered, ...rest];
console.log(`待上传 ${queue.length} 张`);

for (const f of queue) {
  const buf = readFileSync(path.join(DIR, f));
  const { body, boundary } = multipart(f, buf);
  const r = await req('POST', '/admin/api/image/upload', {
    token,
    body,
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
  });
  console.log(`${f.slice(0, 46)} → ${r.status} ${r.text.slice(0, 60)}`);
}

// 回查 id：接口只回「上传成功」，photos 里要的是 {id, url}
const listRes = await req('GET', '/admin/api/image/list', { token });
const list = JSON.parse(listRes.text)?.data || [];
const byName = new Map(list.map((x) => [x.name, x]));

const photos = [];
for (const f of queue) {
  const row = byName.get(f) || list.find((x) => x.name && x.name.includes(f.slice(0, 30)));
  if (!row) {
    console.warn('⚠ 回查不到 id：', f);
    continue;
  }
  photos.push({ id: row.id, url: `/image/raw/${row.id}` });
}
console.log('photos =', JSON.stringify(photos));

const save = await req('POST', '/admin/api/setting/public', {
  token,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ invite: { photos } }),
});
console.log('保存 photos：', save.status, save.text.slice(0, 120));

const pub = await req('GET', '/config/public');
const cfg = JSON.parse(pub.text)?.data;
console.log('生效照片数：', (cfg?.invite?.photos || []).length);
