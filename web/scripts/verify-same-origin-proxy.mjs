/**
 * 同源部署自检：**前端端口上的后端路径**是否真的被转发到后端（2026-11-05）。
 *
 * <h3>为什么要有这个脚本</h3>
 * 现场症状：外网用域名打开管理台，输密码后只显示「登录失败，请检查网络后重试」。
 *
 * 根因是两处叠加，且**在本机完全复现不出来**：
 *   ① `src/lib/config.ts` 的 `toViewerHost()` 会把 `http://localhost:8899`
 *      改写成**同源**（浏览器不直连 8899），本意靠 `next.config.mjs` 的 rewrites 转发；
 *   ② 但 rewrites 里**漏了 `/manage/*`** ⇒ 请求落到 Next，返回 404 HTML ⇒
 *      前端 `res.json()` 解析失败 ⇒ 登录页只剩一句「检查网络」，
 *      而后端日志里**一条请求都没有**（请求根本没到 8899），看着像网络故障。
 *
 * 本机之所以正常：`toViewerHost()` 命中 `localhost/127.0.0.1` 会提前返回原值直连 8899。
 *
 * <h3>所以断言必须打在「前端端口」上</h3>
 * 查后端端口永远是通过的。这里逐条请求 `:3000` 上的后端路径，
 * 用「**不是 404 HTML**」来区分「被转发到后端」和「Next 自己回了 404」。
 *
 * 用法：node scripts/verify-same-origin-proxy.mjs
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

const WEB = process.env.WEB_ORIGIN || 'http://127.0.0.1:3000';
const ROOT = path.resolve(import.meta.dirname, '..');
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) { pass += 1; console.log(`  ✓ ${name}${extra ? ' · ' + extra : ''}`); }
  else { fail += 1; console.log(`  ✗ ${name}${extra ? ' · ' + extra : ''}`); }
};

const config = readFileSync(path.join(ROOT, 'next.config.mjs'), 'utf8');
const clientConfig = readFileSync(path.join(ROOT, 'src/lib/config.ts'), 'utf8');

console.log('\n===== ① 静态：rewrites 覆盖了管理台用到的全部路径段 =====');
/*
  这几个是 `request<>()` 里出现的全部首段（`/admin/api`、`/media`、`/image`、
  `/config`、`/wxconfig`、`/manage`、`/activity`）。少一条就是「某个功能外网 404」，
  而且只在换 host 后才暴露。
*/
for (const seg of ['/admin/api/:path*', '/config/:path*', '/media/:path*',
  '/image/raw/:path*', '/image/thumb/:path*', '/wxconfig/:path*',
  '/manage/:path*', '/activity/:path*']) {
  check(`rewrites 含 ${seg}`, config.includes(`source: '${seg}'`));
}

/*
  ★ 图片**列表**接口必须单独登记（2026-11-06 补）。

  `/image/raw` / `/image/thumb` 只解决「拿到地址之后能不能取图」；而大屏是**先要列表**
  （`/image/screen-list`，失败再回退 `/image/list`）。漏这两条时：两个请求都变 404 HTML
  ⇒ `applyList` 一次都没跑过 ⇒ `images` 为空 ⇒ **大屏上只有动态背景、一张照片都没有**。
  症状与「raw 没转发」完全不同（那种是裂图），所以必须分开钉。
*/
for (const seg of ['/image/screen-list', '/image/list']) {
  check(`rewrites 含 ${seg}`, config.includes(`source: '${seg}'`));
}

/*
  互动玩法的公开读端点（2026-11-06）：管理台「互动控制台」挂载时拉 /quiz/state 等，
  同源相对路径 ⇒ 没 rewrite 就是 404 HTML，控制台永远显示「未开始」。
*/
for (const seg of ['/quiz/:path*', '/catch/:path*', '/vote/:path*', '/shake/:path*']) {
  check(`rewrites 含 ${seg}`, config.includes(`source: '${seg}'`));
}

console.log('\n===== ② 静态：同源改写必须带端口（location.host，不是 hostname） =====');
check('config.ts 用 window.location.host 拼同源地址',
  clientConfig.includes('window.location.host}') , '');
check('没有再退回只用 hostname（会把端口丢掉）',
  !/\$\{scheme\}:\/\/\$\{hostname\}/.test(clientConfig));

console.log('\n===== ③ 运行时：前端端口上的后端路径不是 404 =====');
/*
  「不是 404」是关键判据：Next 自己回 404 时是 `text/html`，
  真正被转发到后端时无论成功失败都是 JSON（`application/json`）。
  所以这里按 content-type 判定，比看状态码更稳 —— 后端 401 也说明转发成功了。
*/
async function probe(label, pathname, init) {
  let res;
  try {
    res = await fetch(WEB + pathname, init);
  } catch (e) {
    check(label, false, 'ERR ' + e.message);
    return null;
  }
  const ct = res.headers.get('content-type') || '';
  const body = await res.text();
  return { status: res.status, ct, body };
}

const login = await probe('登录', '/manage/login', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ pwd: PWD }),
});
check('/manage/login 被转发到后端并登录成功',
  login?.status === 200 && login.ct.includes('json') && login.body.includes('"token"'),
  `${login?.status} ${login?.ct}`);

const pub = await probe('公开配置', '/config/public');
check('/config/public 被转发（200 + JSON）',
  pub?.status === 200 && pub.ct.includes('json'),
  `${pub?.status} ${pub?.ct}`);

// 无 token 访问管理接口：后端应回 401 JSON；若 Next 回 404 HTML 说明 rewrite 漏了
const adminApi = await probe('管理接口', '/admin/api/image/list');
check('/admin/api/* 被转发（401 JSON，而不是 404 HTML）',
  adminApi?.status === 401 && adminApi.ct.includes('json'),
  `${adminApi?.status} ${adminApi?.ct}`);

const act = await probe('活动接口', '/activity/getActivityPrizes');
/*
  这个接口无参时后端回 **400**（缺 code），不是 401 —— 但只要**回到了后端**就说明转发通了。
  所以判据只认「JSON 且不是 404」：404 才是 Next 自己的 HTML。
*/
check('/activity/* 被转发（后端 JSON，而不是 404 HTML）',
  act?.ct.includes('json') && act?.status !== 404,
  `${act?.status} ${act?.ct}`);

const wxcfg = await probe('微信签名', '/wxconfig/getH5Config?url=' + encodeURIComponent('http://x/y'));
check('/wxconfig/* 被转发（JSON，而不是 404 HTML）',
  wxcfg?.ct.includes('json'), `${wxcfg?.status} ${wxcfg?.ct}`);

/*
  ★ 大屏照片墙的取数链路（2026-11-06）：列表 → 直链。
  这两步都成立，大屏才可能出照片；只测其中一步会漏掉「有地址但没列表」那种全黑。
*/
const wall = await probe('大屏照片墙列表', '/image/screen-list');
const wallData = (() => { try { return JSON.parse(wall?.body || '{}')?.data; } catch { return null; } })();
check('/image/screen-list 被转发（200 + JSON 数组）',
  wall?.status === 200 && wall.ct.includes('json') && Array.isArray(wallData),
  `${wall?.status} ${wall?.ct} 条数=${Array.isArray(wallData) ? wallData.length : '非数组'}`);

const imgList = await probe('图片整包列表', '/image/list');
const imgData = (() => { try { return JSON.parse(imgList?.body || '{}')?.data; } catch { return null; } })();
check('/image/list 被转发（200 + JSON 数组，大屏的兜底路径）',
  imgList?.status === 200 && imgList.ct.includes('json') && Array.isArray(imgData),
  `${imgList?.status} ${imgList?.ct} 条数=${Array.isArray(imgData) ? imgData.length : '非数组'}`);

if (Array.isArray(wallData) && wallData.length > 0) {
  const id = wallData[0].id;
  const raw = await probe('照片直链', `/image/raw/${id}`);
  check(`/image/raw/{id} 被转发并回图（id=${id}）`,
    raw?.status === 200 && raw.ct.startsWith('image/'), `${raw?.status} ${raw?.ct}`);
}

// 互动玩法状态（2026-11-06）：必须回 JSON，而不是 Next 的 404 HTML
for (const kind of ['quiz', 'catch', 'vote']) {
  const g = await probe(`${kind} 状态`, `/${kind}/state`);
  check(`/${kind}/state 被转发（JSON）`, g?.ct.includes('json'), `${g?.status} ${g?.ct}`);
}

console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
process.exit(fail ? 1 : 0);
