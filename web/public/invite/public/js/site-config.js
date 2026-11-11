/**
 * 站点运行时配置加载器（移植：字段名对齐 worktree 的 PublicConfigDto）。
 *
 * 邀请函上的婚礼日期、地点文案、地图坐标、百度 AK、照片、音乐、模板，
 * 统一由后端下发：页面加载时调一次 GET /config/public，把结果写进 window.__SITE__。
 *
 * 与主仓库的字段名差异（worktree 后端 PublicConfigDto 口径）：
 *   brand.dateText    → brand.dateShort   （短日期，如「10月3日」）
 *   brand.dateDetail  → （无对应字段；农历由 weddingDate 自动换算）
 *   brand.venue       → brand.place       （地点简称）
 *   brand.venueDetail → brand.address     （详细地址）
 *   map.baiduAk       → map.ak            （百度地图 AK）
 * 其余字段（groom/bride/weddingDate/contact/title、map 坐标与 placeName）同名。
 *
 * 约定：
 *   - 带 data-site="xxx" 的元素，文本会被配置里对应的值覆盖
 *   - 百度地图脚本按配置里的 AK 动态加载，地图未就绪时 initMap 会自行重试
 *   - 照片 / 音乐 / 模板交给 invite-runtime.js 落地（见该文件顶部说明）
 *   - 接口不可用时回落到下面的兜底值，保证邀请函本身始终能正常展示
 */
(function () {
  'use strict';

  var FALLBACK = {
    activityCode: 'timePrize',
    brand: {
      title: '',
      dateShort: '',
      weddingDate: '',
      place: '',
      address: '',
      contact: '',
      groom: '',
      bride: ''
    },
    map: {
      // 0 表示「没拿到配置」：地图页会据此提示「位置还没设置」，
      // 而不是把镜头定到 (0,0)。真实的坐标只在后端配置/管理台里。
      longitude: 0,
      latitude: 0,
      zoom: 15,
      placeName: '',
      ak: ''
    },
    invite: {
      layout: 'classic',
      photos: [],
      musicUrl: '',
      musicEnabled: true,
      videoUrl: '',
      copy: {}
    }
  };

  // 先放兜底值，主脚本随时读取都不会拿到 undefined
  window.__SITE__ = window.__SITE__ || FALLBACK;

  /**
   * 后端地址。同域反代部署时为空串（走相对路径）；
   * 前后端不同域时由 index.html 注入 window.__WEDDING_API_BASE__。
   * 单独挂到 window 上，因为 invite-runtime.js 拼图片/音乐地址时也要用。
   */
  var apiBase = (function () {
    var injected = window.__WEDDING_API_BASE__;
    return typeof injected === 'string' && injected
      ? injected.replace(/\/+$/, '')
      : '';
  })();
  window.__SITE_API_BASE__ = apiBase;

  /** 地图区域的降级提示。第 7 屏下方本来就写着具体地址，这里只要不留白块就好 */
  function showMapFailure(detail) {
    var host = document.getElementById('map');
    if (!host || host.getAttribute('data-failed')) return;
    host.setAttribute('data-failed', '1');
    host.innerHTML = '<p class="map-failed">地图没能加载出来<br>'
      + '<span>' + detail + '</span></p>';
  }

  /**
   * 检查地图是否可用，不可用就给个降级提示。
   *
   * 注意这里<b>不再</b>动态插 <script> 去加载百度地图：那样子加载不出来。
   * 百度地图主脚本靠 document.write 加载实现脚本，浏览器会拦截「解析结束后由
   * 异步脚本触发的跨域 document.write」。所以脚本已经在页面解析阶段写进文档了，
   * 这里只负责确认结果。
   */
  function loadBaiduMap(ak) {
    // 百度地图拒绝服务（AK 被禁用、或没授权本域名）时，页面开头拦下来的那句 alert
    // 就是原因；地图稍后渲染时再被拒，就走这个回调。
    window.__onMapRefused = function (reason) {
      showMapFailure('地图没能加载：' + reason);
    };
    if (window.__mapRefusedReason) {
      showMapFailure('地图没能加载：' + window.__mapRefusedReason);
      return;
    }
    if (window.BMap) return;
    if (!ak) {
      // 后台没配 AK（或把它清空了）：地图用不了，但别让宾客对着空白发愣
      showMapFailure('后台还没有配置百度地图 AK，具体地址见下方文字');
      return;
    }
    // 有 AK 却没等到 BMap：脚本可能还在路上，等一会儿再确认；
    // 一直不来就是被网络或 AK 白名单挡住了。
    var tries = 0;
    var timer = setInterval(function () {
      if (window.BMap) { clearInterval(timer); return; }
      if (++tries <= 40) return;
      clearInterval(timer);
      showMapFailure(window.__mapRefusedReason
        || '地图没能加载出来：多半是网络原因，或这个 AK 未授权本域名'
          + '（百度地图控制台里的白名单）。具体地址见下方文字');
    }, 200);
  }

  /** 把配置值写到所有标记了 data-site 的节点上（只改文本，不动包裹元素） */
  function applyText(key, value) {
    if (value === undefined || value === null || value === '') return;
    var nodes = document.querySelectorAll('[data-site="' + key + '"]');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].textContent = value;
    }
  }

  /**
   * 从一串文本里抠出可拨打的电话号码；不像号码返回 null。
   *
   * <p>为什么要「像不像」这一判：联系方式字段是自由文本，存「新郎&新娘」
   * 这种名称完全合理 —— 那种情况下渲染成 tel: 链接，宾客点下去只会调起
   * 一个拨错号的界面。规则：文本里第一段 7~15 位数字（允许空格/横杠/加号/
   * 括号混排）才算；「138-1234-5678」「张经理 13812345678」都能正确抠出，
   * 「新郎&新娘」「138 找小王 139 找小李」抠不出（两段号码不猜）。
   */
  function phoneOf(text) {
    if (!text) return null;
    var m = String(text).match(/\d[\d\s\-+()]{5,}\d/);
    if (!m) return null;
    var digits = m[0].replace(/\D/g, '');
    return digits.length >= 7 && digits.length <= 15 ? digits : null;
  }
  // 模板引擎的结尾板块（invite-tpl.js）也要用同一套判定，挂到 window 上
  window.__WED_PHONE_OF__ = phoneOf;

  /**
   * 联系方式写入 + 一键拨号：像电话号码就把节点内容换成 tel: 链接
   * （保留原包裹元素与样式类，只往里装一个 <a>）。
   */
  function applyContact(value) {
    if (value === undefined || value === null || value === '') return;
    var phone = phoneOf(value);
    var nodes = document.querySelectorAll('[data-site="contact"]');
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      node.textContent = '';
      if (!phone) {
        node.textContent = value;   // 名称类：原样显示，不给链接
        continue;
      }
      var a = document.createElement('a');
      a.href = 'tel:' + phone;
      a.textContent = value;
      node.appendChild(a);
    }
  }

  /** 阳历婚期 → 农历文本。日期非法或超出支持范围时返回空串 */
  function lunarOf(weddingDate) {
    if (!weddingDate || !window.__LUNAR__) return '';
    var m = String(weddingDate).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
    if (!m) return '';
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (isNaN(d.getTime())) return '';
    return window.__LUNAR__.fromSolar(d) || '';
  }

  /**
   * 模板文案覆盖：带 data-copy="键" 的块，配置了对应文本就整体替换
   * （换行转 <br>，文本做 HTML 转义）。键缺省时保持页面原文。
   */
  function applyCopy(copy) {
    if (!copy) return;
    var nodes = document.querySelectorAll('[data-copy]');
    for (var i = 0; i < nodes.length; i++) {
      var text = copy[nodes[i].getAttribute('data-copy')];
      if (text === undefined || text === null || text === '') continue;
      nodes[i].innerHTML = String(text)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/\r?\n/g, '<br>');
    }
  }

  function apply(data) {
    window.__SITE__ = data;
    if (data.brand) {
      if (data.brand.title) document.title = data.brand.title;
      applyText('groom', data.brand.groom);
      applyText('bride', data.brand.bride);
      applyText('date-text', data.brand.dateShort);
      applyText('venue', data.brand.place);
      applyText('venue-detail', data.brand.address);
      applyContact(data.brand.contact);   // 像号码才升级成 tel: 一键拨号
      // 农历：设置了阳历婚期就自动换算（worktree 无手动 dateDetail 字段）
      var lunar = lunarOf(data.brand.weddingDate);
      applyText('date-lunar', lunar);
      applyText('date-detail', lunar);
    }
    if (data.map) {
      loadBaiduMap(data.map.ak);
      // 用户可能已经滑到地图页、地图也建好了，这时配置才到 ——
      // 把标注挪到后台设置的坐标（地图的坐标原来写死在页面里）
      if (window.__INVITE_MAP__) window.__INVITE_MAP__.reload();
    }
    if (data.invite && data.invite.copy) applyCopy(data.invite.copy);
    // 照片、音乐、模板交给运行时落地
    if (window.__INVITE_RUNTIME__) {
      window.__INVITE_RUNTIME__.apply(data);
    } else {
      /*
        运行时还没加载完 —— 这一步不是「理论上的时序问题」，是会真实发生的：

        本文件由 document.write 注入，紧接着注入的还有百度地图的主脚本
        （见 invite-common.js 的 injectHead）。地图脚本是跨域的，网络慢时它
        会一直卡在 document.write 上，后面的解析（含 invite-runtime.js）就
        停在那里；而本文件的 fetch 是异步的，常常先一步回来。

        此时若只是丢掉结果，邀请函就**永远停在空白页**：onConfigReady 的回调
        排着队，却再也没人来触发它。而且没有任何报错 —— 页面只是空的。

        所以先把结果挂到 window 上，由 invite-runtime.js 加载后自己取走。
      */
      window.__WED_PENDING_CONFIG__ = data;
    }
  }

  fetch(apiBase + '/config/public', { credentials: 'same-origin' })
    .then(function (res) { return res.json(); })
    .then(function (body) {
      if (body && body.code === 200 && body.data) apply(body.data);
    })
    .catch(function () {
      // 拉不到配置（例如以 file:// 直接打开页面）时用兜底 AK，其余保持页面静态文案
      loadBaiduMap(FALLBACK.map.ak);
    });
})();
