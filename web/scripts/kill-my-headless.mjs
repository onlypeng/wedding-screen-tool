/**
 * 清理**本工作流自己的**无头 Edge 孤儿进程。
 *
 * <h3>为什么要有这个脚本</h3>
 * 验收脚本卡住时被硬杀（TaskStop / 超时 kill），`finally` 里的 `killTree` 不会执行，
 * 于是 Edge 变成孤儿进程留在系统里。累积十几个后（单个 300MB~500MB）机器被拖垮：
 * 脚本从 50s 变成挂 8 分钟，连 bash 都开始报 `unable to load netapi32.dll`。
 *
 * <h3>判定依据（唯一可靠的那条）</h3>
 * 只看**命令行里的 `--user-data-dir`**：我们的脚本一律把 profile 建在系统临时目录下，
 * 名字形如 `edge-flash-xxxx` / `edge-styles-xxxx`。**绝不按进程名或无标题批量杀**——
 * 用户真实 Edge 窗口的子进程同样没有标题，杀错了就是把人正在开的页面关掉。
 *
 * 用法：`node web/scripts/kill-my-headless.mjs [--dry]`
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const DRY = process.argv.includes('--dry');

/** 我们脚本建 profile 用的前缀（见各验收与诊断脚本里的 mkdtempSync 调用） */
const PREFIXES = [
  'edge-flash-',
  'edge-styles-',
  'edge-sw-',
  'edge-cfg-',
  'edge-comp-',
  'edge-fit-',
  'edge-fx-',
  'edge-photo-',
  'edge-diag-',
  'edge-auth-',
  'edge-modal-',
];

/** 扫临时目录，找出「我们自己建的」profile 目录（哪怕进程已死，目录还在） */
function ourProfileDirs() {
  let entries = [];
  try {
    entries = readdirSync(tmpdir());
  } catch {
    return [];
  }
  return entries
    .filter((name) => PREFIXES.some((p) => name.startsWith(p)))
    .map((name) => path.join(tmpdir(), name))
    .filter((dir) => {
      try {
        return statSync(dir).isDirectory();
      } catch {
        return false;
      }
    });
}

/** 用 wmic 拿「进程 → 命令行」，再用 profile 路径反查属于我们的 PID */
function headlessPids(profileDirs) {
  const r = spawnSync('wmic', ['process', 'where', "name='msedge.exe'", 'get', 'ProcessId,CommandLine', '/format:csv'], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  const out = (r.stdout || '').split(/\r?\n/);
  const mine = [];
  for (const line of out) {
    if (!line.includes('msedge.exe')) continue;
    const hit = profileDirs.find((d) => line.includes(d));
    if (!hit) continue;
    const pid = line.trim().split(',').pop();
    if (/^\d+$/.test(pid)) mine.push({ pid: Number(pid), profile: path.basename(hit) });
  }
  return mine;
}

const dirs = ourProfileDirs();
const mine = headlessPids(dirs);

console.log(`临时目录里我方 profile：${dirs.length} 个`);
console.log(`命令行命中我方 profile 的 msedge：${mine.length} 个`);
for (const m of mine) console.log(`  PID ${m.pid}  (${m.profile})`);

if (!mine.length) {
  console.log('没有我方孤儿进程，无需清理。');
  process.exit(0);
}
if (DRY) {
  console.log('--dry：仅列出，未杀。');
  process.exit(0);
}

let killed = 0;
for (const m of mine) {
  // 连整棵子树：Edge 的渲染/GPU 子进程都挂在同一个主进程下
  const r = spawnSync('taskkill', ['/pid', String(m.pid), '/T', '/F'], { stdio: 'ignore' });
  if (r.status === 0) killed += 1;
}
console.log(`已结束 ${killed}/${mine.length} 个（连子树）。`);
console.log('注意：profile 目录**不删**——用户真实 Edge 的子进程若共享过同名目录，删目录会出问题，留给系统清理。');
