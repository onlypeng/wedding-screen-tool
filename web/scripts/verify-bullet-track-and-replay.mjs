/**
 * 端到端验收：大屏弹幕的「轨道避让」与「刷新/重连回放」。
 *
 * 背景（为什么需要两个新行为）：
 *   ① 原实现是 `Math.floor(Math.random() * 7)` 随机选轨道。弹幕稀疏时看不出来，
 *      但敬酒、抽奖这类环节几十个人同时发，随机必然把两条塞进同一条轨道 ——
 *      速度相近、间距为零，现场看上去就是一团糊字。
 *   ② 实时弹幕只投给「当时在线」的连接。屏幕刷新、切全屏、Wi-Fi 抖动期间的弹幕
 *      本来会永久丢失，屏上静止一片，看着像坏了。
 *
 * 本脚本验证：
 *   ① **同轨道不叠字**：瞬时灌入 14 条，逐帧采样 DOM 几何，同一条轨道上
 *      任意两条的可见矩形不得相交（容差 1px 用于贴边）；
 *   ② **轨道会分散**：首帧同时在场的那批必须落在不同的 top 上（不再挤一条）；
 *   ③ **检测器自检（反证）**：故意克隆一个与在屏弹幕重叠的节点，采样器必须报出来 ——
 *      否则「0 重叠」可能只是没看见，而不是真的没叠；
 *   ④ **刷新回放**：reload 后本地去重表清空，屏上应在数秒内重新出现
 *      `/bullet/recent` 返回的那几条历史弹幕。
 *
 * ⚠️ ⑤ 会真的按一次「清屏」（这是它的验证对象），而清屏时刻会被写进回放下界，
 *    所以跑完之后 ④ 就再没有历史弹幕可放了。想再验一次 ④：重启后端（复位内存里的
 *    清屏时刻），或在小程序再发几条新弹幕。
 *
 * 用法：node web/scripts/verify-bullet-track-and-replay.mjs   （需 8899 后端 + 3000 前端）
 * 退出码：0 全通过；2 环境不满足；3 脚本异常
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';
const WEB = process.env.SCREEN_WEB || 'http://127.0.0.1:3000';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 9269;
const PWD = process.env.ADMIN_PWD || 'test-admin-pwd';
const WATCHDOG_MS = Number(process.env.WATCHDOG_MS || 240000);

/** 瞬时灌入的条数：正好两轮 7 轨道，能同时压到「避让」与「排队」两条路径 */
const BURST_TEXTS = [
  '祝新人百年好合，永结同心',
  '今天的新娘真漂亮呀',
  '早生贵子，幸福美满',
  '郎才女貌，天生一对',
  '执子之手，与子偕老',
  '愿你们的日子甜甜蜜蜜',
  '喜结良缘，白头偕老',
  '新婚大喜，万事如意',
  '愿爱意常在心间',
  '恭喜恭喜，百年好合',
  '祝你们前程似锦',
  '相濡以沫，举案齐眉',
  '幸福长长久久',
  '永浴爱河，琴瑟和鸣',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

// ---------------------------------------------------------------- 前置：后端 + 弹幕开关
const login = await (await fetch(`${API}/manage/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ pwd: PWD }),
})).json();
const token = login?.data?.token;
if (!token) {
  console.log('SKIP  拿不到管理员 token（后端 8899 在跑吗？）');
  process.exit(2);
}
const auth = { Authorization: `Bearer ${token}` };
const apiPost = (p) => fetch(`${API}${p}`, { method: 'POST', headers: auth }).then((r) => r.json());
const apiGet = (p) => fetch(`${API}${p}`, { headers: auth }).then((r) => r.json());

const before = (await apiGet('/admin/api/screen/status')).data;
const restoreTo = before?.bulletEnabled ?? true;
/** 回放数据源：脚本据此校验「屏上出现的正是历史弹幕」 */
const recent = (await (await fetch(`${API}/bullet/recent?limit=20`)).json())?.data ?? [];

await apiPost('/admin/api/screen/bullet-switch?enabled=true');
await sleep(200);

// ---------------------------------------------------------------- 浏览器
const profile = mkdtempSync(path.join(tmpdir(), 'edge-bullet-track-'));
const edge = spawn(EDGE, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank',
], { stdio: 'ignore' });
const killTree = (pid) => spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
const watchdog = setTimeout(() => {
  console.log('\n!! 看门狗触发：脚本超时，清理后退出');
  killTree(edge.pid);
  process.exit(3);
}, WATCHDOG_MS);
watchdog.unref?.();

/**
 * 在**文档加载前**把 WebSocket 换成记录版：业务代码 `new WebSocket(url)` 拿到的仍是
 * 真实实例（只是顺手存进 `window.__wsHook`），于是脚本可以在页面内直接调用
 * `socket.onmessage(...)` 模拟收到一条弹幕 —— 不用伪造 JWT、也不用真的走小程序发一条。
 */
const WS_HOOK = `(() => {
  const Orig = window.WebSocket;
  window.__hookRan = (window.__hookRan || 0) + 1;
  window.__wsHook = [];
  const Patched = function (url, protocols) {
    const sock = arguments.length > 1 ? new Orig(url, protocols) : new Orig(url);
    try { window.__wsHook.push(sock); } catch (e) { /* ignore */ }
    return sock;
  };
  Patched.prototype = Orig.prototype;
  Patched.CONNECTING = 0; Patched.OPEN = 1; Patched.CLOSING = 2; Patched.CLOSED = 3;
  window.WebSocket = Patched;
})();`;

try {
  for (let i = 0; ; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) })).ok) break;
    } catch {
      /* 继续等 */
    }
    if (i > 40) throw new Error('DevTools 未就绪');
    await sleep(250);
  }
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const wsUrl = list.find((t) => t.type === 'page').webSocketDebuggerUrl;
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
    }
  });
  await new Promise((res, rej) => {
    ws.addEventListener('open', res);
    ws.addEventListener('error', rej);
  });
  const send = (method, params = {}, sid) =>
    new Promise((resolve, reject) => {
      const mid = ++id;
      pending.set(mid, { resolve, reject });
      const p = { id: mid, method, params };
      if (sid) p.sessionId = sid;
      ws.send(JSON.stringify(p));
    });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await send('Page.enable', {}, sessionId);
  await send('Runtime.enable', {}, sessionId);
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  }, sessionId);
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', {
      expression: expr,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    }, sessionId);
    if (r.exceptionDetails) return { __err: r.exceptionDetails.exception?.description };
    return r.result.value;
  };

  // 先打开页面、再注册「文档加载前注入」、然后 reload：
  // 顺序反过来（注册 → navigate）在部分 Edge 版本上会出现新文档没执行注入的情况，
  // 实测 `window.__wsHook` 恒为空数组，表现为「拿不到 socket」而并非真的没连。
  await send('Page.navigate', { url: `${WEB}/screen` }, sessionId);
  await sleep(800);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: WS_HOOK }, sessionId);
  await ev('location.reload()');

  const waitFor = async (expr, timeout = 40000) => {
    const deadline = Date.now() + timeout;
    for (;;) {
      if (await ev(expr)) return true;
      if (Date.now() > deadline) return false;
      await sleep(400);
    }
  };

  console.log('\n============ ① 大屏就绪 ============');
  const ready = await waitFor(
    `document.querySelector('[data-testid="bullet-layer"]')?.getAttribute('data-enabled') === '1'`,
  );
  check('大屏弹幕层处于开放态', ready, ready ? '' : 'data-enabled 始终不是 1');
  if (!ready) throw new Error('大屏没进入开放态，后续无用例可跑');

  const sockReady = await waitFor(
    `(window.__wsHook || []).some((s) => String(s.url).includes('/ws/') && typeof s.onmessage === 'function')`,
    20000,
  );
  check('页面内能拿到大屏 WS 实例（驱动弹幕用）', sockReady,
    `hookRan=${await ev('window.__hookRan')} n=${await ev('(window.__wsHook||[]).length')}`);

  // 采样器：每条在屏弹幕的 top（轨道键）与可见矩形
  await ev(`(() => {
    window.__sample = () => {
      const out = [];
      document.querySelectorAll('.bullet-item').forEach((el) => {
        const r = el.getBoundingClientRect();
        out.push({
          top: el.style.top,
          left: Math.round(r.left),
          right: Math.round(r.right),
          text: el.querySelector('.bullet-text')?.textContent || '',
        });
      });
      return out;
    };
    return 1;
  })()`);

  /** 一对矩形是否水平相交（容差 1px：贴边不算叠） */
  const intersects = (a, b) => a.left < b.right - 1 && a.right > b.left + 1;
  /** 统计一帧内的同轨道重叠对数 */
  const frameOverlaps = (frame) => {
    const hits = [];
    for (let i = 0; i < frame.length; i += 1) {
      for (let j = i + 1; j < frame.length; j += 1) {
        if (frame[i].top !== frame[j].top) continue;
        if (intersects(frame[i], frame[j])) hits.push([frame[i], frame[j]]);
      }
    }
    return hits;
  };

  console.log('\n============ ② 瞬时高峰：同轨道不叠字 ============');
  const burst = await ev(`(() => {
    const sock = (window.__wsHook || []).find((s) => String(s.url).includes('/ws/') && typeof s.onmessage === 'function');
    if (!sock) return { ok: false, reason: 'no-socket', hooks: (window.__wsHook || []).length };
    ${JSON.stringify(BURST_TEXTS)}.forEach((text, i) => {
      sock.onmessage({ data: JSON.stringify({
        code: 1,
        msg: '发送弹幕',
        data: JSON.stringify({ nickName: '验收' + (i + 1), url: '', text }),
      }) });
    });
    return { ok: true, sent: ${JSON.stringify(BURST_TEXTS)}.length };
  })()`);
  check('页面内 WS 实例可驱动（灌入弹幕）', burst?.ok === true, JSON.stringify(burst));

  const frames = [];
  const startedAt = Date.now();
  while (Date.now() - startedAt < 9000) {
    const frame = await ev('window.__sample()');
    if (Array.isArray(frame)) frames.push(frame);
    await sleep(120);
  }

  const allHits = [];
  let peakFrame = [];
  frames.forEach((frame) => {
    if (frame.length > peakFrame.length) peakFrame = frame;
    allHits.push(...frameOverlaps(frame));
  });
  const peakInFrame = peakFrame.length;
  /** 峰值那一帧用了多少条不同轨道（随机分配时长期只有 1~2 条） */
  const tracksPeak = new Set(peakFrame.map((it) => it.top)).size;
  const sentSeen = new Set(
    frames.flat().filter((it) => BURST_TEXTS.includes(it.text)).map((it) => it.text),
  ).size;

  check(`瞬时灌入 ${BURST_TEXTS.length} 条后屏上确有弹幕`, peakInFrame > 0, `峰值在场 ${peakInFrame} 条`);
  check(
    '同轨道任意两条从未水平相交（0 叠字）',
    allHits.length === 0,
    allHits.length === 0
      ? `${frames.length} 帧采样 / 峰值 ${peakInFrame} 条`
      : `重叠 ${allHits.length} 次，例：${JSON.stringify(allHits[0])}`,
  );
  check(
    '同时在场的那批分散在多条轨道（不再挤同一条）',
    tracksPeak >= Math.min(5, peakInFrame),
    `峰值帧 ${peakInFrame} 条落在 ${tracksPeak} 条轨道`,
  );
  check('灌入的弹幕确实上过屏', sentSeen >= BURST_TEXTS.length - 2, `识别到 ${sentSeen}/${BURST_TEXTS.length} 条`);

  console.log('\n============ ③ 检测器自检（反证）============');
  // 采样窗口 9 秒 > 单条 6 秒行程，此时早先灌入的那批已经飘完。
  // 自检需要「在屏的一对」，所以先补一条再克隆。
  await ev(`(() => {
    const sock = (window.__wsHook || []).find((s) => String(s.url).includes('/ws/') && typeof s.onmessage === 'function');
    if (!sock) return 0;
    sock.onmessage({ data: JSON.stringify({ code: 1, msg: 'x', data: JSON.stringify({ nickName: '自检', url: '', text: '这条用来做重叠检测器的自检' }) }) });
    return 1;
  })()`);
  await sleep(600);
  const planted = await ev(`(() => {
    const src = document.querySelector('.bullet-item');
    if (!src) return 'no-item';
    const r = src.getBoundingClientRect();
    const clone = src.cloneNode(true);
    clone.setAttribute('data-planted', '1');
    clone.style.animation = 'none';
    clone.style.transform = 'translateX(' + (r.left + 10) + 'px)';
    src.parentElement.appendChild(clone);
    return 'ok';
  })()`);
  const plantedHits = planted === 'ok' ? frameOverlaps((await ev('window.__sample()')) || []) : [];
  await ev(`document.querySelectorAll('[data-planted="1"]').forEach((e) => e.remove())`);
  check(
    '故意造一条重叠能被采样器抓到（否则「0 叠字」不算数）',
    plantedHits.length >= 1,
    planted === 'ok' ? `抓到 ${plantedHits.length} 对` : planted,
  );

  console.log('\n============ ④ 刷新后回放最近弹幕 ============');
  const expectTexts = new Set(recent.map((it) => (it.text || '').trim()).filter(Boolean));
  await ev('location.reload()');
  const backReady = await waitFor(
    `document.querySelector('[data-testid="bullet-layer"]')?.getAttribute('data-enabled') === '1'`,
    40000,
  );
  check('刷新后弹幕层重新进入开放态', backReady);

  // 回放是逐条投放（520ms 一条），且每条只飘 6 秒 —— 只看最后一帧会漏掉前面几条，
  // 所以累积整个窗口内出现过的文本并集。
  const seenReplay = new Set();
  const replayDeadline = Date.now() + 12000;
  while (Date.now() < replayDeadline) {
    const texts = await ev(`[...document.querySelectorAll('.bullet-text')].map((e) => e.textContent.trim())`);
    if (Array.isArray(texts)) texts.forEach((t) => seenReplay.add(t));
    if (seenReplay.size >= Math.min(3, expectTexts.size)) break;
    await sleep(400);
  }
  const replayed = [...seenReplay];

  const hit = replayed.filter((t) => expectTexts.has(t));
  // 库里没有历史弹幕时（比如上一次跑完把库清空了），这条没有可比对的对象，按跳过处理
  if (expectTexts.size === 0) {
    check('刷新回放：接口暂无历史弹幕，跳过内容比对', true, '先在小程序发几条弹幕再跑这一步');
  } else {
    check(
      '刷新后屏上出现历史弹幕（回放生效）',
      hit.length >= 1,
      `屏上 ${replayed.length} 条，其中 ${hit.length} 条来自 /bullet/recent：${hit.slice(0, 3).join(' / ')}`,
    );
    check(
      '回放内容确实来自接口而非随机拼凑',
      hit.length === replayed.length,
      `${hit.length}/${replayed.length} 命中`,
    );
  }

  console.log('\n============ ⑤ 清屏后不再把已清掉的弹幕放回来 ============');
  // 真实场景：司仪按「清屏」，被清掉的弹幕如果还能被刷新/重连回放回来，等于清屏没清。
  const beforeClear = ((await (await fetch(`${API}/bullet/recent?limit=20`)).json())?.data ?? []).length;
  const cleared = await apiPost('/admin/api/screen/clear-bullet');
  await sleep(600);
  const afterClear = ((await (await fetch(`${API}/bullet/recent?limit=20`)).json())?.data ?? []).length;
  check('清屏接口返回 200', cleared?.code === 200, cleared?.msg || '');
  check(
    '清屏后回放列表清空（刷新不会把清掉的弹幕再放一遍）',
    afterClear === 0,
    `清屏前 ${beforeClear} 条 → 清屏后 ${afterClear} 条`,
  );

  console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
} catch (err) {
  console.error('\n脚本异常：', err?.message || err);
  fail += 1;
} finally {
  clearTimeout(watchdog);
  killTree(edge.pid);
  // 还原现场开关（脚本自己改过）
  await apiPost(`/admin/api/screen/bullet-switch?enabled=${restoreTo ? 'true' : 'false'}`).catch(() => {});
}

process.exit(fail === 0 ? 0 : 1);
