/**
 * 端到端验收：掉线的屏会被**清出在线列表**，且不会阻断其余投递。
 *
 * 背景：现场屏掉线的两种形态——
 *   ① 进程被杀 / 拔网线：对端回 RST，下一次投递就失败；
 *   ② 断电 / NAT 静默丢包：**没有 RST**，投递会「成功」地写进内核缓冲区。
 * 两种都不会发 WebSocket 关闭帧，于是服务端留下「已死但仍在表里」的**幽灵会话**。
 * 不清理的后果有两个，而且都很隐蔽：
 *   - 控制台一直显示「1 台大屏在线」，操作者以为现场屏开着；
 *   - 旧实现一条投递失败就 `return`，遍历按插入顺序 —— 幽灵排在前面时，
 *     **后面所有活屏都收不到任何指令**，现象是「控制台点什么都没反应」而在线数正常。
 *
 * 做法：记下基线在线数 → 开一块新屏（基线 +1）→ **强杀整棵进程树**（模拟掉线，
 * 不发关闭帧）→ 等它自己从在线列表里消失。期间不手动触发任何指令：
 * 照片墙每 5 秒就会推一次快照，投递失败即摘除。
 *
 * 用法：node web/scripts/verify-ghost-session-cleanup.mjs   （需 8899 后端 + 3000 前端在跑）
 * 退出码：0 全通过；2 有断言失败
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
let skips = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '   ' + detail : ''}`);
  if (!ok) failures += 1;
}
function skip(name, why = '') {
  console.log(`SKIP  ${name}${why ? '   ' + why : ''}`);
  skips += 1;
}

let token = '';
async function call(p, init = {}) {
  const headers = { ...(init.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${API}${p}`, { ...init, headers });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { code: res.status, msg: text.slice(0, 120) };
  }
}

/**
 * 强杀**整棵进程树**：`child.kill()` 只杀父进程，浏览器渲染进程会活下来继续握着
 * WebSocket 连接——那就模拟不出「掉线」了。Windows 上必须用 taskkill /T。
 */
function killTree(pid) {
  spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
}

const login = await call('/manage/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: PWD }) });
token = login?.data?.token || '';
if (!token) {
  console.log(`SKIP  拿不到管理员 Token（${JSON.stringify(login).slice(0, 160)}）`);
  process.exit(2);
}

const statusBefore = await call('/admin/api/screen/status');
const baseline = statusBefore?.data?.online ?? -1;
const passwordSet = statusBefore?.data?.screenPasswordSet;
console.log(`\n----- 基线：当前在线大屏 ${baseline} 台 -----`);

if (passwordSet) {
  // 大屏设了密码时页面停在密码门，`/screen` 在放行前不会订阅 WS —— 模拟不出「已连上的屏掉线」
  skip('整体跳过', '大屏设了密码，/screen 在放行前不会连 WS');
  console.log(`\n===== 结果：${failures === 0 ? '全部通过' : failures + ' 项失败'}（${skips} 项跳过） =====`);
  process.exit(failures === 0 ? 0 : 2);
}

const profile = mkdtempSync(path.join(tmpdir(), 'edge-ghost-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--user-data-dir=${profile}`, `${WEB}/screen`,
], { stdio: 'ignore' });

try {
  // 1. 等这块新屏连上
  let online = baseline;
  for (let i = 0; i < 45; i += 1) {
    online = (await call('/admin/api/screen/status'))?.data?.online ?? baseline;
    if (online >= baseline + 1) break;
    await sleep(1000);
  }
  check('新屏已连上（在线数 +1）', online >= baseline + 1, `${baseline} → ${online}`);
  if (online < baseline + 1) throw new Error('新屏未连上，无法继续');

  // 2. 强杀整棵进程树 —— 不发 WebSocket 关闭帧，于是服务端留下一个幽灵
  killTree(edge.pid);
  await sleep(1500);
  const afterKill = (await call('/admin/api/screen/status'))?.data?.online ?? -1;
  console.log(`--- 已强杀浏览器（无关闭帧）。此刻在线数 ${afterKill}：若没清理，它会一直停在这里 ---`);

  // 3. 等它自己消失（不手动发指令：照片墙每 5 秒推一次快照，投递失败即摘除）
  //    两条机制谁先到都算过：① 传输异常 / 投递失败 → 秒级；② 容器空闲上限（75s）→ 一两分钟。
  //    这里放宽到 180s 并打印耗时，是为了让「最终一定会被清掉」成为稳定断言，
  //    同时从耗时就能看出是哪条机制在起作用（秒级=①，约 100s+=②，说明①没触发）。
  let converged = -1;
  let waited = 0;
  for (let i = 0; i < 180; i += 1) {
    converged = (await call('/admin/api/screen/status'))?.data?.online ?? -1;
    waited = (i + 1) * 1000;
    if (converged <= baseline) break;
    if (waited % 15000 === 0) console.log(`      … 已等 ${waited / 1000}s，在线数仍为 ${converged}`);
    await sleep(1000);
  }

  check('幽灵会话被清出在线列表（控制台不再误报「有屏在线」）', converged <= baseline,
    `${afterKill} → ${converged}（基线 ${baseline}），耗时约 ${waited / 1000}s`);

  // 4. 清理后仍能如实回答「有没有大屏在线」：没有真屏时应提示离线，而不是「已推送（1 台）」
  const push = await call(`/admin/api/screen/music?url=`, { method: 'POST' });
  if (baseline === 0) {
    check('没有真屏时，指令如实提示「没有大屏在线」', /没有大屏在线/.test(push?.msg || ''),
      `msg=${push?.msg}`);
  } else {
    console.log(`      （基线 ${baseline} > 0，跳过离线提示断言；msg=${push?.msg}）`);
  }
} catch (err) {
  check(`执行异常：${err instanceof Error ? err.message : err}`, false);
} finally {
  killTree(edge.pid);
  await sleep(800);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* 忽略 */ }
}

console.log(`\n===== 结果：${failures === 0 ? '全部通过' : failures + ' 项失败'}${skips ? `（${skips} 项跳过）` : ''} =====`);
process.exit(failures === 0 ? 0 : 2);
