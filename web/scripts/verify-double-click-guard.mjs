/**
 * 端到端回归：后台按钮「连点 / 双击」不再重复触发功能。
 *
 * 用真实浏览器（Edge 无头 + CDP）驱动真实页面，统计**落到后端的写请求次数**，
 * 因此结论是「网络层看到了几次 DELETE / upload」，而不是「UI 看起来只动了一下」。
 *
 * 三个用例：
 *   A. 单条删除：二次确认按钮连点 → 只应有 1 次 `POST /media/delete`
 *   B. 上传：上传进行中「上传」按钮应禁用；期间的再次选文件应被忽略（只 1 次 `/media/upload`）
 *   C. 批量删除：确认按钮连点 + 连点若干次 → 每条 id 只应被删 1 次
 *
 * 前置：后端 8899（`--spring.profiles.active=test,sqlite`）与前端 3000 都已启动。
 * 用法：`node scripts/verify-double-click-guard.mjs`
 *      （可用 `ADMIN_PWD=xxx` 覆盖管理台口令，默认 test-admin-pwd）
 * 退出码：0 全通过；2 存在重复触发。
 *
 * 注意：脚本会自行创建 `ui-*` / `ui-upload-*` 测试数据并在结束时清理，
 * **不会触碰既有数据**（批量用例只勾选自己创建的 id）。
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = 'http://127.0.0.1:8899';
const WEB = 'http://127.0.0.1:3000';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9222;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!ok) failures += 1;
};

// ---------- 造一个合法 WAV ----------
function wav(seconds, sampleRate = 8000) {
  const dataLen = seconds * sampleRate * 2;
  const buf = Buffer.alloc(44 + dataLen);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataLen, 4); buf.write('WAVE', 8);
  buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24); buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write('data', 36); buf.writeUInt32LE(dataLen, 40);
  return buf;
}

const ADMIN_PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const login = await (await fetch(`${API}/manage/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pwd: ADMIN_PWD }) })).json();
const token = login?.data?.token;
if (!token) throw new Error('登录失败');
const auth = { Authorization: `Bearer ${token}` };

async function uploadViaApi(name) {
  const f = new FormData();
  f.append('file', new Blob([wav(1)], { type: 'audio/wav' }), name);
  const r = await (await fetch(`${API}/media/upload`, { method: 'POST', headers: auth, body: f })).json();
  if (r.code !== 200) throw new Error('预置上传失败: ' + JSON.stringify(r));
  return r.data.id;
}

const work = mkdtempSync(path.join(tmpdir(), 'ui-repro-'));
const bigWavPath = path.join(work, 'ui-upload-target.wav');
writeFileSync(bigWavPath, wav(12)); // ~192KB

// 待删除的目标项必须在进入页面**之前**就位，否则媒体库列表不会包含它
const delId = await uploadViaApi('ui-repro-delete.wav');
const batchIds = [await uploadViaApi('ui-repro-batch-a.wav'), await uploadViaApi('ui-repro-batch-b.wav')];
console.log(`[准备] 单删目标 id=${delId}；批删目标 id=${batchIds.join(',')}`);

// ---------- 起无头浏览器 ----------
const profile = mkdtempSync(path.join(tmpdir(), 'edge-repro-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });

for (let i = 0; ; i++) {
  try { if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) break; } catch { /* wait */ }
  if (i > 40) throw new Error('DevTools 端口未就绪');
  await sleep(250);
}

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result);
    } else if (msg.method) listeners.forEach((fn) => fn(msg));
  });
  const ready = new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', rej); });
  return {
    ready,
    send(method, params = {}) {
      const mid = ++id;
      return new Promise((resolve, reject) => {
        pending.set(mid, { resolve, reject });
        ws.send(JSON.stringify({ id: mid, method, params }));
      });
    },
    on(fn) { listeners.push(fn); },
    close() { ws.close(); },
  };
}

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const cdp = connect(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
await cdp.ready;

const isApi = (url) => /^https?:\/\/(localhost|127\.0\.0\.1):8899\//.test(url);
const writes = [];
cdp.on((msg) => {
  if (msg.method !== 'Network.requestWillBeSent') return;
  const { request } = msg.params;
  if (!isApi(request.url) || request.method === 'GET' || request.method === 'OPTIONS') return;
  writes.push({ method: request.method, path: request.url.replace(/^https?:\/\/[^/]+/, '') });
});

await cdp.send('Network.enable');
await cdp.send('Page.enable');
await cdp.send('Runtime.enable');
await cdp.send('DOM.enable');

async function evaluate(expression, awaitPromise = true) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval 失败');
  return r.result.value;
}

// ---------- 进入后台 + 媒体库 ----------
await cdp.send('Page.navigate', { url: `${WEB}/admin` });
await sleep(4000);
await evaluate(`localStorage.setItem('wedding_admin_token', ${JSON.stringify(token)}); 'ok'`);
await cdp.send('Page.reload');
await sleep(5000);
await evaluate(`
  (() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='媒体库'); if(b) b.click(); return !!b; })()
`);
await sleep(3000);

/* ================= 用例 A：二次确认删除防连点 ================= */
console.log('\n----- 用例 A：删除二次确认连点 -----');
const markA = writes.length;
const opened = await evaluate(`
  (() => {
    const li=[...document.querySelectorAll('li')].find(e=>e.textContent.includes('#${delId}'));
    if(!li) return 'row-not-found';
    const b=[...li.querySelectorAll('button')].find(x=>x.textContent.trim()==='删除');
    if(!b) return 'del-not-found';
    b.click(); return 'ok';
  })()
`);
check('打开删除确认弹窗', opened === 'ok', opened);
await sleep(400);

const first = await evaluate(`
  (() => {
    const d=document.querySelector('[role="dialog"]');
    if(!d) return null;
    const b=[...d.querySelectorAll('button')].find(x=>x.textContent.trim()==='删除');
    if(!b) return null;
    b.click();
    return 'clicked';
  })()
`);
check('点下「确认删除」', first === 'clicked', String(first));

// React 在事件处理器结束后才重渲染，故等一拍再读按钮状态
await sleep(60);
const stateAfterFirst = await evaluate(`
  (() => {
    const d=document.querySelector('[role="dialog"]');
    if(!d) return null;
    const btns=[...d.querySelectorAll('button')];
    const b=btns.find(x=>x.textContent.trim()==='处理中…') || btns[btns.length-1];
    return b ? { disabled: b.disabled, label: b.textContent.trim() } : null;
  })()
`);
check(
  '确认按钮进入「处理中…」并禁用（挡住后续连点）',
  stateAfterFirst && stateAfterFirst.disabled === true && stateAfterFirst.label === '处理中…',
  JSON.stringify(stateAfterFirst),
);

// 紧接着再点一次（此时按钮应为 disabled）
const second = await evaluate(`
  (() => {
    const d=document.querySelector('[role="dialog"]');
    if(!d) return 'dialog-closed';
    const btns=[...d.querySelectorAll('button')];
    const b=btns.find(x=>x.textContent.trim()==='处理中…') || btns.find(x=>x.textContent.trim()==='删除');
    if(!b) return 'no-confirm-btn';
    b.click();
    return { disabled: b.disabled, label: b.textContent.trim() };
  })()
`);
console.log('   紧接着的第二次点击 ->', JSON.stringify(second));
await sleep(2500);

const delCount = writes.slice(markA).filter((w) => w.path.startsWith('/media/delete')).length;
check('DELETE 只下发一次', delCount === 1, `实际 ${delCount} 次`);

/* ================= 用例 B：上传进行中不可重复触发 ================= */
console.log('\n----- 用例 B：上传防连点 -----');
// 限速，让上传在检查瞬间仍在进行
await cdp.send('Network.emulateNetworkConditions', {
  offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: 24 * 1024,
});

const doc = await cdp.send('DOM.getDocument', { depth: -1 });
const inputNode = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: 'input[type=file]' });
check('找到媒体库隐藏的文件输入', !!inputNode?.nodeId);

const markB = writes.length;
await cdp.send('DOM.setFileInputFiles', { files: [bigWavPath], nodeId: inputNode.nodeId });
await sleep(900);

const uploadBtn = await evaluate(`
  (() => {
    const b=[...document.querySelectorAll('button')].find(x=>['上传','上传中…'].includes(x.textContent.trim()));
    return b ? { disabled: b.disabled, label: b.textContent.trim() } : null;
  })()
`);
check('上传中「上传」按钮被禁用', uploadBtn && uploadBtn.disabled === true && uploadBtn.label === '上传中…', JSON.stringify(uploadBtn));

// 上传途中再选一次同一文件（模拟连点/重复选）
try {
  await cdp.send('DOM.setFileInputFiles', { files: [bigWavPath], nodeId: inputNode.nodeId });
} catch (err) {
  console.log('   （重复选文件被浏览器/驱动拒绝，本身即说明不会二次触发）', err.message.slice(0, 60));
}
// 等上传结束
for (let i = 0; i < 40; i++) {
  await sleep(1000);
  const btn = await evaluate(`
    (() => { const b=[...document.querySelectorAll('button')].find(x=>['上传','上传中…'].includes(x.textContent.trim())); return b?b.textContent.trim():null; })()
  `);
  if (btn === '上传') break;
}
const upCount = writes.slice(markB).filter((w) => w.path.startsWith('/media/upload')).length;
check('上传期间重复选文件被忽略（只 1 次 upload）', upCount === 1, `实际 ${upCount} 次`);

await cdp.send('Network.emulateNetworkConditions', {
  offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
});

/* ================= 用例 C：批量删除防连点 ================= */
console.log('\n----- 用例 C：批量删除连点 -----');
const markC = writes.length;
// 进批量模式并只勾选本次的 2 条测试数据（绝不动用户既有数据）
const entered = await evaluate(`
  (() => {
    const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='批量管理');
    if(!b) return 'no-batch-btn';
    b.click(); return 'ok';
  })()
`);
check('进入批量模式', entered === 'ok', String(entered));
await sleep(800);

const checked = await evaluate(`
  (() => {
    const ids=${JSON.stringify(batchIds)};
    let n=0;
    for (const id of ids) {
      const li=[...document.querySelectorAll('li')].find(e=>e.textContent.includes('#'+id));
      if(!li) continue;
      const cb=li.querySelector('input[type=checkbox]');
      if(cb && !cb.checked){ cb.click(); n++; }
    }
    return n;
  })()
`);
check('勾选 2 条测试数据', checked === 2, `实际 ${checked}`);

await evaluate(`
  (() => { const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='批量删除'); if(b) b.click(); return !!b; })()
`);
await sleep(500);
await evaluate(`
  (() => {
    const d=document.querySelector('[role="dialog"]');
    const b=d && [...d.querySelectorAll('button')].find(x=>x.textContent.trim()==='批量删除');
    if(b) b.click(); return !!b;
  })()
`);
await sleep(60);
const batchState = await evaluate(`
  (() => {
    const d=document.querySelector('[role="dialog"]');
    if(!d) return null;
    const btns=[...d.querySelectorAll('button')];
    const b=btns.find(x=>x.textContent.trim()==='处理中…') || btns[btns.length-1];
    return b?{disabled:b.disabled,label:b.textContent.trim()}:null;
  })()
`);
check('批量删除确认按钮进入处理中并禁用', batchState && batchState.disabled === true, JSON.stringify(batchState));
// 再连点几次
for (let i = 0; i < 3; i++) {
  await evaluate(`
    (() => { const d=document.querySelector('[role="dialog"]'); if(!d) return false;
      const btns=[...d.querySelectorAll('button')];
      const b=btns.find(x=>x.textContent.trim()==='处理中…')||btns[btns.length-1];
      if(b) b.click(); return true; })()
  `);
  await sleep(40);
}
await sleep(3000);

const cWrites = writes.slice(markC).filter((w) => w.path.startsWith('/media/delete'));
const perId = {};
for (const w of cWrites) {
  const id = new URLSearchParams(w.path.split('?')[1] || '').get('id');
  perId[id] = (perId[id] || 0) + 1;
}
check(
  '每条只被删除一次（无重复）',
  batchIds.every((id) => perId[String(id)] === 1),
  JSON.stringify(perId),
);

/* ================= 清理 ================= */
const list = await (await fetch(`${API}/media/list?kind=audio`)).json();
for (const m of list.data || []) {
  if (m.name.startsWith('ui-repro-') || m.name.startsWith('ui-upload-')) {
    await fetch(`${API}/media/delete?id=${m.id}`, { method: 'POST', headers: auth });
    console.log(`[清理] media id=${m.id} ${m.name}`);
  }
}

console.log(`\n==== ${failures === 0 ? '全部通过' : failures + ' 项失败'} ====`);
cdp.close();
edge.kill();
await sleep(500);
try { rmSync(profile, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true }); } catch { /* 忽略 */ }
process.exit(failures === 0 ? 0 : 2);
