/**
 * 大屏图层静态校验（**不需要起 8899 / 3000**，可直接进 CI）。
 *
 * <p>为什么需要它：`web/scripts/` 下 50 多个脚本全都要起服务 + headless Edge，
 * 现场改一行 CSS 想快速确认「有没有把层级改坏 / 有没有把性能硬约束弄丢」时，
 * 起两个服务跑一遍要几分钟，而且那几个脚本本身就有采样抖动（见 MEMORY 里
 * 「多个脚本会随机红，判是不是回归必须复跑 2~3 次」）。小程序侧早就有
 * `miniprogram/tools/verify-ui.js` 这种纯静态检查，大屏侧一直是空白。
 *
 * <p>这里查的五类问题**共同点是「不报错、不崩、只是效果不对」**——
 * 正是最需要机器兜住的那一类：
 *
 * <ol>
 *   <li><b>图层层级序</b>：互动玩法（摇一摇 / 默契问答 / 接福气 / 心动投票）必须压在
 *       弹幕之上、视频之下。层级是「谁盖谁」的唯一表达，改错的表现是「弹幕横穿游戏卡片」
 *       这种只在真实叠加时才看得见的毛病，从数值上却很好断言。</li>
 *   <li><b>性能硬约束</b>：`.shake-*` / 各游戏图层 / `@keyframes shake|quiz|catch|vote*` 子树
 *       禁止 `filter` / `backdrop-filter` / `mix-blend-mode`。这些子树是**每帧都在动**的，
 *       一旦引入模糊会退化成每帧重算（实测 ≈240–280ms/帧 vs 无模糊 ≈18ms/帧）。
 *       `.bgfx-aurora` 一族同理（它在背景层，也一直在动）。</li>
 *   <li><b>类名闭环</b>：TSX 里写死的 `shake-*` / `quiz-*` / `catch-*` / `vote-*` 类
 *       必须在 globals.css 里有定义，否则样式静默丢失（不报错、只是没效果）。</li>
 *   <li><b>禁止渐变文字</b>：`-webkit-background-clip: text` + `color: transparent`
 *       在不支持的环境里会退化成一整段透明文字（大屏一旦这样就是「内容整体消失」）。</li>
 * </ol>
 *
 * <p>用法：`node web/scripts/verify-screen-layers.mjs`
 * （或 `npm run verify:screen --prefix web`）。退出码 0 = 全过，1 = 有失败项。
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = path.resolve(WEB, '..');
// 四个路径都可用环境变量覆盖 —— 与 web/scripts 里其它脚本的 SCREEN_API / SCREEN_WEB 同款约定。
// 它的用处是**反向验证**：给一份「故意改坏」的临时夹具，确认这个检查器真的会红
// （不会红的检查器等于没有），而不必去动仓库里的真文件。
const env = (key, fallback) => process.env[key] || fallback;
const CSS_PATH = env('SCREEN_CSS', path.join(WEB, 'src/app/globals.css'));
const SHAKE_TSX = env('SCREEN_SHAKE_TSX', path.join(WEB, 'src/components/screen/ShakeOverlay.tsx'));
const QUIZ_TSX = env('SCREEN_QUIZ_TSX', path.join(WEB, 'src/components/screen/QuizOverlay.tsx'));
const CATCH_TSX = env('SCREEN_CATCH_TSX', path.join(WEB, 'src/components/screen/CatchOverlay.tsx'));
const VOTE_TSX = env('SCREEN_VOTE_TSX', path.join(WEB, 'src/components/screen/VoteOverlay.tsx'));

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
  ok ? (pass += 1) : (fail += 1);
};

// ---------------------------------------------------------------------------
// 极简 CSS 块解析：只剥注释后按花括号计数
// ---------------------------------------------------------------------------
// 为什么敢手写而不是上 postcss：脚本要能在没装依赖的环境里跑（CI 里只 checkout 源码）。
// 需要的信息只有「哪个选择器的块里有什么声明」和「它在不在 @keyframes 里」，
// 括号计数足够，且不会像正则那样被嵌套块（@media / @keyframes 的百分比步）截断。
function parseBlocks(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks = [];
  const stack = [];
  let buf = '';
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '{') {
      stack.push(buf.trim());
      buf = '';
    } else if (ch === '}') {
      const prelude = stack.pop() ?? '';
      const body = buf;
      buf = '';
      const parent = stack[stack.length - 1] ?? '';
      if (prelude.startsWith('@keyframes')) {
        blocks.push({ kind: 'keyframes', name: prelude.replace('@keyframes', '').trim(), body, at: [] });
      } else if (parent.startsWith('@keyframes')) {
        blocks.push({
          kind: 'step',
          name: parent.replace('@keyframes', '').trim(),
          body,
          at: [],
        });
      } else if (!prelude.startsWith('@')) {
        blocks.push({
          kind: 'rule',
          selectors: prelude.split(',').map((s) => s.trim()).filter(Boolean),
          body,
          at: [...stack],
        });
      }
      // 其它 at-rule（@media / @font-face …）本身没有声明，丢掉即可；
      // 里面的规则已经在上面按 parent 归类时生成过了。
    } else {
      buf += ch;
    }
  }
  return blocks;
}

const css = readFileSync(CSS_PATH, 'utf8');
const blocks = parseBlocks(css);
const rules = blocks.filter((b) => b.kind === 'rule');

/** 选择器 → 顶层 z-index（只认顶层：@media 里的重排是响应式覆盖，不是基准层级） */
const zBySelector = new Map();
for (const r of rules) {
  if (r.at.length > 0) continue;
  const m = r.body.match(/z-index\s*:\s*(-?\d+)/);
  if (!m) continue;
  for (const s of r.selectors) if (!zBySelector.has(s)) zBySelector.set(s, Number(m[1]));
}

/** 所有选择器里出现过的类名（用于「TSX 用到的类有没有定义」） */
const definedClasses = new Set();
for (const r of rules) {
  for (const s of r.selectors) {
    for (const m of s.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)) definedClasses.add(m[1]);
  }
}

console.log(`已解析 ${rules.length} 条规则 / ${blocks.length} 个块（${path.relative(REPO, CSS_PATH).replace(/\\/g, '/')}）`);

// ---------------------------------------------------------------------------
// ① 图层层级序
// ---------------------------------------------------------------------------
// 这张表就是「谁盖谁」的权威定义，也是 docs 与代码注释里反复出现的那串数字。
// 顺序改了必须同时改这里和 docs，改不动就说明改漏了对方。
console.log('\n[1] 图层层级序');
const LAYERS = [
  ['.screen-carousel', '照片墙'],
  ['.bullet-layer', '弹幕'],
  ['.shake-layer', '摇一摇'],
  ['.quiz-layer', '默契问答'],
  ['.catch-layer', '接福气'],
  ['.vote-layer', '心动投票'],
  ['.video-layer.video-window', '视频(居中窗口)'],
  ['.video-layer.video-full', '视频(整屏)'],
  ['.video-gate', '视频解锁提示'],
  ['.announce-bar', '主持人公告'],
  ['.winner-mask', '中奖名单'],
  ['.pw-gate', '大屏密码门'],
];
const zRows = LAYERS.map(([sel, name]) => ({ sel, name, z: zBySelector.get(sel) }));
for (const r of zRows) {
  check(`${r.name}（${r.sel}）有 z-index`, typeof r.z === 'number', typeof r.z === 'number' ? `z=${r.z}` : '未找到');
}
console.log(`  ${zRows.map((r) => `${r.name} ${r.z ?? '?'}`).join(' < ')}`);
const asc = zRows.every((r, i) => i === 0 || (r.z > zRows[i - 1].z));
check(
  '层级严格递增（照片墙 < 弹幕 < 摇一摇 < 问答 < 接福气 < 投票 < 视频 < 公告 < 名单 < 密码门）',
  asc,
);
// 这一条是互动玩法图层的核心契约，单列出来是为了失败时一眼看到是**哪一层**压错了。
const z = Object.fromEntries(zRows.map((r) => [r.name, r.z]));
check('摇一摇(12) 在弹幕之上、视频之下 —— 半屏榜单不该盖住视频', z['摇一摇'] > z['弹幕'] && z['摇一摇'] < z['视频(居中窗口)']);
// 三款新玩法同理：数字只见于 CSS，靠这一行把「13/14/15 夹在弹幕与视频之间」钉住
for (const name of ['默契问答', '接福气', '心动投票']) {
  check(`${name}(${z[name]}) 在弹幕之上、视频之下`, z[name] > z['弹幕'] && z[name] < z['视频(居中窗口)']);
}

// ---------------------------------------------------------------------------
// ② 性能硬约束：动画子树里禁止模糊
// ---------------------------------------------------------------------------
// ⚠️ 「有没有 blur」是开关，半径几乎无关 —— 所以这里查的是**存在性**，
// 大小写与空格都算命中（`filter:none` / `filter: blur(0)` 除外，那是关掉不是开启）。
console.log('\n[2] 动画子树内禁止 filter / backdrop-filter / mix-blend-mode');
const FORBIDDEN = ['filter', 'backdrop-filter', 'mix-blend-mode'];
const isBlurring = (body) =>
  FORBIDDEN.some((prop) => {
    const re = new RegExp(`(?:^|[;{\\s])${prop}\\s*:\\s*([^;}]+)`, 'g');
    for (const m of body.matchAll(re)) {
      const val = m[1].trim().toLowerCase();
      if (val !== 'none' && !/^blur\(\s*0(px)?\s*\)$/.test(val)) return true;
    }
    return false;
  });
const SUBTREES = [
  { label: '摇一摇（.shake-*）', sel: /\.shake-/, kf: /^shake/ },
  { label: '默契问答（.quiz-*）', sel: /\.quiz-/, kf: /^quiz/ },
  { label: '接福气（.catch-*）', sel: /\.catch-/, kf: /^catch/ },
  { label: '心动投票（.vote-*）', sel: /\.vote-/, kf: /^vote/ },
  { label: '光雾（.bgfx-aurora*）', sel: /\.bgfx-aurora/, kf: /aurora/i },
];
for (const tree of SUBTREES) {
  const offenders = blocks
    .filter((b) => (b.kind === 'rule' ? b.selectors.some((s) => tree.sel.test(s)) : tree.kf.test(b.name ?? '')))
    .filter((b) => isBlurring(b.body))
    .map((b) => (b.kind === 'rule' ? b.selectors.join(',') : `@keyframes ${b.name}`));
  check(`${tree.label} 子树内无模糊`, offenders.length === 0, offenders.length ? offenders.join(' | ') : '干净');
}

// ---------------------------------------------------------------------------
// ④ 类名闭环
// ---------------------------------------------------------------------------
console.log('\n[3] TSX 用到的类与 globals.css 的定义闭环');
// 只取「字符串字面量里写死的部分」：模板串里的 ${...} 先替换成空格，
// 因此 `shake-layer${on ? ' is-on' : ''}` 会得到 `shake-layer  is-on` 两个确定类。
const definiteClasses = (src) => {
  const out = new Set();
  for (const m of src.matchAll(/className=(?:"([^"]*)"|\{'([^']*)'\}|\{`([^`]*)`\})/g)) {
    const raw = (m[1] ?? m[2] ?? m[3] ?? '').replace(/\$\{[^}]*\}/g, ' ');
    for (const token of raw.split(/\s+/)) if (token) out.add(token);
  }
  return out;
};
for (const [file, src, re] of [
  ['ShakeOverlay.tsx', readFileSync(SHAKE_TSX, 'utf8'), /^(shake-|is-)/],
  ['QuizOverlay.tsx', readFileSync(QUIZ_TSX, 'utf8'), /^(quiz-|is-)/],
  ['CatchOverlay.tsx', readFileSync(CATCH_TSX, 'utf8'), /^(catch-|is-)/],
  ['VoteOverlay.tsx', readFileSync(VOTE_TSX, 'utf8'), /^(vote-|is-)/],
]) {
  const used = [...definiteClasses(src)].filter((c) => re.test(c) && !c.endsWith('-'));
  const missing = used.filter((c) => !definedClasses.has(c));
  check(`${file} 的 ${used.length} 个类都有定义`, missing.length === 0, missing.length ? `缺 ${missing.join(', ')}` : '');
}

// ---------------------------------------------------------------------------
// ④ 禁止渐变文字
// ---------------------------------------------------------------------------
console.log('\n[4] 禁止渐变文字（background-clip: text + color: transparent）');
const gradientText = rules
  .filter((r) => /-webkit-background-clip\s*:\s*text/.test(r.body) && /(^|[;{\s])color\s*:\s*transparent/.test(r.body))
  .map((r) => r.selectors.join(','));
check('没有块同时使用两者', gradientText.length === 0, gradientText.length ? gradientText.join(' | ') : '干净');

console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
console.log(fail === 0 ? 'RESULT: PASS' : 'RESULT: FAIL');
process.exitCode = fail > 0 ? 1 : 0;
