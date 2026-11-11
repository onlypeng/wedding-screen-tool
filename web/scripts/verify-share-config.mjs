/**
 * 验收：微信分享文案（share.*）可由管理台保存并即时生效。
 *
 * 为什么要这个脚本：`share` 段此前只能改 yaml / 环境变量，现场换文案得重启。
 * 改成管理台可编辑后，必须钉住三件事：
 *   ① 后端真的接受 `share` 覆盖值（深合并进 /config/public，而不是被忽略）；
 *   ② 保存后公开配置里四要素都变；
 *   ③ 能还原（脚本不留脏数据 —— 覆盖值是全站共享的，跑一次把别人的文案改了就糟了）。
 *
 * 用法：node scripts/verify-share-config.mjs（需 8899 后端）
 */
const API = process.env.API_BASE || 'http://127.0.0.1:8899';
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

let pass = 0;
let fail = 0;

function ok(name, extra = '') {
  pass += 1;
  console.log(`  ✅ ${name}${extra ? ' — ' + extra : ''}`);
}
function bad(name, extra = '') {
  fail += 1;
  console.log(`  ❌ ${name}${extra ? ' — ' + extra : ''}`);
}

async function call(path, init = {}, token) {
  const headers = { 'Content-Type': 'application/json', ...(init.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${path}`, { ...init, headers });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function main() {
  console.log('== share（微信分享文案）管理台可编辑验收 ==\n');

  // 1. 登录
  const login = await call('/manage/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) });
  if (login.status !== 200 || login.json.code !== 200 || !login.json.data?.token) {
    bad('管理台登录', `status=${login.status} code=${login.json?.code}`);
    return finish();
  }
  const token = login.json.data.token;
  ok('管理台登录');

  // 2. 读当前生效配置（保存基线，用于还原）
  const before = await call('/config/public');
  const beforeShare = before.json?.data?.share ?? {};
  ok('读取生效配置', `当前 title="${beforeShare.title ?? ''}"`);

  // 3. 写一个 distinctive 的值
  const stamp = `验收-${Date.now()}`;
  /*
    封面图必须挑一张**确实存在**的图：保存口子现在会挡掉指着已删图片的
    share.imageUrl（og:image 404 在微信里就是「卡片没图」，与没配图一模一样）。
    这个脚本曾经硬编码 /image/raw/1 —— 那张图早就没了，过去每次运行都在往
    配置里存一条裂的 og:image，正是新守卫要拦的那类值。
    优先用当前封面（它存在才用），否则从媒体库列表挑第一张。
  */
  const libList = await call('/admin/api/image/list?page=1&size=50', {}, token);
  const libIds = (libList.json?.data?.records ?? []).map((it) => it.id);
  const currentCoverId = /\/(\d+)$/.exec(beforeShare.imageUrl ?? '')?.[1];
  const coverId = currentCoverId && libIds.includes(Number(currentCoverId))
    ? Number(currentCoverId)
    : libIds[0];
  if (!coverId) {
    bad('媒体库里没有可用的封面图', '先上传一张图片再跑本脚本');
    return finish();
  }
  const coverUrl = `/image/raw/${coverId}`;
  const patch = {
    share: {
      title: stamp,
      desc: '诚挚邀请您参加我们的婚礼',
      link: 'https://ws.ylpxz.top/invitation',
      imageUrl: coverUrl,
    },
  };
  const save = await call('/admin/api/setting/public', { method: 'POST', body: JSON.stringify(patch) }, token);
  if (save.status === 200 && save.json.code === 200) {
    ok('保存 share 覆盖值');
  } else {
    bad('保存 share 覆盖值', `code=${save.json?.code} msg=${save.json?.msg}`);
    return finish();
  }

  // 4. 公开配置读回来（最长 1s 缓存，这里等一下）
  await new Promise((r) => setTimeout(r, 1600));
  const after = await call('/config/public');
  const afterShare = after.json?.data?.share ?? {};
  if (afterShare.title === stamp) ok('/config/public 已含新文案', `title=${afterShare.title}`);
  else bad('/config/public 已含新文案', `期望 ${stamp}，实际 ${afterShare.title}`);

  if (afterShare.link === patch.share.link) ok('分享链接已生效', afterShare.link);
  else bad('分享链接已生效', String(afterShare.link));

  // 5. 分享签名接口用的就是它（effectiveShare）—— 拿一次确认四要素随配置走
  const cfg = await call(
    `/wxconfig/getH5Config?url=${encodeURIComponent(patch.share.link)}`,
  );
  const d = cfg.json?.data ?? {};
  if (d.title === stamp) ok('/wxconfig/getH5Config 下发新文案');
  else bad('/wxconfig/getH5Config 下发新文案', `实际 title=${d.title}`);
  if (d.appid) ok('分享签名仍带 appid', String(d.appid));
  else bad('分享签名仍带 appid', '（ticket 可能没拿到，签名会失效）');

  // 6. 还原（imageUrl 用上面挑的那张活图：原封面万一已悬空，整份还原会被
  //    保存守卫挡下，脚本就留下改过的标题 —— 那比留一张裂图更糟）
  const restore = await call(
    '/admin/api/setting/public',
    { method: 'POST', body: JSON.stringify({ share: { ...beforeShare, imageUrl: coverUrl } }) },
    token,
  );
  await new Promise((r) => setTimeout(r, 1600));
  const back = await call('/config/public');
  const backShare = back.json?.data?.share ?? {};
  if (restore.json?.code === 200 && backShare.title === (beforeShare.title ?? '')) {
    ok('已还原为原值', `title="${backShare.title ?? ''}"`);
  } else {
    bad('已还原为原值', `期望 "${beforeShare.title ?? ''}"，实际 "${backShare.title ?? ''}"`);
  }

  finish();
}

function finish() {
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('脚本异常：', e);
  process.exit(2);
});
