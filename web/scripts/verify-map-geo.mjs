/**
 * 地图（双服务商 + 一键导航）一致性校验。
 *
 * 这里守的是「同一件事被写在好几个地方」这类最容易悄悄走偏的东西：
 *   ① 坐标系换算算法 web 与小程序各一份（小程序不能 import web 代码），
 *      常量或公式有一处改了另一处没改，表现是「导航到隔壁街」这种极难查的偏差；
 *   ② map.provider / map.amapKey 要落在「后端三处 + 前端两处 + 小程序两处」共 7 个位置；
 *   ③ 导航入口要在三个端都存在（H5 静态模板 / classic React / 小程序）。
 *
 * 用法：node scripts/verify-map-geo.mjs（不需要起服务）
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(HERE, '..');
const ROOT = path.resolve(WEB, '..');

let pass = 0;
let fail = 0;

function check(name, ok, detail = '') {
  if (ok) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    console.log(`  ✗ ${name}${detail ? ` —— ${detail}` : ''}`);
  }
}

function read(rel) {
  return fs.readFileSync(path.resolve(ROOT, rel), 'utf8');
}

const WEB_GEO = read('web/src/lib/geo.ts');
const MINI_GEO = read('miniprogram/miniprogram/utils/geo.ts');

// ---------------------------------------------------------------- ① 常量逐项比对
console.log('\n============ ① 两处坐标换算的常量必须完全相同 ============');

/**
 * 这些常量是算法的一部分：改一个不改另一个，两端算出来的点就不是一个点。
 * 逐个字符串比对（而不是只比对文件哈希）—— 文件里还有各自独有的注释与导出。
 */
const CONST_TOKENS = [
  '6378245.0', // 椭球长半轴 A
  '0.00669342162296594323', // 偏心率平方 EE
  '3000.0', // X_PI 的分子
  '0.00002', // BD-09 径向偏移
  '0.000003', // BD-09 角向偏移
  '0.0065', // BD-09 经度平移
  '0.006', // BD-09 纬度平移
  '72.004', // 中国境内判定：西
  '137.8347', // 东
  '0.8293', // 南
  '55.8271', // 北
  '105.0', // GCJ 偏移基准经度
  '35.0', // GCJ 偏移基准纬度
];

for (const token of CONST_TOKENS) {
  check(
    `两处都出现常量 ${token}`,
    WEB_GEO.includes(token) && MINI_GEO.includes(token),
    `web:${WEB_GEO.includes(token)} mini:${MINI_GEO.includes(token)}`,
  );
}

check('两处都实现了 BD-09 → GCJ-02', /function bd09ToGcj02/.test(WEB_GEO) && /function bd09ToGcj02/.test(MINI_GEO));
check('两处都实现了 GCJ-02 → BD-09', /function gcj02ToBd09/.test(WEB_GEO) && /function gcj02ToBd09/.test(MINI_GEO));
check('两处都做了「未知值按百度」的归一化', /normalizeProvider/.test(WEB_GEO) && /normalizeProvider/.test(MINI_GEO));
check('两处注释都点明了「改一边要改另一边」', WEB_GEO.includes('verify-map-geo') && MINI_GEO.includes('verify-map-geo'));

// ---------------------------------------------------------------- ② 数值自测
console.log('\n============ ② 真跑一遍：两端算出来的点必须是同一个点 ============');

/**
 * 两份都是 TS，node 不能直接 import .ts（会被当成 CJS 而报语法歧义），
 * 所以复制成 .mts 临时加载 —— 比「把公式再抄一遍到脚本里」可靠得多：
 * 抄一遍就变成第三份拷贝，第三份错了还全绿，等于没校验。
 */
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'geo-check-'));
try {
  fs.copyFileSync(path.resolve(ROOT, 'web/src/lib/geo.ts'), path.join(tmpDir, 'web.mts'));
  fs.copyFileSync(
    path.resolve(ROOT, 'miniprogram/miniprogram/utils/geo.ts'),
    path.join(tmpDir, 'mini.mts'),
  );
  const web = await import(pathToFileURL(path.join(tmpDir, 'web.mts')).href);
  const mini = await import(pathToFileURL(path.join(tmpDir, 'mini.mts')).href);

  const LNG = 120.15507; // 杭州西子湖一带（GCJ-02）
  const LAT = 30.25013;

  // 百度那套本身就是「GCJ-02 上加偏移」，往返一次应该回到原点
  const [bdLng, bdLat] = web.gcj02ToBd09(LNG, LAT);
  const [backLng, backLat] = mini.bd09ToGcj02(bdLng, bdLat);
  check(
    'GCJ-02 → BD-09 → GCJ-02 往返回到原点（误差 < 1e-6）',
    Math.abs(backLng - LNG) < 1e-6 && Math.abs(backLat - LAT) < 1e-6,
    `${backLng}, ${backLat}`,
  );

  // 同一函数两端必须给出同一个结果
  const [w2Lng, w2Lat] = web.bd09ToGcj02(bdLng, bdLat);
  check(
    'web 与小程序算出的 GCJ-02 完全一致',
    Math.abs(w2Lng - backLng) < 1e-9 && Math.abs(w2Lat - backLat) < 1e-9,
    `${w2Lng},${w2Lat} vs ${backLng},${backLat}`,
  );

  // 偏移量应该落在「几百米」这个量级（约 0.005° 上下）；太小说明没换算，太大说明公式错了
  const offset = Math.hypot(bdLng - LNG, bdLat - LAT);
  check('BD-09 与 GCJ-02 的偏移在 0.001–0.02 度之间', offset > 0.001 && offset < 0.02, `实际 ${offset.toFixed(6)}`);

  check(
    '同服务商换算 = 原样返回',
    web.convertStoredPoint(LNG, LAT, 'amap', 'amap')[0] === LNG &&
      web.convertStoredPoint(LNG, LAT, 'baidu', 'baidu')[1] === LAT,
  );
  const [convLng, convLat] = web.convertStoredPoint(bdLng, bdLat, 'baidu', 'amap');
  check(
    '百度存的值切到高德后回到 GCJ-02（换服务商不跑偏）',
    Math.abs(convLng - LNG) < 1e-6 && Math.abs(convLat - LAT) < 1e-6,
    `${convLng}, ${convLat}`,
  );

  check('normalizeProvider：空 / 未知值都按百度', web.normalizeProvider('') === 'baidu' && web.normalizeProvider('AMAP') === 'amap');
  check('hasPoint：0,0 视为未配置', web.hasPoint(0, 0) === false && web.hasPoint(LNG, LAT) === true);

  const amapUrl = web.buildNavUrl('amap', LNG, LAT, '西湖国宾馆', '浙江省杭州市');
  const baiduUrl = web.buildNavUrl('baidu', LNG, LAT, '西湖国宾馆', '浙江省杭州市');
  check('高德导航用 uri.amap.com 且坐标是「经度,纬度」', amapUrl.includes('uri.amap.com') && amapUrl.includes(`position=${LNG},${LAT}`), amapUrl);
  check('百度导航用 api.map.baidu.com 且坐标是「纬度,经度」', baiduUrl.includes('api.map.baidu.com') && baiduUrl.includes(`location=${LAT},${LNG}`), baiduUrl);
  check('百度导航明确声明 BD-09（默认 coord_type 不能靠猜）', baiduUrl.includes('coord_type=bd09ll'));
  check('高德导航请求唤起 App（callnative=1）', amapUrl.includes('callnative=1'));
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

// ---------------------------------------------------------------- ③ 配置字段必须齐 7 处
console.log('\n============ ③ provider / amapKey 要落在 7 个位置 ============');

const PLACES = [
  ['后端 DTO PublicConfigDto', 'server/weddingServer/src/main/java/vip/maosi/weddingServer/dto/PublicConfigDto.java', /private String provider/, /amapKey/],
  ['后端 SiteConfigProp', 'server/weddingServer/src/main/java/vip/maosi/weddingServer/meta/SiteConfigProp.java', /private String provider/, /amapKey/],
  ['后端 effective()', 'server/weddingServer/src/main/java/vip/maosi/weddingServer/service/SitePublicConfigService.java', /setProvider\(/, /setAmapKey\(/],
  ['后端 application.yaml', 'server/weddingServer/src/main/resources/application.yaml', /provider: \$\{SITE_MAP_PROVIDER:baidu\}/, /amap-key:/],
  ['前端 types/models.ts', 'web/src/types/models.ts', /provider: string/, /amapKey: string/],
  ['前端 publicConfig 默认值', 'web/src/lib/publicConfig.ts', /provider: 'baidu'/, /amapKey: ''/],
  ['小程序 siteConfig', 'miniprogram/miniprogram/utils/siteConfig.ts', /provider: 'baidu'/, /provider: str\(mp\.provider/],
];

for (const [label, rel, reProvider, reKey] of PLACES) {
  let text = '';
  try {
    text = read(rel);
  } catch {
    check(`${label} 文件存在`, false, rel);
    continue;
  }
  check(`${label} 有 provider`, reProvider.test(text));
  check(`${label} 有 amapKey`, reKey.test(text));
}

// ---------------------------------------------------------------- ④ 三端的导航入口
console.log('\n============ ④ 三个端都要真的有导航入口 ============');

const inviteCommon = read('web/public/invite/public/js/invite-common.js');
check('静态模板：按服务商出导航链接', inviteCommon.includes('buildNavUrl') && inviteCommon.includes('uri.amap.com'));
check('静态模板：高德走静态图（省掉 JS SDK 与安全密钥）', inviteCommon.includes('restapi.amap.com/v3/staticmap'));
check('静态模板：坐标未按服务商区分时不做换算（注释说明）', inviteCommon.includes('不做换算'));

const inviteMap = read('web/src/components/invitation/InviteMap.tsx');
check('classic React：有「打开导航」链接', inviteMap.includes('buildNavUrl') && inviteMap.includes('打开导航'));
check('classic React：高德同样走静态图', inviteMap.includes('buildAmapStaticUrl'));

const mineWxml = read('miniprogram/miniprogram/pages/mine/mine.wxml');
const mineTs = read('miniprogram/miniprogram/pages/mine/mine.ts');
check('小程序：有导航按钮', mineWxml.includes('openNavigation') && mineWxml.includes('一键导航'));
check('小程序：坐标先换算成 GCJ-02 再喂 openLocation', mineTs.includes('toGcj02') && mineTs.includes('wx.openLocation'));
check(
  '小程序：app.json 声明了 openLocation（真机不声明会被拦）',
  read('miniprogram/miniprogram/app.json').includes('"openLocation"'),
);

const pickerHtml = read('web/public/invite/amap-picker.html');
const mapPicker = read('web/src/components/admin/MapPicker.tsx');
check('管理台：有高德选点页', pickerHtml.includes('webapi.amap.com/maps') && pickerHtml.includes('__pickerApi'));
check('管理台：选点组件按服务商换 iframe', mapPicker.includes('amap-picker.html') && mapPicker.includes('provider ==='));
/*
  ★ 换算逻辑在 InviteTab（编辑器被拆成了 InviteEditor + InviteTab，
    地图相关的状态与 switchMapProvider 都在后者）。这条断言原本指向 InviteEditor.tsx，
    拆分之后就一直红着 —— 不是功能坏了，是断言找错了文件。
*/
check(
  '管理台：换服务商时坐标自动换算',
  read('web/src/components/admin/InviteTab.tsx').includes('convertStoredPoint'),
);

console.log(`\n============ 合计 ${pass} 通过 / ${fail} 失败 ============`);
process.exit(fail ? 1 : 0);
