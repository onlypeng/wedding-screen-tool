/**
 * 邀请函模板引擎：注册表 + 数据驱动板块渲染器。
 *
 * 设计目标（与用户需求对应）：
 *   · 模板配置与渲染逻辑解耦 —— 模板只是一份「声明」：主题变量 + 板块清单
 *     （sections），渲染器按清单逐个构建 DOM。新增/替换模板 = 注册一份新
 *     声明，一行渲染代码都不用改。
 *   · 数据驱动 —— 板块里的文案写 {{变量}} 占位符，由 invite-vars.js 统一
 *     填充；照片槽位用 data-slot 标注，由 invite-photo.js 按配置裁剪。
 *
 * 模板声明示例（见 public/js/templates/*.js）：
 *
 *   InviteTpl.register('forest', {
 *     name: '森语',
 *     theme: { '--tpl-bg': '#f2f5ef', '--tpl-accent': '#5f7d5c', ... },
 *     sections: [
 *       { type: 'cover',    slot: 1, kicker: 'WEDDING INVITATION' },
 *       { type: 'text',     kicker: 'OUR STORY', title: '我们的故事', body: '{{groom}} 与 {{bride}}…' },
 *       { type: 'photo',    slot: 2, ratio: '3:4', caption: '{{venue}}' },
 *       { type: 'gallery',  slots: [3, 4, 5], ratio: '1:1', cols: 3 },
 *       { type: 'countdown' },
 *       { type: 'video' },
 *       { type: 'map' },
 *       { type: 'rsvp',     mode: 'inline', title: '出席回执' },
 *       { type: 'comments', mode: 'floating', label: '送上祝福' },
 *       { type: 'closing',  text: '期待您的到来' }
 *     ]
 *   });
 *
 * 页面引导（模板子目录 index.html 底部）：
 *   InviteCommon.inject();
 *   … 公共脚本 …
 *   InviteCommon.boot('forest');
 *   window.__INVITE_RUNTIME__.onConfigReady(function (config) {
 *     var layout = (config.invite && config.invite.layout) || 'classic';
 *     // 编辑预览不走路由（invite-common 里已拦），直接渲染本页模板
 *     InviteTpl.render(window.__INVITE_EDIT__ ? 'forest' : layout);
 *   });
 *
 * 依赖（都有就自动生效，缺了就跳过对应环节）：
 *   invite-vars.js（占位符填充）、invite-photo.js（比例裁剪与焦点）、
 *   invite-forms.js（回执 / 留言面板）、invite-common.js（入场 / 灯箱 / 地图）。
 */
(function (global) {
  'use strict';

  var registry = {};   // id -> {name, theme, sections}

  function el(tag, cls, html) {
    var n = global.document.createElement(tag);
    if (cls) n.className = cls;
    if (html !== undefined) n.innerHTML = html;   // 只装模板声明的静态文案
    return n;
  }

  function abs(url) {
    if (!url) return url;
    if (/^(https?:)?\/\//i.test(url) || url.indexOf('data:') === 0) return url;
    return (global.__SITE_API_BASE__ || '') + url;
  }

  /** 第 N 槽照片地址：交给运行时解析（编辑模式自动换成管理台草稿），拿不到返回 null */
  function photoUrlFor(slot) {
    var rt = global.__INVITE_RUNTIME__;
    if (rt && typeof rt.photoUrl === 'function') {
      var u = rt.photoUrl(slot);
      return u ? abs(u) : null;
    }
    return null;
  }

  /**
   * 照片槽 frame：比例裁剪 + 焦点（invite-photo.js mountAll 时落地）。
   * 没有照片时给 data-empty 占位块，别让版面塌掉。
   */
  function buildFrame(slot, ratio, cls) {
    var fig = el('figure', 'ip-frame' + (cls ? ' ' + cls : ''));
    fig.setAttribute('data-slot', String(slot));
    if (ratio) fig.setAttribute('data-ratio', ratio);
    var url = photoUrlFor(slot);
    if (url) {
      var img = el('img');
      img.alt = '婚礼照片';
      img.setAttribute('src', url);
      fig.setAttribute('data-loading', '1');
      img.addEventListener('load', function () { fig.removeAttribute('data-loading'); });
      img.addEventListener('error', function () {
        fig.setAttribute('data-empty', '1');
        fig.removeAttribute('data-loading');
      });
      fig.appendChild(img);
    } else {
      fig.setAttribute('data-empty', '1');
    }
    return fig;
  }

  /** 板块标题头（复用 scroll-common.css 的 .sec-head） */
  function secHead(kicker, title) {
    if (!kicker && !title) return null;
    var head = el('div', 'sec-head');
    if (kicker) head.appendChild(el('span', 'en'));
    if (title) head.appendChild(el('h2'));
    head.appendChild(el('div', 'rule'));
    // 占位文字放文本节点，交给 InviteVars 填 {{变量}}
    var en = head.querySelector('.en'), h2 = head.querySelector('h2');
    if (en) en.textContent = kicker || '';
    if (h2) h2.textContent = title || '';
    return head;
  }

  // ---------------------------------------------------------------- 板块构建器

  var builders = {

    /** 封面：满屏照片 + 新人姓名 / 婚期（可配 kicker 与下滑提示文案） */
    cover: function (o) {
      var sec = el('section', 'tpl-cover');
      sec.appendChild(buildFrame(o.slot || 1, o.ratio || '', 'tpl-cover-frame'));
      sec.appendChild(el('div', 'tpl-cover-veil'));
      var inner = el('div', 'tpl-cover-inner');
      var kicker = el('p', 'tpl-cover-kicker');
      kicker.textContent = o.kicker || 'WEDDING INVITATION';
      var names = el('h1', 'tpl-cover-names');
      var g = el('span'); g.textContent = '{{groom}}';
      var amp = el('i', 'amp', '&amp;');
      var b = el('span'); b.textContent = '{{bride}}';
      names.appendChild(g); names.appendChild(amp); names.appendChild(b);
      var date = el('p', 'tpl-cover-date');
      date.textContent = '{{date}} · {{weekday}}';
      var lunar = el('p', 'tpl-cover-lunar');
      lunar.textContent = '{{lunar}}';
      inner.appendChild(kicker); inner.appendChild(names);
      inner.appendChild(date); inner.appendChild(lunar);
      sec.appendChild(inner);
      var hint = el('div', 'tpl-cover-hint');
      hint.setAttribute('aria-hidden', 'true');
      sec.appendChild(hint);
      return sec;
    },

    /** 文字板块：标题 + 正文（正文支持 {{变量}} 与换行） */
    text: function (o) {
      var sec = el('section', 'tpl-sec');
      var head = secHead(o.kicker, o.title);
      if (head) sec.appendChild(head);
      var body = el('div', 'tpl-body');
      body.textContent = o.body || '';   // white-space:pre-line 处理换行
      sec.appendChild(body);
      return sec;
    },

    /** 单张照片：独立板块，比例由 data-ratio 控制 */
    photo: function (o) {
      var sec = el('section', 'tpl-sec tpl-sec-photo');
      var fig = buildFrame(o.slot, o.ratio || '3:4', 'tpl-photo-frame');
      if (o.width) fig.style.maxWidth = (parseInt(o.width, 10) || 100) + '%';
      sec.appendChild(fig);
      if (o.caption) {
        var cap = el('figcaption', 'tpl-caption');
        cap.textContent = o.caption;
        sec.appendChild(cap);
      }
      return sec;
    },

    /** 照片墙：多槽网格，首墙自动绑定灯箱（id=gallery） */
    gallery: function (o) {
      var sec = el('section', 'tpl-sec');
      var slots = (o.slots || []).filter(function (n) { return n > 0; });
      if (!slots.length) return null;
      var grid = el('div', 'tpl-grid');
      grid.setAttribute('data-cols', String(o.cols || Math.min(slots.length, 3)));
      if (!global.document.getElementById('gallery')) grid.id = 'gallery';
      for (var i = 0; i < slots.length; i++) {
        grid.appendChild(buildFrame(slots[i], o.ratio || '1:1', 'tpl-grid-frame'));
      }
      sec.appendChild(grid);
      if (o.caption) {
        var cap = el('p', 'tpl-caption');
        cap.textContent = o.caption;
        sec.appendChild(cap);
      }
      return sec;
    },

    /** 倒计时：按 brand.weddingDate 实时跳动，日期无效整块隐藏 */
    countdown: function (o) {
      var m = String((global.__SITE__ && global.__SITE__.brand
        && global.__SITE__.brand.weddingDate) || '')
        .match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
      var target = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 10, 58, 0) : null;
      if (!target || isNaN(target.getTime())) return null;

      var sec = el('section', 'tpl-sec tpl-sec-count');
      var head = secHead(o.kicker || 'COUNTDOWN', o.title || '距离我们的婚礼');
      if (head) sec.appendChild(head);
      var row = el('div', 'tpl-count');
      var cells = [];
      [['d', '天'], ['h', '时'], ['m', '分'], ['s', '秒']].forEach(function (pair) {
        var cell = el('div', 'tpl-count-cell');
        var num = el('b', 'tpl-count-num');
        var lab = el('span', 'tpl-count-label', pair[1]);
        cell.appendChild(num); cell.appendChild(lab);
        row.appendChild(cell);
        cells.push({ el: num, unit: pair[0] });
      });
      sec.appendChild(row);

      function tick() {
        var diff = Math.max(0, target.getTime() - Date.now());
        var s = Math.floor(diff / 1000);
        var vals = {
          d: Math.floor(s / 86400),
          h: Math.floor(s % 86400 / 3600),
          m: Math.floor(s % 3600 / 60),
          s: s % 60
        };
        for (var i = 0; i < cells.length; i++) {
          cells[i].el.textContent = String(vals[cells[i].unit]);
        }
      }
      tick();
      setInterval(tick, 1000);
      return sec;
    },

    /** 视频邀约：invite.videoUrl 配置了才显示（板块 id 对齐运行时 applyVideo） */
    video: function (o) {
      var url = (global.__SITE__ && global.__SITE__.invite && global.__SITE__.invite.videoUrl) || '';
      if (!url) return null;
      var sec = el('section', 'tpl-sec invite-video');
      sec.id = 'inviteVideoSection';
      var head = secHead(o.kicker || 'OUR FILM', o.title || '视频邀约');
      if (head) sec.appendChild(head);
      var video = el('video');
      video.setAttribute('controls', '');
      video.setAttribute('playsinline', '');
      video.setAttribute('preload', 'metadata');
      video.setAttribute('src', abs(url));
      sec.appendChild(video);
      return sec;
    },

    /** 婚礼地点：地图 + 导航按钮（由 invite-common 的 mountMap 接管渲染） */
    map: function (o) {
      var sec = el('section', 'tpl-sec');
      var head = secHead(o.kicker || 'LOCATION', o.title || '婚礼地点');
      if (head) sec.appendChild(head);
      var venue = el('p', 'tpl-venue');
      venue.textContent = '{{venue}}';
      var addr = el('p', 'tpl-addr');
      addr.textContent = '{{address}}';
      sec.appendChild(venue); sec.appendChild(addr);
      var box = el('div', 'tpl-mapbox');
      var mapEl = el('div');
      mapEl.id = 'map';
      box.appendChild(mapEl);
      sec.appendChild(box);
      var nav = el('a', 'tpl-nav', '打开导航');
      nav.id = 'navLink';
      nav.target = '_blank';
      nav.rel = 'noopener';
      sec.appendChild(nav);
      return sec;
    },

    /** 出席回执：inline 内嵌 / floating 底部动作栏（收集后统一挂载） */
    rsvp: function (o, floating) {
      var F = global.InviteForms;
      if (!F) return null;
      if (o.mode === 'floating') {
        floating.push({
          type: 'rsvp', label: o.label || '填写回执', icon: o.icon || '✉',
          title: o.title || '出席回执', build: function () { return F.rsvpPanel(); }
        });
        return null;
      }
      var sec = el('section', 'tpl-sec tpl-sec-form');
      var head = secHead(o.kicker || 'R.S.V.P', o.title || '出席回执');
      if (head) sec.appendChild(head);
      sec.appendChild(F.rsvpPanel());
      return sec;
    },

    /** 祝福留言：inline 内嵌 / floating 底部动作栏 */
    comments: function (o, floating) {
      var F = global.InviteForms;
      if (!F) return null;
      if (o.mode === 'floating') {
        floating.push({
          type: 'comments', label: o.label || '送上祝福', icon: o.icon || '♥',
          title: o.title || '宾客祝福', build: function () { return F.commentsPanel(); }
        });
        return null;
      }
      var sec = el('section', 'tpl-sec tpl-sec-form');
      var head = secHead(o.kicker || 'BLESSINGS', o.title || '宾客祝福');
      if (head) sec.appendChild(head);
      sec.appendChild(F.commentsPanel());
      return sec;
    },

    /** 结尾：一句收束语 + 新人落款 */
    closing: function (o) {
      var footer = el('footer', 'tpl-closing');
      var line = el('p', 'tpl-closing-text');
      line.textContent = o.text || '诚邀您见证我们的幸福时刻';
      var names = el('p', 'tpl-closing-names');
      names.textContent = '{{groom}} & {{bride}}';
      footer.appendChild(line);
      footer.appendChild(names);
      return footer;
    }
  };

  // ---------------------------------------------------------------- 渲染

  /** 主题变量写到 :root，模板 CSS 只用 var(--tpl-*) 取值 */
  function applyTheme(theme) {
    if (!theme) return;
    var rootStyle = global.document.documentElement.style;
    for (var k in theme) {
      if (Object.prototype.hasOwnProperty.call(theme, k)) rootStyle.setProperty(k, theme[k]);
    }
  }

  /** 渲染完成后的统一增强：变量填充、照片裁剪、入场 / 灯箱 / 地图 */
  function enhance() {
    if (global.InviteVars) { try { global.InviteVars.apply(global.document); } catch (e) { /* 不阻塞 */ } }
    if (global.InvitePhoto) { try { global.InvitePhoto.mountAll(global.document); } catch (e) { /* 不阻塞 */ } }
    var C = global.InviteCommon;
    if (C) {
      try { C.mountReveal && C.mountReveal(); } catch (e) { /* 不阻塞 */ }
      try { C.mountLightbox && C.mountLightbox('gallery'); } catch (e) { /* 不阻塞 */ }
      try { C.mountMap && C.mountMap(); } catch (e) { /* 不阻塞 */ }
    }
  }

  /**
   * 渲染一个模板到 host（缺省 #tpl-root，再退 body）。
   * 返回实际渲染的板块数；重复渲染同一 host 返回 -1（幂等保护）。
   */
  function render(id, host) {
    var spec = registry[id];
    if (!spec) return 0;
    host = host || global.document.getElementById('tpl-root') || global.document.body;
    if (host.getAttribute('data-tpl-rendered')) return -1;
    host.setAttribute('data-tpl-rendered', id);

    applyTheme(spec.theme);
    // 模板自带的少量差异样式（spec.style）：一套模板一个 style 标签，随注册注入
    if (spec.style && !global.document.getElementById('tpl-style-' + id)) {
      var st = global.document.createElement('style');
      st.id = 'tpl-style-' + id;
      st.textContent = String(spec.style);
      global.document.head.appendChild(st);
    }
    var floating = [];
    var sections = spec.sections || [];
    var count = 0;
    for (var i = 0; i < sections.length; i++) {
      var s = sections[i];
      var build = builders[s.type];
      if (!build) {
        if (global.console && console.warn) console.warn('[邀请函模板] 未知板块类型：' + s.type);
        continue;
      }
      var node = null;
      try { node = build(s, floating); } catch (e) {
        if (global.console && console.error) console.error('[邀请函模板] 板块渲染失败：' + s.type, e);
      }
      if (node) {
        if (s.type !== 'cover' && s.type !== 'closing') node.classList.add('reveal');
        host.appendChild(node);
        count++;
      }
    }
    // 浮层入口（底部动作栏）挂在 body 上，不随板块滚动
    if (floating.length && global.InviteForms) {
      try { global.InviteForms.mountActions(global.document.body, floating); } catch (e) { /* 不阻塞 */ }
    }
    enhance();
    return count;
  }

  // ---------------------------------------------------------------- 注册表 API

  global.InviteTpl = {
    /** 注册模板声明；同 id 重复注册以后者为准（便于覆盖微调） */
    register: function (id, spec) {
      if (!id || !spec) return id;
      registry[id] = spec;
      return id;
    },
    get: function (id) { return registry[id] || null; },
    has: function (id) { return !!registry[id]; },
    list: function () { return Object.keys(registry); },
    render: render,
    /** 供自检：板块构建器清单 */
    builders: builders
  };
})(window);
