/**
 * 三款互动小游戏端到端验收（需 8899 已在跑，不需要 3000）。
 *
 * 单测盖的是服务内部的状态机；这里盖的是「HTTP 接口真的通 + 运行态真的落库 +
 * 被拒绝时真的话说清楚」—— 尤其是最后一条：现场点不动按钮时，
 * 控制台上那句话是司仪唯一的线索，拼错就等于让人干瞪眼。
 *
 * 用法：node web/scripts/verify-games.mjs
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
  const admin = async (path, body) => {
    const res = await fetch(`${API}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? '{}' : JSON.stringify(body),
    });
    return res.json();
  };
  const adminGet = async (path) => {
    const res = await fetch(`${API}${path}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    });
    return res.json();
  };
  const state = async (kind) => (await fetch(`${API}/${kind}/state`)).json();

  // ------------------------------------------------------------------
  console.log('\n【1】初始态：三款都未开局，状态端点公开可读（无需 Token）');
  // 先收摊：脚本是可复跑的，上一轮跑完会留下「第 N 轮已结束」的残局，
  // 不先清掉就会把「上次的轮次」误判成「这次自己开的局」（与 verify-shake-manual-round 同一个坑）。
  await admin('/admin/api/games/quiz/switch?on=true');
  await admin('/admin/api/games/catch/switch?on=true');
  await admin('/admin/api/games/vote/switch?on=true');
  for (const kind of ['quiz', 'catch', 'vote']) {
    await admin(`/admin/api/games/${kind}/clear`);
  }
  for (const kind of ['quiz', 'catch', 'vote']) {
    const s = await state(kind);
    check(`${kind} /state 公开读 200`, s?.code === 200, `code=${s?.code}`);
    check(`${kind} 初始 roundId=0（不会自己开局）`, s?.data?.roundId === 0, `roundId=${s?.data?.roundId}`);
  }

  // ------------------------------------------------------------------
  console.log('\n【2】默契问答：开题 → 答案不外泄 → 公布 → 结束');
  let r = await admin('/admin/api/games/quiz/start', {
    question: '新人的第一次约会是在？',
    options: ['电影院', '海边', '咖啡馆'],
    answerIndex: 2,
    durationSec: 20,
  });
  check('开题成功', r?.code === 200 && r?.data?.roundId === 1, r?.msg);
  check('题目已生效', r?.data?.question === '新人的第一次约会是在？', r?.data?.question);
  check('选项 3 个', r?.data?.options?.length === 3);
  check('未公布前 answerIndex=-1（答案不外泄）', r?.data?.answerIndex === -1, `answerIndex=${r?.data?.answerIndex}`);
  check('durationSec=20', r?.data?.durationSec === 20);

  let q = (await state('quiz')).data;
  check('本轮进行中', q?.running === true);

  r = await admin('/admin/api/games/quiz/start', { question: '再来一题' });
  check('本轮进行中再点开始会被拒（不静默）', r?.code !== 200 || /正在进行中/.test(r?.msg || ''), r?.msg);

  r = await admin('/admin/api/games/quiz/reveal');
  check('公布答案后 answerIndex 带出正确值', r?.data?.answerIndex === 2, `answerIndex=${r?.data?.answerIndex}`);

  r = await admin('/admin/api/games/quiz/stop');
  check('结束本轮（running=false）', r?.data?.running === false);

  // ------------------------------------------------------------------
  console.log('\n【3】接福气：开轮 → 现场开关关掉即收摊');
  r = await admin('/admin/api/games/catch/start', { durationSec: 15 });
  check('开轮成功', r?.code === 200 && r?.data?.roundId === 1, r?.msg);
  check('时长生效 15s', r?.data?.durationSec === 15);

  r = await admin('/admin/api/games/catch/switch?on=false');
  check('暂停玩法', r?.code === 200 && /暂停/.test(r?.msg || ''), r?.msg);
  await sleep(1200); // 越过 2 个 tick
  let c = (await state('catch')).data;
  check('暂停后已收摊（roundId=0，大屏不会永远挂着榜单）', c?.roundId === 0, `roundId=${c?.roundId}`);
  check('enabled=false 下发到客户端', c?.enabled === false, `enabled=${c?.enabled}`);

  r = await admin('/admin/api/games/catch/switch?on=true');
  check('恢复开放', r?.code === 200 && /开放/.test(r?.msg || ''));
  await sleep(1200);
  c = (await state('catch')).data;
  check('恢复后仍是未开局（不会自己开轮）', c?.roundId === 0 && c?.enabled === true);

  r = await admin('/admin/api/games/catch/start', { durationSec: 15 });
  check('再次开轮成功', r?.data?.roundId === 1);
  r = await admin('/admin/api/games/catch/clear');
  check('收摊（roundId 归零）', r?.data?.roundId === 0, r?.msg);

  // ------------------------------------------------------------------
  console.log('\n【4】心动投票：发起 → 结束即公布');
  r = await admin('/admin/api/games/vote/start', {
    question: '婚后第一顿饭谁做？',
    optionA: '新郎',
    optionB: '新娘',
    durationSec: 30,
  });
  check('发起投票成功', r?.code === 200 && r?.data?.roundId === 1, r?.msg);
  check('话题生效', r?.data?.question === '婚后第一顿饭谁做？');
  check('两个选项都在', r?.data?.optionA === '新郎' && r?.data?.optionB === '新娘');
  check('未结束时 revealed=false', r?.data?.revealed === false);

  r = await admin('/admin/api/games/vote/stop');
  check('结束并公布（revealed=true）', r?.data?.revealed === true, r?.msg);
  check('结束后 running=false', r?.data?.running === false);

  r = await admin('/admin/api/games/vote/clear');
  check('收起投票', r?.data?.roundId === 0);

  // ------------------------------------------------------------------
  console.log('\n【5】控制台状态带三款游戏的合取值');
  const status = (await adminGet('/admin/api/screen/status'))?.data;
  check('status 带 quizEnabled', typeof status?.quizEnabled === 'boolean', `quizEnabled=${status?.quizEnabled}`);
  check('status 带 catchEnabled', typeof status?.catchEnabled === 'boolean', `catchEnabled=${status?.catchEnabled}`);
  check('status 带 voteEnabled', typeof status?.voteEnabled === 'boolean', `voteEnabled=${status?.voteEnabled}`);

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
  console.log(fail === 0 ? 'RESULT: PASS' : 'RESULT: FAIL');
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => {
  console.log('脚本异常：', e);
  process.exit(3);
});
