/**
 * 摇一摇「司仪手动开轮」端到端验收（需 8899 + 3000 已在跑）。
 *
 * 覆盖的是单测盖不到的那半边：HTTP 接口真的通、运行态真的落库、
 * 500ms 的 tick 真的按新模式推进轮次。
 *
 * 用法：node web/scripts/verify-shake-manual-round.mjs
 */
const API = process.env.API || 'http://127.0.0.1:8899';
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;

function check(name, ok, extra = '') {
  if (ok) {
    pass++;
    console.log(`  ✅ ${name}${extra ? ' — ' + extra : ''}`);
  } else {
    fail++;
    console.log(`  ❌ ${name}${extra ? ' — ' + extra : ''}`);
  }
}

async function main() {
  const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
  const token = login?.data?.token;
  if (!token) {
    console.log('登录失败，拿不到 ADMIN token');
    process.exit(2);
  }
  const admin = async (path, method = 'POST') => {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}` },
    });
    return res.json();
  };
  const shake = async () => (await fetch(`${API}/shake/state`)).json();

  console.log('\n【1】初始态：默认自动循环');
  let status = (await admin('/admin/api/screen/status', 'GET'))?.data;
  check('status 带 shakeManual 字段', typeof status?.shakeManual === 'boolean',
    `shakeManual=${status?.shakeManual}`);
  check('默认自动（false）', status?.shakeManual === false);

  console.log('\n【2】切手动：先收摊回到干净态，再放开也不该自动开局');
  // 注意：切手动**不会**掐掉正在跑的那一轮（那是设计，不是 bug）——
  // 所以这里先暂停一次让服务端收摊（roundId 归零），才能观察「手动模式下会不会自动开局」。
  let r = await admin('/admin/api/screen/shake-manual?manual=true');
  check('shake-manual 返回 true', r?.data === true, r?.msg);
  await admin('/admin/api/screen/shake-switch?enabled=false');
  await sleep(1200); // 等 tick 收摊
  let s = await shake();
  check('暂停后已收摊（roundId=0）', s?.data?.roundId === 0, `roundId=${s?.data?.roundId}`);
  await admin('/admin/api/screen/shake-switch?enabled=true');

  await sleep(2500); // 越过 5 个 tick
  s = await shake();
  check('手动模式 + 已开放 ⇒ 仍不开局（等司仪点）', s?.data?.roundId === 0, `roundId=${s?.data?.roundId}`);
  check('state 里 manual=true 已下发', s?.data?.manual === true);
  check('玩法本身仍是开放的（enabled=true）', s?.data?.enabled === true);

  console.log('\n【3】司仪点「开始新一轮」');
  r = await admin('/admin/api/screen/shake-start');
  check('返回 200', r?.code === 200, r?.msg);
  check('文案说清开始了', /已开始/.test(r?.msg || ''), r?.msg);
  s = await shake();
  const startedRoundId = s?.data?.roundId;
  check('已开局且 running=true', s?.data?.roundId > 0 && s?.data?.running === true,
    `roundId=${s?.data?.roundId} running=${s?.data?.running}`);

  console.log('\n【4】重复点「开始」应被拒绝并说明原因');
  r = await admin('/admin/api/screen/shake-start');
  check('仍返回 200（不当错误）', r?.code === 200);
  check('文案点出「正在进行中」', /正在进行中/.test(r?.msg || ''), r?.msg);
  s = await shake();
  check('轮次没被重置（还是刚才那一轮）', s?.data?.roundId === startedRoundId,
    `roundId=${s?.data?.roundId}`);

  console.log('\n【5】司仪点「结束本轮」：立刻结算');
  r = await admin('/admin/api/screen/shake-stop');
  check('文案说清结束了', /已结束/.test(r?.msg || ''), r?.msg);
  s = await shake();
  check('running=false', s?.data?.running === false);
  check('榜单仍在（冻结展示）', Array.isArray(s?.data?.ranking));

  console.log('\n【6】结算后要停住：等 8 秒（> FREEZE_MS）也不自动开下一轮');
  const before = (await shake())?.data?.roundId;
  await sleep(8000);
  s = await shake();
  check('roundId 没变（没自动接下一轮）', s?.data?.roundId === before, `${before} → ${s?.data?.roundId}`);
  check('running 仍是 false', s?.data?.running === false);

  console.log('\n【7】切回自动：应自动开下一轮');
  r = await admin('/admin/api/screen/shake-manual?manual=false');
  check('shake-manual 返回 false', r?.data === false, r?.msg);
  await sleep(1500);
  s = await shake();
  check('已自动开下一轮且 running=true', s?.data?.running === true,
    `roundId=${s?.data?.roundId} running=${s?.data?.running}`);
  check('manual=false 已下发', s?.data?.manual === false);

  console.log('\n【8】未授权访问必须被挡（这些端点不在 jwt 白名单）');
  const anon = await fetch(`${API}/admin/api/screen/shake-start`, { method: 'POST' });
  check('无 Token 调 shake-start 不是 200', anon.status !== 200 || (await anon.json())?.code !== 200,
    `HTTP ${anon.status}`);

  console.log('\n【9】收尾：恢复自动 + 开放状态');
  await admin('/admin/api/screen/shake-manual?manual=false');
  await admin('/admin/api/screen/shake-switch?enabled=true');
  status = (await admin('/admin/api/screen/status', 'GET'))?.data;
  check('shakeManual 已复位为 false', status?.shakeManual === false);

  console.log(`\n结果：${pass} 通过 / ${fail} 失败\n`);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('脚本异常：', e);
  process.exit(3);
});
