/**
 * 小程序全站 `<image>` 规则校验（零依赖，不需要起服务）。
 *
 * 用法：node miniprogram/tools/verify-images.js
 *
 * 这个文件管的是**两条跨页面的硬规则**，它们都是「少一处不会报错、
 * 只会悄悄难看或悄悄泄出去」的类型：
 *
 *   ① **人不许被裁**：除开白名单里的纯装饰层，所有图片必须 `mode="aspectFit"`。
 *      `aspectFill` 会把竖图的额头 / 下巴、横图的两侧切掉；不写 mode 默认是
 *      `scaleToFill`，直接把人拉变形 —— 后者更隐蔽，因为代码看起来「什么都没写」。
 *   ② **照片不开放本地留存**：`<image>` 上不许有任何可点 / 可长按的入口，
 *      页面脚本里不许出现 `wx.previewImage` / `saveImageToPhotosAlbum` / `wx.downloadFile`。
 *      原理见 verify-bullet-bg.js 第 ⑥ 节 —— 一旦进了微信自带预览器，
 *      底部就带「保存图片 / 转发」，主人拦不住。
 *
 * 顺带把 companion rule 钉住：aspectFit 会留白，**内容类图片必须给底色**，
 * 否则那圈留白就是突兀的一坨白。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', 'miniprogram');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
    console.log(`  ${ok ? '✓' : '✗'} ${name}${extra ? ' · ' + extra : ''}`);
    ok ? (pass += 1) : (fail += 1);
};

/**
 * 铺满是它的**设计意图**的类名（本质是装饰层，不是内容）。
 *
 * 这张名单刻意开得很小：将来新加任何一张图都默认受「不许裁」管着，
 * 真需要铺满时才回来加一行 —— 漏改会红，比漏看一张被裁掉的图便宜得多。
 */
const FILL_OK = new Set(['stage-bg']);

/**
 * 包内的**透明装饰图**（成功弹窗的花纹、礼物图标、空态插画）。
 *
 * 它们要底色没有意义 —— 透明区域本来就透出页面颜色，加一层不透明底色反而可能在
 * 深色背景上露出方块边缘。所以第 ③ 节的「留白要补底色」只管**内容图**。
 * 但它们在第 ② 节里仍不许 `aspectFill`（会把自己本身切掉）。
 */
const TRANSPARENT_DECOR = new Set(['dialog-deco', 'bag-img', 'wb-empty__icon']);

/** 递归收所有页面 wxml */
function walk(dir, out = []) {
    for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) walk(full, out);
        else if (name.endsWith('.wxml')) out.push(path.relative(ROOT, full).replace(/\\/g, '/'));
    }
    return out;
}

const wxmlFiles = walk(path.join(ROOT, 'pages'));

/** 一条 wxml → 若干条 image 记录（先剥注释，再逐标签解析属性） */
function imagesOf(rel) {
    const raw = read(rel);
    // 注释里的示例 `<image mode="aspectFill">` 不能参与断言
    const src = raw.replace(/<!--[\s\S]*?-->/g, '');
    const out = [];
    const re = /<image\b/g;
    let m;
    while ((m = re.exec(src)) !== null) {
        // 标签可能换行（如 bullet-avatar），所以用 [\s\S]*? 吃到本标签的 '>'
        const end = src.indexOf('>', re.lastIndex);
        const tag = src.slice(m.index, end + 1);
        const attr = (k) => {
            const mm = tag.match(new RegExp(`${k}="([^"]*)"`));
            return mm ? mm[1] : null;
        };
        out.push({
            file: rel,
            cls: attr('class') || '(无类名)',
            mode: attr('mode'),
            tag: tag.replace(/\s+/g, ' '),
            // 事件必须一波打尽：bind:tap / bindtap / catch:tap / catchtap / 长按菜单…
            hasEvent: /\s(bind|catch)[:a-zA-Z]/.test(tag),
            hasMenu: /show-menu-by-longpress/.test(tag),
        });
    }
    return out;
}

const images = wxmlFiles.flatMap(imagesOf);

// ---------------------------------------------------------------- ① 每张图都得显式写 mode
console.log('\n============ ① 每张 <image> 都要显式 mode（缺失 = scaleToFill 会把人拉变形） ============');
const noMode = images.filter((i) => !i.mode);
check(
    `${images.length} 张图全部写了 mode`,
    noMode.length === 0,
    noMode.map((i) => `${i.file}:${i.cls}`).join('；')
);

// ---------------------------------------------------------------- ② 内容类必须 aspectFit
console.log('\n============ ② 除装饰层外，一律不许 aspectFill（不许裁人） ============');
const badMode = images.filter((i) => {
    const cls = (i.cls || '').trim();
    // 多类名取第一个（.stage-bg 若与其它类并用也算装饰）
    const first = cls.split(/\s+/)[0];
    if (FILL_OK.has(first)) return false;
    return i.mode !== 'aspectFit';
});
check(
    '内容类图片 mode 全为 aspectFit',
    badMode.length === 0,
    badMode.map((i) => `${i.file}:${i.cls} ⇒ ${i.mode || '(缺失)'}`).join('；')
);
/** 装饰（铺满层）不需要补底色；内容图才需要 */
const needNoBg = (first) => FILL_OK.has(first) || TRANSPARENT_DECOR.has(first) || first === '(无类名)';

// ---------------------------------------------------------------- ③ aspectFit 的留白要有底色
console.log('\n============ ③ 内容类图片必须给底色（aspectFit 的留白不能是一坨白） ============');
/**
 * 找某张图的底色：优先「类名」在该页 wxss 中的规则里有没有 background-color。
 * 找不到 class 规则不算失败（图片可能就是个透明图标），只针对明确列出的失败项报告。
 */
const missingBg = [];
for (const img of images) {
    const first = (img.cls || '').trim().split(/\s+/)[0];
    if (needNoBg(first)) continue;
    const wxssRel = img.file.replace(/\.wxml$/, '.wxss');
    if (!fs.existsSync(path.join(ROOT, wxssRel))) continue;
    const wxss = strip(read(wxssRel));
    /**
     * 按**括号计数**取出 `.类名 { … }` 的规则体。
     * 不能用非贪婪正则：`.a { }` 后面的 `.b { }` 会被一路吃进去（这里的老坑之一）。
     */
    const sel = new RegExp(`\\.${first.replace(/[-]/g, '\\-')}\\s*\\{`);
    const mm = sel.exec(wxss);
    if (!mm) continue;
    let i = mm.index + mm[0].length;
    let depth = 1;
    while (i < wxss.length && depth > 0) {
        if (wxss[i] === '{') depth += 1;
        else if (wxss[i] === '}') depth -= 1;
        i += 1;
    }
    const body = wxss.slice(mm.index, i);
    if (!/background(-color)?\s*:/.test(body)) missingBg.push(`${wxssRel}:.${first}`);
}
check('每张内容图都有底色', missingBg.length === 0, missingBg.join('；'));

// ---------------------------------------------------------------- ④ 不许有打开 / 保存的入口
console.log('\n============ ④ 全小程序不许有任何「打开大图 / 保存」入口 ============');
const withEvent = images.filter((i) => i.hasEvent);
check(
    `<image> 上没有 bind / catch 事件`,
    withEvent.length === 0,
    withEvent.map((i) => `${i.file}:${i.cls}`).join('；')
);
const withMenu = images.filter((i) => i.hasMenu);
check('没有 show-menu-by-longpress', withMenu.length === 0, withMenu.map((i) => i.file).join('；'));

/** 所有页面脚本里搜一遍危险 API（排除 miniprogram_npm 里的第三方代码） */
const tsFiles = [];
(function walkTs(dir) {
    for (const name of fs.readdirSync(dir)) {
        const full = path.join(dir, name);
        if (fs.statSync(full).isDirectory()) walkTs(full);
        else if (/\.(ts|js)$/.test(name)) tsFiles.push(path.relative(ROOT, full).replace(/\\/g, '/'));
    }
})(path.join(ROOT, 'pages'));
const dangerous = [];
for (const rel of tsFiles) {
    const body = strip(read(rel));
    if (/previewImage|saveImageToPhotosAlbum|downloadFile|saveFile\b/.test(body)) dangerous.push(rel);
}
check('页面脚本里没有预览 / 保存 / 下载家族 API', dangerous.length === 0, dangerous.join('；'));

console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============\n`);
process.exitCode = fail === 0 ? 0 : 1;
