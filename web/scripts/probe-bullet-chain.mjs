/**
 * 探针：大屏弹幕开关链路（纯 HTTP，不起浏览器）。
 *
 * 现场现象是「后台大屏控制里的弹幕开关点了没反应 / 状态不同步」，先分清是
 * **接口不听话**还是**前端读错字段**。
 *
 * 用法：node web/scripts/probe-bullet-chain.mjs
 */
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('拿不到管理员 token');
  process.exit(2);
}
const auth = { Authorization: `Bearer ${token}` };
const get = async (p) => (await fetch(`${API}${p}`, { headers: auth })).json();
const post = async (p) => (await fetch(`${API}${p}`, { method: 'POST', headers: auth })).json();

const brief = (s) =>
  s && s.data
    ? {
        bulletEnabled: s.data.bulletEnabled,
        bulletEnabledDefault: s.data.bulletEnabledDefault,
        online: s.data.online,
        previews: s.data.previews,
        lifecycle: s.data.lifecycle,
      }
    : { code: s?.code, msg: s?.msg };

console.log('① status 初始：', brief(await get('/admin/api/screen/status')));

const off = await post('/admin/api/screen/bullet-switch?enabled=false');
console.log('② switch(false)：', { code: off.code, msg: off.msg, data: off.data });
console.log('   status：', brief(await get('/admin/api/screen/status')));

const setting = await get('/manage/setting');
console.log('③ /manage/setting send-bullet：', setting?.data?.features?.sendBullet ?? setting?.data?.features);

const on = await post('/admin/api/screen/bullet-switch?enabled=true');
console.log('④ switch(true)：', { code: on.code, msg: on.msg, data: on.data });
console.log('   status：', brief(await get('/admin/api/screen/status')));

const reset = await post('/admin/api/screen/bullet-reset');
console.log('⑤ bullet-reset：', { code: reset.code, msg: reset.msg, data: reset.data });
console.log('   status：', brief(await get('/admin/api/screen/status')));

const clear = await post('/admin/api/screen/clear-bullet');
console.log('⑥ clear-bullet：', { code: clear.code, msg: clear.msg, data: clear.data });

const state = await get('/config/screen-state');
console.log('⑦ /config/screen-state：', JSON.stringify(state?.data ?? state).slice(0, 300));
