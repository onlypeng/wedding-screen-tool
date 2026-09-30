/**
 * 邀请函动态变量体系。
 *
 * 模板与布局页里的文案不再各自硬编码 —— 页面里写 {{变量}} 占位符，
 * 配置就绪后由这里统一填充。变量一律来自 /config/public 的同一份数据
 * （window.__SITE__），换一场婚礼只改后台，任何模板都跟着变。
 *
 * 固定变量（快照自 brand / map / invite）：
 *   groom 新郎 · bride 新娘 · date 婚期文本 · lunar 农历 · venue 宴会地点
 *   address 详细地址 · hotel 地图标注名 · contact 联系电话 · phone 同 contact
 *   year / month / day 婚期拆解 · weekday 星期几
 * 动态变量（宾客产生，异步到账后自动补一轮填充）：
 *   rsvpConfirmed 已确认出席的回执份数 · rsvpPeople 已确认出席的总人数
 *
 * 用法：
 *   InviteVars.apply(document);          // 填充整个文档（配置就绪后调用）
 *   InviteVars.get('groom');             // 直接取值
 *   InviteVars.define('my', function () { return '...'; });
 */
(function (global) {
  'use strict';

  var registry = {};      // name -> 值或取值函数
  var pending = 0;        // 未到账的异步变量数（防 fill 完就丢）
  var applied = false;

  function cfg() { return global.__SITE__ || {}; }
  function brand() { return cfg().brand || {}; }
  function map() { return cfg().map || {}; }

  function weekdayCN(dateText) {
    var m = String(dateText || '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
    if (!m) return '';
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return isNaN(d.getTime()) ? ''
      : ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][d.getDay()];
  }

  function installStaticVars() {
    var b = brand(), m = map();
    var dateText = b.dateShort || b.weddingDate || '';
    var parts = String(b.weddingDate || '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);

    // 农历：site-config.js 算好的 data-site="date-lunar" 文案抄不到，这里独立换算
    var lunar = '';
    try {
      if (b.weddingDate && global.__LUNAR__) {
        var d = parts ? new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])) : null;
        lunar = d && !isNaN(d.getTime()) ? (global.__LUNAR__.fromSolar(d) || '') : '';
      }
    } catch (e) { lunar = ''; }

    define('groom', b.groom || '');
    define('bride', b.bride || '');
    define('date', dateText);
    define('lunar', lunar);
    define('venue', b.place || b.venue || '');
    define('address', b.address || b.venueDetail || '');
    define('hotel', m.placeName || b.place || b.venue || '');
    define('contact', b.contact || '');
    define('phone', b.contact || '');
    define('year', parts ? parts[1] : '');
    define('month', parts ? String(Number(parts[2])) : '');
    define('day', parts ? String(Number(parts[3])) : '');
    define('weekday', weekdayCN(b.weddingDate));
  }

  /** 注册变量：fn 可以返回值；返回 Promise 时到账后自动补一轮填充 */
  function define(name, fn) {
    registry[name] = fn;
    var v = typeof fn === 'function' ? fn() : fn;
    if (v && typeof v.then === 'function') {
      pending++;
      v.then(function (real) {
        registry[name] = function () { return real; };
        pending--;
        if (applied) fill(global.document);
      }).catch(function () { pending--; });
    }
    return name;
  }

  /** 动态变量（宾客数据） */
  function installGuestVars() {
    var base = global.__SITE_API_BASE__ || '';
    var fetchSummary = function () {
      return fetch(base + '/invite/rsvp/summary', { credentials: 'same-origin' })
        .then(function (r) { return r.json(); })
        .then(function (body) {
          if (!body || body.code !== 200 || !body.data) return '';
          return body.data;
        })
        .catch(function () { return null; });
    };
    define('rsvpConfirmed', function () {
      return fetchSummary().then(function (s) {
        return s ? String(s.confirmed || 0) : '';
      });
    });
    define('rsvpPeople', function () {
      return fetchSummary().then(function (s) {
        return s ? String(s.people || 0) : '';
      });
    });
  }

  /** 递归填充元素里的 {{var}} 占位符（只动文本节点，不改属性/结构） */
  function fill(root) {
    if (!root) return;
    var walker = root.ownerDocument
      ? root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false)
      : global.document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
    var node;
    var re = /\{\{\s*([a-zA-Z_][\w]*)\s*\}\}/g;
    while ((node = walker.nextNode())) {
      var text = node.nodeValue;
      if (!text || text.indexOf('{{') < 0) continue;
      re.lastIndex = 0;
      if (!re.test(text)) continue;
      re.lastIndex = 0;
      node.nodeValue = text.replace(re, function (all, name) {
        var entry = registry[name];
        var v = typeof entry === 'function' ? entry() : entry;
        // 异步变量没到账先保持占位原样（到账后会补一轮），别填成 "undefined"
        if (v === undefined || v === null) return all;
        return String(v);
      });
    }
  }

  /** 填充 root（缺省整个文档）内所有占位符 */
  function apply(root) {
    installStaticVars();
    applied = true;
    var target = root || global.document;
    fill(target);
    // 动态变量按需安装：页面上真的还有 {{rsvp*}} 占位符才去拉汇总接口，
    // 别让每张邀请函都多发一次请求。（不能判 pending>0 —— 动态变量正是
    // 在 installGuestVars 里才注册计数的，先判永远为 0，占位符永远填不上。）
    if (/\{\{\s*rsvp[A-Za-z]*\s*\}\}/.test(target.textContent || '')) installGuestVarsOnce();
    return countPlaceholders(target);
  }

  var guestVarsInstalled = false;
  function installGuestVarsOnce() {
    if (guestVarsInstalled) return;
    guestVarsInstalled = true;
    installGuestVars();
  }

  /** 取变量当前值（模板渲染器构建 DOM 时直接取值用） */
  function get(name) {
    var entry = registry[name];
    var v = typeof entry === 'function' ? entry() : entry;
    if (v && typeof v.then === 'function') return '';   // 异步变量同步取值为空
    return v === undefined || v === null ? '' : String(v);
  }

  function countPlaceholders(root) {
    var n = (root.textContent || '').match(/\{\{\s*[a-zA-Z_][\w]*\s*\}\}/g);
    return n ? n.length : 0;
  }

  global.InviteVars = {
    apply: apply,
    get: get,
    define: define,
    /** 还有多少异步变量没到账（自检用） */
    pending: function () { return pending; }
  };
})(window);
