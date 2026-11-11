/**
 * 三款游戏的 WS 推送端到端（需 8899 后端；不需要 3000）。
 *
 * 大屏的三个图层**只**通过 WebSocket 拿状态（不轮询 HTTP），所以「接口通」不等于
 * 「大屏收得到」。这脚本连上大屏那条 WS，开一轮游戏，看是否真的收到对应 code 的帧 ——
 * 收不到就是图层白做：司仪在控制台点得热火朝天，大屏一动不动。
 *
 * 用法：node web/scripts/verify-games-ws.mjs
 */
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WS_URL = process.env.SCREEN_WS || 'ws://127.0.0.1:8899/ws/weddingShow';
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) })).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token');
  process.exit(2);
}
const admin = async (p, body) => fetch(`${API}${p}`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify(body ?? {}),
}).then((r) => r.json()).catch(() => null);

const seen = new Map(); // code -> 帧数
const ws = new WebSocket(WS_URL);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve);
  ws.addEventListener('error', () => reject(new Error('WS 连接失败')));
  setTimeout(() => reject(new Error('WS 连接超时')), 10000);
});
console.log('已连上大屏 WS 通道');
ws.addEventListener('message', (e) => {
  try {
    const m = JSON.parse(String(e.data));
    if (typeof m?.code === 'number') seen.set(m.code, (seen.get(m.code) ?? 0) + 1);
  } catch { /* 非 JSON 帧忽略 */ }
});

/** 开一轮游戏 → 等推送 → 断言收到对应 code */
async function round(kind, code, startBody) {
  for (const k of ['quiz', 'catch', 'vote']) await admin(`/admin/api/games/${k}/clear`);
  seen.delete(code);
  await admin(`/admin/api/games/${kind}/start`, startBody);
  // 服务端按 500ms 节流推，开局时会立刻推一次；给 3 秒足够
  await sleep(3000);
  const n = seen.get(code) ?? 0;
  check(`${kind} 开轮后大屏收到 code ${code} 的推送`, n > 0, `${n} 帧`);
  await admin(`/admin/api/games/${kind}/clear`);
}

try {
  await round('quiz', 24, { question: 'WS 验收题', options: ['A', 'B'], answerIndex: 0, durationSec: 30 });
  await round('catch', 25, { durationSec: 30 });
  await round('vote', 26, { question: 'WS 验收投票', optionA: 'A', optionB: 'B', durationSec: 30 });

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
  console.log(fail === 0 ? 'RESULT: PASS' : 'RESULT: FAIL');
} finally {
  ws.close();
}
process.exit(fail === 0 ? 0 : 1);
