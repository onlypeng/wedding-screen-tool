/**
 * 小程序界面静态校验（零依赖）
 *
 * 用法：
 *   node miniprogram/tools/verify-ui.js
 *
 * 检查九类「不报错但会静默失效」的问题：
 *   1. WXSS 引用的 var(--wb-*) / var(--td-*) 是否都有定义（拼错变量名 → 样式静默丢失）
 *   2. WXML 绑定的事件名在该页 .ts 里是否有同名方法（改结构后事件名写错 → 点了没反应）
 *   3. WXML 引用的本地图片是否存在（换图标后路径写错 → 空白）
 *   4. WXML 引用的顶层 data 字段是否存在于该页 data（字段名写错 → 渲染空白）
 *   5. WXML 用到的类名是否在相关 wxss 里有定义（类名写错 → 样式静默丢失）
 *   6. WXML 用的 TDesign 组件是否在 json 里声明（漏声明 → 组件不渲染）
 *   7. wx:for 是否配了 wx:key、t-class 引用的类是否有定义
 *   8. WXSS 里定义了却全站没人用的死类（重构后残留 → 样式表越堆越厚且误导后人）
 *   9. 每个页面是否都用了共享页头（漏一页 → 新人抬头在各页各长一副样子）
 *
 * 退出码 0 = 全部通过，1 = 有问题（可用于 CI）。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', 'miniprogram');

function walk(dir, ext, out = []) {
    for (const name of fs.readdirSync(dir)) {
        if (name === 'node_modules' || name === 'miniprogram_npm') continue;
        const full = path.join(dir, name);
        const st = fs.statSync(full);
        if (st.isDirectory()) walk(full, ext, out);
        else if (name.endsWith(ext)) out.push(full);
    }
    return out;
}

let errors = 0;
const fail = (msg) => { errors++; console.log('  ✗ ' + msg); };

/** 提取 Page.data 的顶层字段名（括号计数，避免被嵌套对象的 }, 提前截断） */
function dataKeys(tsrc) {
    const m = tsrc.match(/data:\s*\{/);
    if (!m) return new Set();
    const keys = new Set();
    let i = m.index + m[0].length;
    let depth = 1;
    let lineStart = i;
    while (i < tsrc.length && depth > 0) {
        const ch = tsrc[i];
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
        else if (ch === '\n') lineStart = i + 1;
        else if (ch === ':' && depth === 1) {
            const line = tsrc.slice(lineStart, i);
            const mm = line.match(/^\s*([A-Za-z_$][\w$]*)\s*$/);
            if (mm) keys.add(mm[1]);
        }
        i++;
    }
    return keys;
}

/* ---------- 1. WXSS 变量 ---------- */
const styleFiles = ['styles/tokens.wxss', 'styles/components.wxss', 'styles/tdesign-theme.wxss'];
const definedVars = new Set();
for (const rel of styleFiles) {
    const f = path.join(ROOT, rel);
    if (!fs.existsSync(f)) continue;
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/(--(?:wb|td)-[a-z0-9-]+)\s*:/g)) definedVars.add(m[1]);
}

console.log('[1] WXSS 变量引用检查');
const wxssFiles = walk(ROOT, '.wxss');
for (const f of wxssFiles) {
    const src = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of src.matchAll(/var\(\s*(--[a-z0-9-]+)/g)) {
        if (!definedVars.has(m[1])) fail(`${path.relative(ROOT, f)} 引用了未定义的变量 ${m[1]}`);
    }
}
console.log(`  检查了 ${wxssFiles.length} 个 wxss，定义变量 ${definedVars.size} 个`);

/* ---------- 2. WXML 事件绑定 vs TS 方法 ---------- */
const KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'new', 'typeof']);
const wxmls = walk(ROOT, '.wxml');

console.log('[2] WXML 事件绑定检查');
for (const wf of wxmls) {
    const tf = wf.replace(/\.wxml$/, '.ts');
    if (!fs.existsSync(tf)) { fail(`${path.relative(ROOT, wf)} 没有同名 .ts`); continue; }
    const wsrc = fs.readFileSync(wf, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const tsrc = fs.readFileSync(tf, 'utf8');

    const methods = new Set();
    for (const m of tsrc.matchAll(/^\s{2,}([A-Za-z_][A-Za-z0-9_]*)\s*\(/gm)) {
        if (!KEYWORDS.has(m[1])) methods.add(m[1]);
    }

    const bound = new Set();
    for (const m of wsrc.matchAll(/\b(?:bind|catch)[:a-zA-Z-]*\s*=\s*"([A-Za-z_][A-Za-z0-9_]*)"/g)) bound.add(m[1]);

    for (const name of bound) {
        if (!methods.has(name)) fail(`${path.relative(ROOT, wf)} 绑定了 ${name}，但 ${path.basename(tf)} 里没有该方法`);
    }
}

/* ---------- 3. WXML 图片路径存在性 ---------- */
console.log('[3] WXML 图片路径检查');
for (const wf of wxmls) {
    const wsrc = fs.readFileSync(wf, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    for (const m of wsrc.matchAll(/src\s*=\s*"(\.\.[^"{}]*\.(?:png|jpg|jpeg|gif))"/g)) {
        if (!fs.existsSync(path.resolve(path.dirname(wf), m[1]))) {
            fail(`${path.relative(ROOT, wf)} 引用了不存在的图片 ${m[1]}`);
        }
    }
    const jf = wf.replace(/\.wxml$/, '.json');
    if (fs.existsSync(jf)) {
        for (const m of fs.readFileSync(jf, 'utf8').matchAll(/"image"\s*:\s*"([^"]+)"/g)) {
            if (!fs.existsSync(path.resolve(path.dirname(wf), m[1]))) {
                fail(`${path.relative(ROOT, jf)} 引用了不存在的图片 ${m[1]}`);
            }
        }
    }
}

/* ---------- 4. WXML 顶层标识符 vs TS data 字段 ---------- */
const BUILTIN = new Set(['true', 'false', 'null', 'undefined', 'item', 'index', 'Math', 'String',
    'Number', 'Boolean', 'Array', 'Object', 'JSON', 'parseInt', 'parseFloat', 'isNaN']);

console.log('[4] WXML data 字段引用检查');
for (const wf of wxmls) {
    const tf = wf.replace(/\.wxml$/, '.ts');
    if (!fs.existsSync(tf)) continue;
    const wsrc = fs.readFileSync(wf, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const keys = dataKeys(fs.readFileSync(tf, 'utf8'));

    const refs = new Set();
    for (const m of wsrc.matchAll(/\{\{([\s\S]*?)\}\}/g)) {
        // 先剥掉字符串字面量：类名 'wb-cell--done'、图片路径里的词都不是 data 字段
        const expr = m[1].replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""');
        for (const id of expr.matchAll(/(?:^|[^.\w$])([A-Za-z_$][\w$]*)/g)) {
            if (!BUILTIN.has(id[1])) refs.add(id[1]);
        }
    }
    for (const r of refs) {
        if (!keys.has(r)) fail(`${path.relative(ROOT, wf)} 引用了 data 里不存在的字段 ${r}`);
    }
}

/* ---------- 5. WXML 类名 vs WXSS 定义 ---------- */
console.log('[5] WXML 类名定义检查');

function definedClasses(files) {
    const set = new Set();
    for (const f of files) {
        if (!fs.existsSync(f)) continue;
        const src = fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        for (const m of src.matchAll(/\.([a-zA-Z][\w-]*)/g)) set.add(m[1]);
    }
    return set;
}

const globalFiles = ['app.wxss', ...styleFiles].map((p) => path.join(ROOT, p));

function extractClasses(attrValue) {
    const out = [];
    for (const s of attrValue.matchAll(/'([^']*)'/g)) out.push(...s[1].split(/\s+/));
    out.push(...attrValue.replace(/\{\{[\s\S]*?\}\}/g, ' ').split(/\s+/));
    return out.filter(Boolean);
}

for (const wf of wxmls) {
    const wsrc = fs.readFileSync(wf, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const known = definedClasses([...globalFiles, wf.replace(/\.wxml$/, '.wxss')]);

    const used = new Set();
    for (const m of wsrc.matchAll(/(?:^|\s)(?:t-)?class="([^"]*)"/g)) {
        for (const c of extractClasses(m[1])) used.add(c);
    }
    for (const c of used) {
        // TDesign 组件内部类由组件库提供，不检查
        if (c.startsWith('t-') || c.startsWith('t_')) continue;
        if (!known.has(c)) fail(`${path.relative(ROOT, wf)} 用了类 ${c}，但相关 wxss 里没有定义`);
    }
}

/* ---------- 6. WXML 组件标签 vs json usingComponents ---------- */
console.log('[6] WXML 组件声明检查');
for (const wf of wxmls) {
    const jf = wf.replace(/\.wxml$/, '.json');
    if (!fs.existsSync(jf)) continue;
    const wsrc = fs.readFileSync(wf, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const jsrc = fs.readFileSync(jf, 'utf8');

    const declared = new Set();
    for (const m of jsrc.matchAll(/"([a-zA-Z][\w-]*)":\s*"[^"]+"/g)) declared.add(m[1]);

    const used = new Set();
    for (const m of wsrc.matchAll(/<(t-[a-z][\w-]*)/g)) used.add(m[1]);

    for (const c of used) {
        if (!declared.has(c)) fail(`${path.relative(ROOT, wf)} 用了组件 <${c}>，但 ${path.basename(jf)} 的 usingComponents 里没声明`);
    }
    console.log(`  ${path.relative(ROOT, wf)}: 用了 ${used.size} 个 TDesign 组件`);
}

/* ---------- 7. wx:for 必须配 wx:key / t-class 必须有定义 ---------- */
console.log('[7] wx:for 与 t-class 检查');
for (const wf of wxmls) {
    const wsrc = fs.readFileSync(wf, 'utf8').replace(/<!--[\s\S]*?-->/g, '');

    for (const m of wsrc.matchAll(/<([a-zA-Z][\w-]*)((?:\s[^<>]*?)?)\/?>/g)) {
        const attrs = m[2] || '';
        if (/\bwx:for=/.test(attrs) && !/\bwx:key=/.test(attrs)) {
            fail(`${path.relative(ROOT, wf)} 的 <${m[1]}> 用了 wx:for 但没有 wx:key（列表重排会错乱）`);
        }
    }

    const known = definedClasses([...globalFiles, wf.replace(/\.wxml$/, '.wxss')]);
    for (const m of wsrc.matchAll(/t-class[a-z-]*="([^"]*)"/g)) {
        for (const c of extractClasses(m[1])) {
            if (!known.has(c)) fail(`${path.relative(ROOT, wf)} 的 t-class 引用了未定义的类 ${c}`);
        }
    }
}

/* ---------- 8. WXSS 死类（定义了但没人用） ---------- */
console.log('[8] WXSS 死类检查');

/*
 * 这些前缀的类名是**运行时拼接出来的**，源码里搜不到全名：
 * bullet 页的 `wb-bg--stars` 由 `bgClassOf()` 用 `'wb-bg--' + kind` 拼（见 bullet.ts 注释）。
 * 不放行就会把「活着的样式」报成死类，那样这条检查很快会被人当噪音删掉。
 */
const DYNAMIC_PREFIXES = ['wb-bg--'];

const tsFiles = walk(ROOT, '.ts');
const refSrc = [...wxmls.map((f) => fs.readFileSync(f, 'utf8')), ...tsFiles.map((f) => fs.readFileSync(f, 'utf8'))].join('\n');

for (const f of wxssFiles) {
    const known = definedClasses([f]);
    const dead = [];
    for (const c of known) {
        if (DYNAMIC_PREFIXES.some((p) => c.startsWith(p))) continue;
        if (!refSrc.includes(c)) dead.push(c);
    }
    if (dead.length) fail(`${path.relative(ROOT, f)} 有 ${dead.length} 个没人用的类：${dead.join('、')}`);
}

/* ---------- 9. 页头骨架一致性 ---------- */
console.log('[9] 页头骨架检查');

/*
 * 这两个页面的顶部不是「抬头」，硬套共享页头会打架：
 *  - activity：整页是压在照片上的舞台，抬头要浅色字 + 文字阴影（本地 .stage-brand）；
 *  - bullet：顶部是照片轮播，且 .list-wrap--alone 的留白是围绕「有没有轮播」算的，
 *    中间插一个页头会把那套留白逻辑顶乱。
 */
const NO_PAGE_HEAD = new Set(['pages/activity/activity.wxml', 'pages/bullet/bullet.wxml']);

for (const wf of wxmls) {
    const rel = path.relative(ROOT, wf).replace(/\\/g, '/');
    if (NO_PAGE_HEAD.has(rel)) continue;
    const wsrc = fs.readFileSync(wf, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    if (!/class="[^"]*\bwb-page-head\b/.test(wsrc)) {
        fail(`${rel} 没用共享页头 .wb-page-head（新人抬头会在各页各长一副样子）`);
    }
}

console.log(errors === 0 ? '\nRESULT: PASS (0 处问题)' : `\nRESULT: FAIL (${errors} 处问题)`);
process.exit(errors === 0 ? 0 : 1);
