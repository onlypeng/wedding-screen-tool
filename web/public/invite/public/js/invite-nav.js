/**
 * 邀请函「一键导航」——按平台拉起地图 App，而不是在浏览器里打开一个网页。
 *
 * <h3>为什么不能只给一个 https 链接</h3>
 * 早先导航按钮指向 `uri.amap.com/marker`（高德）或 `api.map.baidu.com/marker`（百度）：
 * 那是**标点网页**，装了 App 才有机会被 Universal Link 接管，没装就一定进网页版。
 * 而且它只会用配置里的那一家 —— 宾客手机里装的是另一家时，照样跳网页。
 *
 * <h3>现在的行为</h3>
 *   1. **微信内**：微信会拦截自定义 scheme，点了也只会白屏 → 直接出面板，
 *      并提示「点右上角 ⋯ 用浏览器打开」。这一条是最高频场景，必须优先处理。
 *   2. **iOS / Android / 鸿蒙**：用各家 **scheme** 直接唤起对应 App 的**驾车导航**页。
 *      scheme 不落网页，装了就是进 App。
 *   3. 1.2 秒内页面没被切走（`visibilitychange` / `pagehide` 都没触发）⇒ 判定这台机器
 *      没装那个 App（或被系统拦了）→ **弹面板**让宾客换一家、复制地址，或明确选
 *      「用网页地图打开」。绝不自动跳到网页 —— 用户明确要求过「不要跳转网页」。
 *   4. **桌面**：没有 App 可拉，直接给网页版（这是唯一合理的出口）。
 *
 * <h3>★ 鸿蒙必须单独识别（2026-11-05 用户实测反馈「鸿蒙拉起不了」）</h3>
 * 鸿蒙分两代，UA 差别很大：
 *   · HarmonyOS 2~4（还跑 Android 应用）：UA 里**带 Android**，形如
 *     `(Linux; Android 12; HarmonyOS; ALN-AL00; HMSCore …) … HuaweiBrowser/14`
 *   · HarmonyOS NEXT（鸿蒙 5，只跑鸿蒙应用）：UA 里**没有 Android**，形如
 *     `(Phone; OpenHarmony 5.0) … ArkWeb/4.1.6.1 Mobile`
 * 早先只判 `Android`，NEXT 机型于是**落进桌面分支** ⇒ 点了直接开网页版。
 * 代码根本没试过 scheme，所以表现就是「鸿蒙拉不起应用」。
 *
 * 两代对 scheme 的支持也不同：
 *   · 2~4（Android 内核）：`androidamap://` 正常工作；
 *   · NEXT：老命名不保证注册，优先试高德官方的**统一 URI** `amapuri://route/plan/`
 *     （它不区分 iOS/Android 命名），老命名留作第二候选。
 *
 * <h3>★ 为什么用 <a>.click() 而不是 location.href</h3>
 * 华为浏览器 / 鸿蒙 ArkWeb 对「脚本直接改 location 到自定义 scheme」有安全限制，
 * 常常**静默忽略**（点了毫无反应、控制台也不报错）；而用户手势内的 `a.click()`
 * 被视为主动导航，通过率高得多。`location.href` 只在 `a.click()` 抛错时兜底。
 *
 * <h3>★ 坐标顺序：四家都不一样，写错会导到别的省</h3>
 * | 商家 | 参数 | 顺序 | 坐标系 |
 * |---|---|---|---|
 * | 高德 | `to` / `dlon,dlat` | **经度,纬度** | GCJ-02 |
 * | 百度 | `destination=latlng:` | **纬度,经度** | `coord_type=gcj02` 让百度自己转 BD-09 |
 * | 腾讯 | `tocoord` | **纬度,经度** | GCJ-02 |
 * | Apple | `daddr` | **纬度,经度** | WGS-84 近似 |
 *
 * 配置里存的是高德的 GCJ-02（管理台按服务商存好，宾客端不做换算），
 * 所以百度那边必须显式带 `coord_type=gcj02`，否则会把 GCJ 当成 BD-09，偏 500 米以上。
 *
 * <h3>★ 真机排查：在链接后面加 `?__navdebug=1`</h3>
 * 会在页面底部浮出一个调试面板，显示 UA、平台判定、以及各家拼出来的 scheme，
 * 每一项都能**点一下真试**（哪条能拉起、哪条不能，一眼看清）。
 * 没有真机调试环境时，这是唯一能拿到现场证据的办法。
 */
(function (global) {
  'use strict';

  var UA = navigator.userAgent || '';
  var IS_IOS = /iPhone|iPad|iPod/i.test(UA)
    || (/Macintosh/.test(UA) && navigator.maxTouchPoints > 1);
  var IS_WECHAT = /MicroMessenger/i.test(UA);

  /*
    平台判定。`IS_HARMONY` 覆盖两代鸿蒙；`IS_HARMONY_NEXT` 只认「不跑 Android 的那代」。
    ⚠️ 判据里刻意**不写 HuaweiBrowser**：华为浏览器也装在部分 Android 机上，
       写进去会把纯 Android 误判成鸿蒙 NEXT。
  */
  var IS_HARMONY = /HarmonyOS|OpenHarmony|ArkWeb/i.test(UA);
  var IS_ANDROID = /Android/i.test(UA);
  var IS_HARMONY_NEXT = IS_HARMONY && !IS_ANDROID;
  var IS_MOBILE = IS_IOS || IS_ANDROID || IS_HARMONY;

  var REF = 'weddinginvite';
  var MASK_CLASS = 'invite-nav-mask';

  /** 商家展示名（面板里按顺序出现） */
  var VENDORS = [
    { key: 'amap', label: '高德地图', tip: '推荐' },
    { key: 'baidu', label: '百度地图' },
    { key: 'qq', label: '腾讯地图' },
    { key: 'apple', label: '苹果地图', iosOnly: true },
  ];
  var LABEL = { amap: '高德地图', baidu: '百度地图', qq: '腾讯地图', apple: '苹果地图' };

  /**
   * 验收钩子（生产恒为 null，零开销）。
   *
   * 为什么需要它：`launchScheme` 真的会去点那个 scheme ——
   * 在无头浏览器里这一下会把页面**导航走**（目标是一个没人处理的 scheme），
   * 于是「失败后弹面板」这条分支根本没法在 DOM 里观察。
   * 验收脚本可以临时挂上 `InviteNav.__hooks.onScheme = (url, fail) => { 记下 url; fail(); }`，
   * 既验证了拼出来的 scheme 对不对，又能安全地走「拉不起来」的分支。
   */
  var hooks = { onScheme: null };

  function enc(v) {
    return encodeURIComponent(String(v == null ? '' : v));
  }

  /*
    ★ 坐标归一化：配置里存的是「当前服务商自己的坐标系」。

    管理台切换地图服务商时会把已存坐标一起换算（切到百度就存 BD-09，切回高德存 GCJ-02）。
    而下面这些下游**全都吃 GCJ-02**：
      高德 scheme / 腾讯 scheme / Apple / 微信 `wx.openLocation` / 百度（我们声明 coord_type=gcj02）
    所以在入口统一转一次，「服务商选百度」时导航才不会偏 500 米以上。
    ⚠️ 换算只能做一次：build() 与 candidates() 各自调用 coords()，都从原始 info 算，
       不会出现「转了两次」。
  */
  var X_PI = (Math.PI * 3000) / 180;
  function bd09ToGcj(bdLng, bdLat) {
    var x = bdLng - 0.0065;
    var y = bdLat - 0.006;
    var z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * X_PI);
    var theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * X_PI);
    return [z * Math.cos(theta), z * Math.sin(theta)];
  }

  /** 取 GCJ-02 坐标（配置是百度就换算，其余原样）；拿不到有效值返回 null */
  function coords(info) {
    var lng = Number(info && info.lng);
    var lat = Number(info && info.lat);
    if (!lng || !lat) return null;
    if (info.provider === 'baidu') {
      var g = bd09ToGcj(lng, lat);
      return { lng: Math.round(g[0] * 1e6) / 1e6, lat: Math.round(g[1] * 1e6) / 1e6 };
    }
    return { lng: lng, lat: lat };
  }

  /** 平台标记（`platform()` 与调试面板共用一份，别写两处） */
  function platformInfo() {
    var bridge = global.__WX_SDK__;
    return {
      ios: IS_IOS,
      android: IS_ANDROID,
      harmony: IS_HARMONY,
      harmonyNext: IS_HARMONY_NEXT,
      wechat: IS_WECHAT,
      mobile: IS_MOBILE,
      // 微信内能否走 wx.openLocation（false 时只能复制地址 / 去外部浏览器）
      wxSdk: !!(bridge && bridge.ok),
      wxSdkReason: bridge ? (bridge.reason || '') : 'no-bridge',
    };
  }

  /**
   * 高德的两条 scheme（按平台排优先级）。
   *   · 统一 URI `amapuri://route/plan/`：官方文档里「不区分平台命名」的那条，
   *     鸿蒙 NEXT 上最先试它；
   *   · 老命名 `iosamap://path` / `androidamap://route`：存量客户端支持最稳，
   *     iOS / Android 放第一位。
   */
  function amapSchemes(lat, lng, name) {
    var q = 'dlat=' + lat + '&dlon=' + lng + '&dname=' + name + '&dev=0&t=0';
    var legacy = IS_IOS
      ? 'iosamap://path?sourceApplication=' + REF + '&' + q
      : 'androidamap://route?sourceApplication=' + REF + '&' + q;
    var unified = 'amapuri://route/plan/?sourceApplication=' + REF + '&' + q;
    return IS_HARMONY_NEXT ? [unified, legacy] : [legacy, unified];
  }

  /**
   * 拼「驾车导航」地址（单条，取优先级最高的那条）。
   * 保留这个函数是因为 `invite-common.js` 有一处兜底调用，
   * 且验收脚本按字符串断言四家的坐标顺序。
   * @param {object} info    { lng, lat, name, address, provider }
   * @param {string} vendor  amap / baidu / qq / apple / web
   * @param {boolean} scheme true = App scheme，false = 网页版
   */
  function build(info, vendor, scheme) {
    var c = coords(info);
    if (!c) return '';
    var lng = c.lng;
    var lat = c.lat;
    var name = enc(info.name || '婚礼地点');
    switch (vendor) {
      case 'amap':
        if (scheme) return amapSchemes(lat, lng, name)[0];
        // 网页版（桌面 / 用户主动选择时）
        return 'https://uri.amap.com/navigation?to=' + lng + ',' + lat + ',' + name
          + '&mode=car&policy=1&src=' + REF + '&coordinate=gaode&callnative=1';
      case 'baidu':
        if (scheme) {
          return 'baidumap://map/direction?destination=latlng:' + lat + ',' + lng
            + '|name:' + name + '&coord_type=gcj02&mode=driving&src=' + REF;
        }
        return 'https://api.map.baidu.com/direction?destination=latlng:' + lat + ',' + lng
          + '|name:' + name + '&mode=driving&coord_type=gcj02&output=html&src=' + REF;
      case 'qq':
        if (scheme) {
          return 'qqmap://map/routeplan?type=drive&to=' + name
            + '&tocoord=' + lat + ',' + lng + '&referer=' + REF;
        }
        return 'https://apis.map.qq.com/uri/v1/routeplan?type=drive&to=' + name
          + '&tocoord=' + lat + ',' + lng + '&referer=' + REF;
      case 'apple':
        return 'https://maps.apple.com/?daddr=' + lat + ',' + lng + '&dirflg=d';
      default:
        return '';
    }
  }

  /** 某家的全部 scheme 候选（按优先级）。拉不起来就试下一个，全失败才弹面板。 */
  function candidates(info, vendor) {
    var c = coords(info);
    if (!c) return [];
    var lng = c.lng;
    var lat = c.lat;
    var name = enc(info.name || '婚礼地点');
    switch (vendor) {
      case 'amap':
        return amapSchemes(lat, lng, name);
      case 'baidu':
        return ['baidumap://map/direction?destination=latlng:' + lat + ',' + lng
          + '|name:' + name + '&coord_type=gcj02&mode=driving&src=' + REF];
      case 'qq':
        return ['qqmap://map/routeplan?type=drive&to=' + name
          + '&tocoord=' + lat + ',' + lng + '&referer=' + REF];
      default:
        return [];
    }
  }

  /** 面板样式：只在点击时用，且要被 8 个页面共用，所以内联注入一次（塞进 8 份 CSS 更难维护） */
  var CSS = ''
    + '.' + MASK_CLASS + '{position:fixed;inset:0;z-index:96;display:flex;align-items:flex-end;'
    + 'justify-content:center;background:rgba(12,10,8,.44);animation:inviteNavFade .2s ease both}'
    + '@keyframes inviteNavFade{from{opacity:0}to{opacity:1}}'
    + '.invite-nav-sheet{width:100%;max-width:520px;margin:0 10px 10px;padding:18px 16px calc(16px + env(safe-area-inset-bottom,0px));'
    + 'background:#fffdf9;color:#3a2f27;border-radius:16px;box-shadow:0 -8px 30px rgba(0,0,0,.22);'
    + 'font-family:inherit;animation:inviteNavUp .26s cubic-bezier(.22,.9,.36,1) both}'
    + '@keyframes inviteNavUp{from{transform:translateY(18px);opacity:.5}to{transform:none;opacity:1}}'
    + '.invite-nav-head{margin:0 0 14px;text-align:center}'
    + '.invite-nav-title{margin:0;font-size:15px;font-weight:600;letter-spacing:.06em}'
    + '.invite-nav-sub{margin:4px 0 0;font-size:12px;color:#96897d}'
    + '.invite-nav-tip{margin:0 0 12px;padding:10px 12px;border-radius:10px;background:#fdf0e8;'
    + 'color:#a4552e;font-size:12.5px;line-height:1.7}'
    + '.invite-nav-list{display:flex;flex-direction:column;gap:8px}'
    + '.invite-nav-item{display:flex;align-items:center;justify-content:space-between;gap:10px;'
    + 'padding:13px 14px;border-radius:12px;border:1px solid rgba(58,47,39,.12);background:#fff;'
    + 'color:#3a2f27;font-size:15px;text-decoration:none;cursor:pointer}'
    + '.invite-nav-item:active{background:#f7f2ea}'
    + '.invite-nav-item .tag{font-size:11px;color:#b08968;border:1px solid currentColor;'
    + 'border-radius:999px;padding:1px 7px}'
    + '.invite-nav-item.web{color:#8a7f75;font-size:13.5px;background:transparent;border-style:dashed}'
    + '.invite-nav-actions{display:flex;gap:10px;margin-top:12px}'
    + '.invite-nav-actions button{flex:1;padding:11px 0;border-radius:11px;border:1px solid rgba(58,47,39,.14);'
    + 'background:#fff;color:#5b4f45;font-size:14px;font-family:inherit;cursor:pointer}'
    + '.invite-nav-actions .primary{background:#3a2f27;color:#fff;border-color:#3a2f27}'
    + '@media (prefers-reduced-motion: reduce){.' + MASK_CLASS + ',.invite-nav-sheet{animation:none}}';

  function ensureCss() {
    if (document.getElementById('invite-nav-style')) return;
    var st = document.createElement('style');
    st.id = 'invite-nav-style';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  /**
   * 尝试用一条 scheme 唤起 App。
   * 判定「唤起来了」的依据是页面被切到后台（`visibilitychange` → hidden，或 `pagehide`），
   * 这两个事件在 iOS / Android / 鸿蒙的主流浏览器上都可靠；不用 `blur` ——
   * 点一下别处也会 blur，会把「没装 App」误判成「已经进了 App」。
   */
  function launchScheme(url, onFail) {
    var left = false;
    var t0 = Date.now();
    function mark() {
      if (document.hidden || document.visibilityState === 'hidden') left = true;
    }
    document.addEventListener('visibilitychange', mark);
    global.addEventListener('pagehide', mark);

    /*
      ★ 用 <a> 同步点击，而不是直接写 `location.href`：
        华为浏览器 / 鸿蒙 ArkWeb 对脚本改 location 到自定义 scheme 有安全限制，
        会**静默忽略**；用户手势内的 a.click() 被当作主动导航，通过率高得多。
        location.href 只在 a.click() 抛错时兜底（某些 WebView 会直接 throw）。
    */
    var a = document.createElement('a');
    a.href = url;
    a.rel = 'noopener';
    a.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0';
    (document.body || document.documentElement).appendChild(a);
    try {
      a.click();
    } catch (e) {
      try { global.location.href = url; } catch (e2) { /* 某些 WebView 直接抛错，按失败处理 */ }
    }
    global.setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 1500);

    global.setTimeout(function () {
      document.removeEventListener('visibilitychange', mark);
      global.removeEventListener('pagehide', mark);
      if (left || document.hidden) return;      // 已经切走 = 成功拉起
      if (Date.now() - t0 > 5000) return;       // 太久了，不打扰
      if (onFail) onFail();                     // 还停在这页 = 没装（或被拦）
    }, 1200);
  }

  /**
   * 依次试候选 scheme：前一条拉不起来就试下一条，全部失败才 `onFail`。
   * 注意只有第一条处于「用户手势内」，后续几秒后触发 —— 部分浏览器会因此拦掉，
   * 所以顺序很重要：最可能成功的那条必须排第一（见 amapSchemes）。
   */
  function tryCandidates(list, onFail) {
    if (!list || !list.length) { onFail(); return; }
    var i = 0;
    function next() {
      if (i >= list.length) { onFail(); return; }
      launchScheme(list[i++], next);
    }
    next();
  }

  function openUrl(url) {
    if (!url) return;
    // 用 <a target=_blank> 走，避免某些浏览器把 location.href 当成导航而弹「离开页面」提示
    var a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  /**
   * 微信内**唯一**能真正落地到地图 App 的官方路径。
   *
   * <h3>为什么微信内不能用 scheme</h3>
   * 微信内置浏览器（Android 的 X5 / iOS 的 WKWebView）出于安全策略，
   * **禁止网页发起自定义 scheme 跳转**：`amapuri://` `androidamap://` `iosamap://`
   * `baidumap://` `qqmap://` 全部被拦，而且是**静默拦截** —— 不报错、不弹窗、
   * 页面没有任何变化，从代码侧完全看不出被拦（这也是为什么它很像「代码写错了」）。
   *
   * <h3>官方留的口子：JS-SDK 的 wx.openLocation</h3>
   * 调用后微信打开自己的地图页（腾讯地图底图），右下角有「导航」：
   * 点了才列出手机里装的地图 App，选哪个就拉起哪个。也就是**两步**：
   *   ① 微信地图页 → ② 点「导航」选 App。
   * 比「直接进 App」多一步，但这是微信内唯一真能到 App 的路，且体验仍算顺。
   *
   * <h3>前置条件（缺一个就走不了，都会退回面板）</h3>
   *   · 已认证的公众号 + `appId` / `appSecret`（后端换 jsapi_ticket 用）；
   *   · 公众号后台「JS接口安全域名」= 邀请函所在域名；
   *   · `wx.config` 的 `jsApiList` 里声明了 `openLocation`（见 `wx.js`）；
   *   · 页面上加载了 `jweixin-1.6.0.js`（8 个模板页都已引）。
   * 用 GCJ-02 坐标（`coords()` 已归一化），与微信地图一致。
   *
   * @returns {boolean} true = 已经交给微信去开地图；false = 没有可用通道
   */
  function openInWeChat(info) {
    var bridge = global.__WX_SDK__;
    if (!bridge || !bridge.ok) return false;
    var w = global.wx;
    if (!w || typeof w.openLocation !== 'function') return false;
    var c = coords(info);
    if (!c) return false;
    try {
      w.openLocation({
        latitude: c.lat,        // 纬度（number，GCJ-02）
        longitude: c.lng,       // 经度（number，GCJ-02）
        name: (info.name || '婚礼地点').slice(0, 60),
        address: (info.address || '').slice(0, 80),
        scale: 16,
        // 微信偶尔会拒绝（未授权 / 域名未配）：那时再退回面板，别让按钮彻底没反应
        fail: function () { showSheet(info, { wechat: true }); },
      });
      return true;
    } catch (e) {
      return false;
    }
  }


  /**
   * 面板：微信内兜底、以及 scheme 拉不起来时用它。
   *
   * @param {object} info
   * @param {'wechat'|object} [opts] 兼容旧的 `'wechat'` 字符串写法
   *        `{ wechat: true }` 微信内的说明
   *        `{ failed: '高德地图' }` 刚试过但没拉起来
   */
  function showSheet(info, opts) {
    ensureCss();
    var o = (opts && typeof opts === 'object') ? opts : { wechat: opts === 'wechat' };
    var old = document.querySelector('.' + MASK_CLASS);
    if (old) old.parentNode.removeChild(old);

    var mask = document.createElement('div');
    mask.className = MASK_CLASS;
    var sheet = document.createElement('div');
    sheet.className = 'invite-nav-sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-label', '选择地图');

    // 标题 + 地点名：没有这两行时，面板只是四个地名，不知道是在做什么
    var head = document.createElement('div');
    head.className = 'invite-nav-head';
    var title = document.createElement('p');
    title.className = 'invite-nav-title';
    title.textContent = '用地图 App 导航';
    var sub = document.createElement('p');
    sub.className = 'invite-nav-sub';
    sub.textContent = info.name || '婚礼地点';
    head.appendChild(title);
    head.appendChild(sub);
    sheet.appendChild(head);

    var tipText = '';
    if (o.wechat) {
      /*
        走到这里说明 `wx.openLocation` 没走通（公众号未配置 / JS 安全域名不对 / 签名失败）。
        不要再让宾客去点那四个地名 —— 微信会静默拦掉所有 scheme，点了只会「毫无反应」，
        连失败提示都出不来。所以只给两条真能走的路：复制地址、去外部浏览器。
      */
      tipText = '微信内不能直接唤起第三方地图 App（微信会拦截这类跳转，点了没有反应）。'
        + '可以点「复制地址」后粘到地图 App 里搜索；'
        + '或点右上角「⋯」选择「在浏览器打开」，再点一次导航即可直接拉起地图。';
    } else if (o.failed) {
      tipText = '没能唤起「' + (o.failed || '地图') + '」——可能没有安装，或被系统拦截。'
        + '请换一个已安装的地图试试；也可以点「复制地址」后粘到地图里搜索。';
      if (IS_HARMONY_NEXT) {
        tipText += '（鸿蒙系统对网页跳转 App 限制较严，复制地址最稳妥。）';
      }
    } else if (IS_HARMONY_NEXT) {
      tipText = '鸿蒙系统会拦截部分「网页跳转 App」的请求。点下方没反应时，请用「复制地址」粘到地图 App 里搜索。';
    }
    if (tipText) {
      var tip = document.createElement('p');
      tip.className = 'invite-nav-tip';
      tip.textContent = tipText;
      sheet.appendChild(tip);
    }

    var list = document.createElement('div');
    list.className = 'invite-nav-list';
    /*
      微信内不列四个地名（2026-11-05）：微信对所有自定义 scheme 都是**静默拦截**，
      点了既不报错也不跳转，宾客会以为「按钮坏了」并反复点。
      能走通的路只有「复制地址」和「去外部浏览器」，两者都在下面。
    */
    if (!o.wechat) {
      VENDORS.forEach(function (v) {
        if (v.iosOnly && !IS_IOS) return;
        var item = document.createElement('a');
        item.className = 'invite-nav-item';
        item.setAttribute('data-vendor', v.key);
        var label = document.createElement('span');
        label.textContent = v.label;
        item.appendChild(label);
        if (v.tip && IS_MOBILE) {
          var tag = document.createElement('span');
          tag.className = 'tag';
          tag.textContent = v.tip;
          item.appendChild(tag);
        }
        item.addEventListener('click', function (e) {
          e.preventDefault();
          close();
          // 苹果只有网页版（maps.apple.com 会被系统接管），其余在手机上走 scheme
          if (v.key === 'apple' || !IS_MOBILE) {
            openUrl(build(info, v.key, false));
            return;
          }
          // 面板是「用户明确选了这一家」——仍然要探测：装没装是未知的
          tryCandidates(candidates(info, v.key), function () {
            showSheet(info, { failed: LABEL[v.key] || v.label });
          });
        });
        list.appendChild(item);
      });
    }
    // 最后一档：明确给「用网页地图打开」，桌面端默认就是它
    var web = document.createElement('a');
    web.className = 'invite-nav-item web';
    web.setAttribute('data-vendor', 'web');
    web.textContent = '用网页地图打开';
    web.addEventListener('click', function (e) {
      e.preventDefault();
      close();
      openUrl(build(info, info.provider === 'baidu' ? 'baidu' : 'amap', false));
    });
    list.appendChild(web);
    sheet.appendChild(list);

    var actions = document.createElement('div');
    actions.className = 'invite-nav-actions';
    var copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.textContent = '复制地址';
    copyBtn.addEventListener('click', function () {
      var text = (info.name || '婚礼地点') + ' ' + (info.address || '') + ' ' + info.lng + ',' + info.lat;
      var done = function () { copyBtn.textContent = '已复制'; };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done, function () { done(); });
      } else {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;left:-9999px';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch (e) { /* 忽略 */ }
        document.body.removeChild(ta);
        done();
      }
    });
    var cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'primary';
    cancelBtn.textContent = '取消';
    cancelBtn.addEventListener('click', close);
    actions.appendChild(copyBtn);
    actions.appendChild(cancelBtn);
    sheet.appendChild(actions);

    mask.appendChild(sheet);
    document.body.appendChild(mask);

    function close() {
      if (mask.parentNode) mask.parentNode.removeChild(mask);
      document.removeEventListener('keydown', onKey);
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });

    if (o.wechat) return;          // 微信内不需要额外动作
    // scheme 失败时自动弹出：把焦点放到面板上，方便读屏
    var first = sheet.querySelector('.invite-nav-item');
    if (first) { try { first.focus(); } catch (e) { /* 忽略 */ } }
  }

  /**
   * 绑定到导航按钮。原来 `<a href>` 的写法要一并去掉 ——
   * 留着 href 的话，长按/中键点击还会走网页版，绕开这套逻辑。
   */
  function attach(link, info) {
    if (!link || !info) return;
    if (!Number(info.lng) || !Number(info.lat)) return;
    link.removeAttribute('href');
    link.removeAttribute('target');
    link.setAttribute('role', 'button');
    link.setAttribute('tabindex', '0');
    link.setAttribute('aria-haspopup', 'dialog');
    link.style.cursor = 'pointer';

    function go(e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      if (IS_WECHAT) {
        // 微信内 scheme 一律被拦，唯一官方通道是 wx.openLocation（见函数注释）
        if (openInWeChat(info)) return;
        showSheet(info, { wechat: true });
        return;
      }
      if (!IS_MOBILE) { openUrl(build(info, info.provider === 'baidu' ? 'baidu' : 'amap', false)); return; }
      // 手机：先按配置的首选商家尝试拉起 App，全失败再给选择面板
      var vendor = info.provider === 'baidu' ? 'baidu' : 'amap';
      var list = candidates(info, vendor);
      var fallback = function () { showSheet(info, { failed: LABEL[vendor] }); };
      if (hooks.onScheme) { hooks.onScheme(list[0], fallback); return; }
      tryCandidates(list, fallback);
    }

    link.addEventListener('click', go);
    link.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') go(e);
    });
  }

  /**
   * 真机排查浮层：链接后加 `?__navdebug=1` 才出现（生产不受影响）。
   *
   * 为什么需要它：鸿蒙 / 安卓的差异（UA 识别、scheme 注册、浏览器拦截）
   * 只有在真机上才能验，而真机没有控制台。把 UA、平台判定、各家拼出来的 scheme
   * 全部列出来，每一项都能点着试 —— 哪条能拉起一眼可见，用户也能截图反馈。
   */
  function navDebug() {
    if (!/[?&]__navdebug=1/.test(global.location.search || '')) return;
    if (document.getElementById('invite-nav-debug')) return;

    function qp(k) {
      var m = new RegExp('[?&]' + k + '=([^&]*)').exec(global.location.search || '');
      return m ? decodeURIComponent(m[1]) : '';
    }
    var site = global.__SITE__ || {};
    var map = site.map || {};
    var brand = site.brand || {};
    var info = {
      lng: Number(qp('lng') || map.longitude || 120.0876),
      lat: Number(qp('lat') || map.latitude || 30.1345),
      name: brand.place || '调试地点',
      address: brand.address || '',
      provider: map.provider || 'amap',
    };
    var p = platformInfo();

    var box = document.createElement('div');
    box.id = 'invite-nav-debug';
    box.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483000;'
      + 'padding:10px 12px 12px;border-radius:12px;background:rgba(0,0,0,.84);color:#fff;'
      + 'font:11px/1.6 ui-monospace,Menlo,Consolas,monospace;max-height:58vh;overflow:auto;'
      + '-webkit-overflow-scrolling:touch';

    var pre = document.createElement('div');
    pre.style.cssText = 'white-space:pre-wrap;word-break:break-all;margin-bottom:6px';
    pre.textContent = 'UA: ' + UA
      + '\nios=' + p.ios + ' android=' + p.android + ' harmony=' + p.harmony
      + ' harmonyNext=' + p.harmonyNext + ' wechat=' + p.wechat + ' mobile=' + p.mobile
      + '\nwxSdk=' + p.wxSdk + '  reason=' + p.wxSdkReason
      + '\ncoord: ' + info.lng + ',' + info.lat + '  provider=' + info.provider;
    box.appendChild(pre);

    // 微信内单独给一条「试 wx.openLocation」——这条路走通就说明公众号配置对了
    if (IS_WECHAT) {
      var wxBtn = document.createElement('button');
      wxBtn.type = 'button';
      wxBtn.textContent = '试 wx.openLocation（微信地图 → 导航）';
      wxBtn.style.cssText = 'display:block;width:100%;margin:4px 0 8px;padding:8px;border-radius:8px;'
        + 'border:0;background:#07c160;color:#fff;font:12px/1.4 inherit';
      wxBtn.addEventListener('click', function () {
        if (!openInWeChat(info)) {
          wxBtn.textContent = '不可用：' + (p.wxSdk ? 'wx.openLocation 未定义' : 'JS-SDK 未就绪（' + p.wxSdkReason + '）');
        }
      });
      box.appendChild(wxBtn);
    }

    ['amap', 'baidu', 'qq'].forEach(function (k) {
      var list = candidates(info, k);
      var row = document.createElement('div');
      row.textContent = '▸ ' + k + (list.length > 1 ? '（' + list.length + ' 个候选）' : '');
      row.style.cssText = 'margin-top:6px;opacity:.75';
      box.appendChild(row);
      list.forEach(function (u) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = '试 ' + u.slice(0, 40) + (u.length > 40 ? '…' : '');
        b.style.cssText = 'display:block;width:100%;margin:4px 0;padding:8px;border-radius:8px;'
          + 'border:1px solid rgba(255,255,255,.32);background:rgba(255,255,255,.1);color:#fff;'
          + 'font:11px/1.4 ui-monospace,monospace;text-align:left;word-break:break-all';
        b.addEventListener('click', function () {
          launchScheme(u, function () {
            b.style.borderColor = '#e2725b';
            b.style.background = 'rgba(226,114,91,.22)';
          });
        });
        box.appendChild(b);
      });
    });

    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = '关闭调试面板';
    close.style.cssText = 'display:block;width:100%;margin-top:8px;padding:8px;border-radius:8px;'
      + 'border:0;background:#fff;color:#222;font:12px/1.4 inherit';
    close.addEventListener('click', function () { box.parentNode.removeChild(box); });
    box.appendChild(close);

    document.body.appendChild(box);
  }

  global.InviteNav = {
    attach: attach,
    showSheet: showSheet,
    build: build,           // 供自检
    candidates: candidates, // 供自检 / 调试面板
    __hooks: hooks,         // 仅供验收脚本（见上方注释），生产不用
    platform: platformInfo,
  };

  function boot() { try { navDebug(); } catch (e) { /* 调试面板绝不拖累正常流程 */ } }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window);
