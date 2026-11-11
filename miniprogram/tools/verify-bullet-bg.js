/**
 * 弹幕页「氛围背景」一致性校验（零依赖，默认不需要起服务）。
 *
 * 用法：node miniprogram/tools/verify-bullet-bg.js
 *
 * 氛围背景是**三处各写一份**的东西：
 *   ① `utils/siteConfig.ts` 的 `BG_KINDS` 白名单（决定哪些值是合法的）；
 *   ② `styles/tokens.wxss` §16 的 `--wb-bg-{kind}-wash/glow-a/glow-b/mote` 色板；
 *   ③ `pages/bullet/bullet.wxss` 的 `.wb-bg--{kind}` 染色规则。
 * 少一处都不会报错 —— 页面只是「没背景」或「底色是白的」，肉眼极易当成没事发生。
 * 这里把三处钉在一起：将来加一种背景，三处必须同改。
 *
 * 另外一条是踩过的坑，一并钉住：WXML 里写 `class="wb-bg wb-bg--{{bgKind}}"` 这种
 * **拼接类名**，会被 `verify-ui.js` [5] 提取成一个叫 `wb-bg--` 的类 ⇒ 每次跑校验都红。
 * 正确做法是类名整体由 TS 算好（这里用 `{{bgClass}}`），本脚本守住这条。
 *
 * 职责边界：**本脚本只管氛围背景**。图片 mode / 底色 / 不许下载这些已经交给
 * 全站版的 `tools/verify-images.js`（它扫所有页面），别在这里再写一份 —— 两处各写一份
 * 迟早改一处漏一处。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', 'miniprogram');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
/** 解析样式/源码前必须先剥注释：注释里出现的示例类名 / 变量名会污染断言 */
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
    console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
    ok ? (pass += 1) : (fail += 1);
};

const siteSrc = strip(read('utils/siteConfig.ts'));
const tokenSrc = strip(read('styles/tokens.wxss'));
const bulletWxss = strip(read('pages/bullet/bullet.wxss'));
const bulletWxml = read('pages/bullet/bullet.wxml').replace(/<!--[\s\S]*?-->/g, '');

// ---------------------------------------------------------------- ① 白名单
console.log('\n============ ① siteConfig.ts 的 BG_KINDS 白名单 ============');
const kindsBlock = siteSrc.match(/export const BG_KINDS = \[([\s\S]*?)\] as const/);
const kinds = kindsBlock
    ? (kindsBlock[1].match(/'([a-z]+)'/g) || []).map((s) => s.replace(/'/g, ''))
    : [];
check('BG_KINDS 存在且非空', kinds.length > 0, `${kinds.length} 项: ${kinds.join(',')}`);

/** none 的语义是「不要氛围」，所以它不在色板里 */
const themed = kinds.filter((k) => k !== 'none');
check('白名单含 none（语义：不铺氛围层）', kinds.indexOf('none') >= 0);

// ---------------------------------------------------------------- ② tokens 色板
console.log('\n============ ② tokens.wxss §16：每种都得有 4 个色值 ============');
const missingVars = [];
for (const kind of themed) {
    for (const suf of ['wash', 'glow-a', 'glow-b', 'mote']) {
        if (tokenSrc.indexOf(`--wb-bg-${kind}-${suf}:`) < 0) missingVars.push(`--wb-bg-${kind}-${suf}`);
    }
}
check(`${themed.length} 种背景 × 4 个色值全部就位`, missingVars.length === 0, missingVars.join(', '));

// ---------------------------------------------------------------- ③ bullet.wxss 染色规则
console.log('\n============ ③ bullet.wxss：每种都得有「底色 + 两团光晕 + 漂浮色」 ============');
const missingRules = [];
for (const kind of themed) {
    if (bulletWxss.indexOf(`.wb-bg--${kind} {`) < 0) missingRules.push(`缺少 .wb-bg--${kind} 底色`);
    for (const part of ['glow--a', 'glow--b']) {
        if (bulletWxss.indexOf(`.wb-bg--${kind} .wb-bg__${part}`) < 0) {
            missingRules.push(`${kind} 没给 ${part} 染色`);
        }
    }
    // 爱心走字形（给 color），其余 8 种走圆点（给 background-color）
    const sel = `.wb-bg--${kind} .wb-bg__${kind === 'hearts' ? 'glyph' : 'mote'}`;
    if (bulletWxss.indexOf(sel) < 0) missingRules.push(`${kind} 没给漂浮元素上色`);
}
check(`${themed.length} 种背景的染色规则齐全`, missingRules.length === 0, missingRules.join('；'));

check('氛围层绝不能吃点击（pointer-events: none）', /pointer-events:\s*none/.test(bulletWxss));
check('光晕不用 filter: blur（小程序上代价极高）', !/filter:\s*blur/.test(bulletWxss));
/**
 * 按**括号计数**切出每个 `@keyframes` 块。
 *
 * 不能用 `/@keyframes[\s\S]*?var\(--/` 这种一把梭的正则：非贪婪也会一路吃到文件末尾的
 * 任意 `var(--`（这个文件里有几十个），于是「关键帧里没变量」永远判成失败 ——
 * 断言自己变成假红源，比没有断言还糟。
 */
function keyframeBlocks(src) {
    const out = [];
    const re = /@keyframes[^{]*\{/g;
    let m;
    while ((m = re.exec(src)) !== null) {
        let i = re.lastIndex;
        let depth = 1;
        while (i < src.length && depth > 0) {
            if (src[i] === '{') depth += 1;
            else if (src[i] === '}') depth -= 1;
            i += 1;
        }
        out.push(src.slice(m.index, i));
    }
    return out;
}

const kfBlocks = keyframeBlocks(bulletWxss);
const kfWithVar = kfBlocks.filter((b) => /var\(--/.test(b));
check(
    '关键帧里不出现 CSS 变量（低版本基础库不稳）',
    kfBlocks.length > 0 && kfWithVar.length === 0,
    `共 ${kfBlocks.length} 段关键帧`
);

// ④ 图片规则 —— 移交给 tools/verify-images.js（全站统一检查，弹幕页是其中一部分）。

// ---------------------------------------------------------------- ⑤ 类名不能拼接
console.log('\n============ ⑤ WXML 不能出现拼接类名（verify-ui.js [5] 会把它读成 wb-bg--） ============');
check('不存在 wb-bg--{{…}} 这种拼接', !/class="[^"]*wb-bg--\{\{/.test(bulletWxml));
const bgRoot = bulletWxml.match(/<view class="([^"]*)"[^>]*wx:if="\{\{bgKind != 'none'\}\}"/);
check(
    '氛围层根节点用静态 wb-bg + 整体类名变量',
    Boolean(bgRoot) && /\bwb-bg\b/.test(bgRoot[1]) && /\{\{bgClass\}\}/.test(bgRoot[1]),
    bgRoot ? bgRoot[1] : '未找到氛围层根节点'
);

// ⑥ 照片不开放本地留存 —— 也归 tools/verify-images.js 第 ④ 节管（它扫所有页面脚本）。

// ---------------------------------------------------------------- ⑦ 真实下发值（可选）
console.log('\n============ ⑦ /config/public 真实下发的 background 必须落在白名单 ============');
const API = process.env.SCREEN_API || 'http://127.0.0.1:8899';

void (async () => {
    let kind = null;
    try {
        const res = await fetch(`${API}/config/public`);
        const json = await res.json();
        kind = json && json.data && json.data.screen ? json.data.screen.background : null;
    } catch {
        // 后端没起就跳过：静态部分已经全部校验过了，这不是本链路的失败
    }
    if (kind == null) {
        console.log(`  - 跳过（拿不到 ${API}）`);
    } else {
        check(`真实 background="${kind}" 在白名单里`, kinds.indexOf(kind) >= 0, `白名单 ${kinds.join(',')}`);
    }

    console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
    process.exitCode = fail === 0 ? 0 : 1;
})();
