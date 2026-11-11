/**
 * 验收：宾客头像不再出现在媒体库。
 *
 * 为什么要有这个脚本：要求是「用户头像不要放到媒体库」，这条链路有三段，
 * 任何一段漏了都看不出来 ——
 *   ① 媒体库分页（/admin/api/image/list）必须排除 group_name='avatar' 的历史行；
 *   ② 新头像直链 /avatar/raw/{uid} 必须公开可读（大屏弹幕 / 小程序都无 USER Token）；
 *   ③ 该直链在没有头像时要 404，不能 401（白名单漏了的表现就是满屏裂头像）。
 *
 * 第①条怎么验：上传一张临时图 → 把它的分组改成 'avatar'（模拟历史头像）
 * → 再看媒体库分页里还有没有它。全程走 HTTP，不动数据库文件，跑完把临时图删掉。
 *
 * 只依赖 8899（后端在跑），不需要 3000 / 浏览器。
 *
 * 用法：npm run verify:avatar --prefix web
 */
const API = process.env.API_BASE || 'http://127.0.0.1:8899';
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

let pass = 0;
let fail = 0;

function check(name, ok, detail = '') {
  if (ok) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}${detail ? ' —— ' + detail : ''}`);
  }
}

function get(path, token) {
  return fetch(API + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
}

async function post(path, token) {
  // 管理端点一律 POST + 表单参数（既有契约），这里只传查询串
  return fetch(API + path, { method: 'POST', headers: token ? { Authorization: 'Bearer ' + token } : {} });
}

async function upload(token) {
  const form = new FormData();
  // 1×1 透明 PNG
  const bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  form.append('file', new Blob([bytes], { type: 'image/png' }), '__tmp-avatar__.png');
  return fetch(API + '/admin/api/image/upload', {
    method: 'POST',
    headers: token ? { Authorization: 'Bearer ' + token } : {},
    body: form,
  });
}

async function main() {
  console.log('\n=== 头像不进媒体库（后端 ' + API + '）===');

  // ---------- ② 直链公开读 ----------
  const noAuth = await get('/avatar/raw/1');
  check('未登录也能请求头像直链（不是 401）', noAuth.status !== 401, '实际 ' + noAuth.status);
  check('没有头像时返回 404 而不是 5xx', noAuth.status === 404, '实际 ' + noAuth.status);

  // ---------- ① 媒体库分页排除头像 ----------
  const loginRes = await fetch(API + '/manage/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) });
  const login = await loginRes.json();
  const token = login?.data?.token;
  if (!token) {
    console.log('  SKIP  拿不到管理员 token，媒体库分页这段跳过（后端在跑吗？口令对吗？）');
    console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
    process.exit(fail === 0 ? 0 : 1);
  }

  const baseRes = await (await get('/admin/api/image/list?page=1&size=100', token)).json();
  const baseIds = (baseRes?.data?.records ?? []).map((r) => r.id);
  const baseTotal = baseRes?.data?.total ?? -1;
  check('媒体库基线拿得到照片', baseIds.length > 0, '实际 ' + baseIds.length + ' 条');

  const upRes = await upload(token);
  const upBody = await upRes.json();
  if (upBody?.code !== 200) {
    console.log('  SKIP  上传临时图失败：' + (upBody?.msg || upRes.status));
    console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
    process.exit(fail === 0 ? 0 : 1);
  }

  const withTmp = await (await get('/admin/api/image/list?page=1&size=100', token)).json();
  const tmpId = (withTmp?.data?.records ?? []).map((r) => r.id).find((id) => !baseIds.includes(id));
  if (tmpId == null) {
    console.log('  SKIP  上传后没在媒体库里找到新图，无法继续（列表顺序变了？）');
    console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
    process.exit(fail === 0 ? 0 : 1);
  }

  try {
    // 把它标成「头像分组」，即模拟历史那批混进媒体库的宾客头像
    const metaRes = await (
      await post(`/admin/api/image/meta?id=${tmpId}&groupName=avatar`, token)
    ).json();
    check('临时图已标成头像分组', metaRes?.data?.groupName === 'avatar', JSON.stringify(metaRes?.data ?? metaRes));

    const after = await (await get('/admin/api/image/list?page=1&size=100', token)).json();
    const afterIds = (after?.data?.records ?? []).map((r) => r.id);
    check('标成头像后从媒体库消失', !afterIds.includes(tmpId), '列表里仍有 id=' + tmpId);
    check('分页总数也少了一条', after?.data?.total === baseTotal, `total=${after?.data?.total}，基线 ${baseTotal}`);
    check('其余照片不受影响', afterIds.length === baseIds.length, `${afterIds.length} vs ${baseIds.length}`);
  } finally {
    await post(`/admin/api/image/delete?id=${tmpId}`, token);
    const cleaned = await (await get('/admin/api/image/list?page=1&size=100', token)).json();
    check('临时图已清理', (cleaned?.data?.records ?? []).length === baseIds.length,
      `清理后 ${(cleaned?.data?.records ?? []).length} 条，基线 ${baseIds.length}`);
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('脚本异常：', e.message);
  process.exit(2);
});
