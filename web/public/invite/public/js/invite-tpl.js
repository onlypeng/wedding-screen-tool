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
  function buildFrame(slot, ratio, cls, eager) {
    var fig = el('figure', 'ip-frame' + (cls ? ' ' + cls : ''));
    fig.setAttribute('data-slot', String(slot));
    if (ratio) fig.setAttribute('data-ratio', ratio);
    var url = photoUrlFor(slot);
    if (url) {
      var img = el('img');
      img.alt = '婚礼照片';
      /*
        长页里照片会到十几张（拼贴 5 + 主图 1 + 轮播 2 + 相册 4 …）：
        首屏之外的图必须 `loading="lazy"`，否则打开瞬间十几张大图一起抢带宽，
        封面反而最后才出来（用户看到的第一屏是空的）。
        `decoding="async"` 让解码离开主线程，滚动更顺。
        封面单独传 eager —— 它是首屏，懒加载会让它变成「打开先空白一下」。
      */
      img.setAttribute('loading', eager ? 'eager' : 'lazy');
      img.setAttribute('decoding', 'async');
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
      /*
        没传照片时给整块挂 `data-empty-cover`：CSS 据此把「照片 + 暗幕」换成
        主题色纸纹 + 细线框的排版封面（浅底深字）。不挂这个标记的话，
        白字压在浅色底纹上几乎看不见 —— 这是「还没上传照片」时最难看的形态。
      */
      if (!photoUrlFor(o.slot || 1)) sec.setAttribute('data-empty-cover', '1');
      sec.appendChild(buildFrame(o.slot || 1, o.ratio || '', 'tpl-cover-frame', true));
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

    /**
     * 文字板块：标题 + 正文（正文支持 {{变量}} 与换行）。
     *
     * 模板 `motion.text:'lines'` 或板块自带 `lines:true` 时，正文按行拆成
     * `<span class="tpl-line">` 依次浮现 —— 整段一起淡入太平，逐行才有「被念出来」的节奏。
     * 只有真的有换行才拆（一句话拆成一行毫无意义，还会多一层 DOM）。
     */
    text: function (o) {
      // `card: true` → 渲染成浅色卡片（背景用 --tpl-card）。
      // 用于「温馨提示 / 须知」这类列举型内容：连续两段纯文字在长页里会糊成一片，
      // 给一段加深底色就有了块面对比，不用再加图也不用加板块。
      var sec = el('section', 'tpl-sec' + (o.card ? ' tpl-sec-card' : ''));
      var head = secHead(o.kicker, o.title);
      if (head) sec.appendChild(head);
      var raw = String(o.body || '');
      var body = el('div', 'tpl-body');
      var linesMode = o.lines === true
        || (o.lines !== false
          && global.document.documentElement.getAttribute('data-text') === 'lines');
      if (linesMode && raw.indexOf('\n') >= 0) {
        body.className = 'tpl-body tpl-body-lines';
        var parts = raw.split('\n');
        for (var i = 0; i < parts.length; i++) {
          var ln = el('span', 'tpl-line');
          ln.style.setProperty('--i', String(i));
          ln.textContent = parts[i];
          body.appendChild(ln);
        }
      } else {
        body.textContent = raw;   // white-space:pre-line 处理换行
      }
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

      /**
       * 只给**真的变了**的那一位重播跳动动画（秒位每秒一次，天/时/分基本不动）。
       * 先 remove 再读一次 offsetWidth 强制回流，否则同一帧内连改两次动画不会重播。
       * 代价只有每秒一次 reflow，且只发生在变化的那一个元素上。
       */
      function setCell(cell, value) {
        var next = String(value);
        if (cell.el.textContent === next) return;
        cell.el.textContent = next;
        cell.el.classList.remove('tpl-count-tick');
        void cell.el.offsetWidth;
        cell.el.classList.add('tpl-count-tick');
      }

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
          setCell(cells[i], vals[cells[i].unit]);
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
      // 一键拨号：联系方式存的是电话号码才渲染 tel: 链接（存「新郎&新娘」
      // 这类名称时整行不出现 —— 名称点不下去，硬给链接只会调起拨错号的界面）。
      // 判定复用 site-config.js 的 phoneOf（window.__WED_PHONE_OF__）。
      //
      // ★ 读 __SITE__ 而不是 InviteVars.get('contact')：配置早于页面解析完成时，
      // 运行时的 apply() 会把 InviteVars 的注册表安装推迟到 DOMContentLoaded，
      // 而渲染回调立即执行 —— 那一刻注册表还是空的，拨号行会时有时无。
      // __SITE__ 由 site-config.js 在 apply() 第一行设好，读它没有竞态。
      var contact = ((global.__SITE__ && global.__SITE__.brand && global.__SITE__.brand.contact) || '');
      var phone = global.__WED_PHONE_OF__ ? global.__WED_PHONE_OF__(contact) : null;
      if (phone) {
        var row = el('p', 'tpl-closing-contact');
        var a = global.document.createElement('a');
        a.href = 'tel:' + phone;
        a.textContent = '☎ ' + contact;
        row.appendChild(a);
        footer.appendChild(row);
      }
      return footer;
    },

    // ------------------------------------------------------ 以下为二期新增板块
    // 都在同一套「声明 → DOM」的约定里：文案支持 {{变量}}，照片走 buildFrame 拿焦点。

    /**
     * 故事时间轴：左侧一条竖线串起若干节点。
     *
     * items: [{time:'2019', title:'初见', body:'…'}]，body 支持换行。
     */
    timeline: function (o) {
      var items = o.items || [];
      if (!items.length) return null;
      var sec = el('section', 'tpl-sec');
      var head = secHead(o.kicker || 'OUR STORY', o.title || '我们的故事');
      if (head) sec.appendChild(head);
      var line = el('ol', 'tpl-timeline');
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var li = el('li', 'tpl-tl-item');
        var when = el('span', 'tpl-tl-time');
        when.textContent = it.time || '';
        var box = el('div', 'tpl-tl-body');
        var h3 = el('h3', 'tpl-tl-title');
        h3.textContent = it.title || '';
        var p = el('p', 'tpl-tl-text');
        p.textContent = it.body || '';
        box.appendChild(h3);
        if (it.body) box.appendChild(p);
        if (it.slot) box.appendChild(buildFrame(it.slot, it.ratio || '4:3', 'tpl-tl-frame'));
        li.appendChild(when);
        li.appendChild(box);
        line.appendChild(li);
      }
      sec.appendChild(line);
      return sec;
    },

    /**
     * 婚礼流程表：几点做什么、在哪。
     *
     * items: [{time:'17:30', title:'签到入场', place:'酒店大堂'}]
     */
    schedule: function (o) {
      var items = o.items || [];
      if (!items.length) return null;
      var sec = el('section', 'tpl-sec');
      var head = secHead(o.kicker || 'SCHEDULE', o.title || '婚礼流程');
      if (head) sec.appendChild(head);
      var list = el('ul', 'tpl-sched');
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var li = el('li', 'tpl-sched-row');
        var t = el('b', 'tpl-sched-time');
        t.textContent = it.time || '';
        var name = el('span', 'tpl-sched-name');
        name.textContent = it.title || '';
        li.appendChild(t);
        li.appendChild(name);
        if (it.place) {
          var pl = el('span', 'tpl-sched-place');
          pl.textContent = it.place;
          li.appendChild(pl);
        }
        list.appendChild(li);
      }
      sec.appendChild(list);
      return sec;
    },

    /**
     * 人物介绍：伴郎伴娘 / 双方父母 / 新人各自的一段话。
     *
     * items: [{slot:6, name:'小满', role:'伴娘', desc:'…'}]，slot 给头像照片。
     */
    people: function (o) {
      var items = o.items || [];
      if (!items.length) return null;
      var sec = el('section', 'tpl-sec');
      var head = secHead(o.kicker || 'OUR PEOPLE', o.title || '重要的人');
      if (head) sec.appendChild(head);
      var grid = el('div', 'tpl-people');
      grid.setAttribute('data-cols', String(o.cols || Math.min(items.length, 2)));
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var card = el('div', 'tpl-person');
        if (it.slot) card.appendChild(buildFrame(it.slot, it.ratio || '1:1', 'tpl-person-face'));
        var nm = el('h3', 'tpl-person-name');
        nm.textContent = it.name || '';
        /*
          `copy` 给这段名字挂上 data-copy：变量表里没有「伴娘姓名」这种字段，
          硬造一个 {{bridesmaid}} 只会原样显示出来。走 copy 表则是默认文案 + 后台可改。
        */
        if (it.copy) nm.setAttribute('data-copy', it.copy);
        var ro = el('span', 'tpl-person-role');
        ro.textContent = it.role || '';
        card.appendChild(nm);
        card.appendChild(ro);
        if (it.desc) {
          var ds = el('p', 'tpl-person-desc');
          ds.textContent = it.desc;
          card.appendChild(ds);
        }
        grid.appendChild(card);
      }
      sec.appendChild(grid);
      return sec;
    },

    /** 金句引言：一句话撑满一屏，前后板块靠它换气 */
    quote: function (o) {
      var sec = el('section', 'tpl-sec tpl-quote');
      var mark = el('span', 'tpl-quote-mark', '\u201c');
      sec.appendChild(mark);
      var q = el('p', 'tpl-quote-text');
      q.textContent = o.text || '';
      sec.appendChild(q);
      if (o.by) {
        var by = el('p', 'tpl-quote-by');
        by.textContent = o.by;
        sec.appendChild(by);
      }
      return sec;
    },

    /**
     * 多图拼贴：一整块里大小错落，比整齐网格更有相册味。
     *
     * items: [{slot:7, span:'wide'|'tall'|'big'|'']}
     */
    collage: function (o) {
      var items = (o.items || []).filter(function (it) { return it && it.slot > 0; });
      if (!items.length) return null;
      var sec = el('section', 'tpl-sec');
      var head = secHead(o.kicker, o.title);
      if (head) sec.appendChild(head);
      /*
        layout 决定版式，两种：
          · `lead`（默认）：首图**横跨两列**（16:9 横幅）当主图，其余 4:5 两两成行 ——
            有主次、有呼吸，但每行内比例统一，不会像早先的 big/tall 那样「一大一小失控」；
          · `even`：全部 4:5 等分，规整网格。
        ★ 比例**必须**由 buildFrame 的 ratio 传（会写成 data-ratio），因为
          `.ip-frame[data-ratio]` 的特异性高于 `.tpl-collage-frame` ——
          CSS 里的 aspect-ratio 只是兜底，改 CSS 改不动真实比例（踩过一次）。
      */
      var layout = o.layout === 'even' ? 'even' : 'lead';
      var grid = el('div', 'tpl-collage');
      grid.setAttribute('data-layout', layout);
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var lead = layout === 'lead' && i === 0;
        var f = buildFrame(it.slot, it.ratio || (lead ? '16:9' : '4:5'), 'tpl-collage-frame');
        if (lead) f.setAttribute('data-lead', '1');
        grid.appendChild(f);
      }
      sec.appendChild(grid);
      return sec;
    },

    /**
     * 轮播相册：横向一屏一张，手指滑（scroll-snap），可选自动播放。
     *
     * ⚠️ 不用 setInterval 改 scrollLeft 之类抢滚动的做法，只做「自动翻页」时
     * 用 scrollTo({behavior:'smooth'}) —— 用户一碰就停（见 installAuto）。
     */
    slides: function (o) {
      var slots = (o.slots || []).filter(function (n) { return n > 0; });
      if (!slots.length) return null;
      var sec = el('section', 'tpl-sec tpl-sec-slides');
      var head = secHead(o.kicker || 'MOMENTS', o.title || '幸福瞬间');
      if (head) sec.appendChild(head);
      var track = el('div', 'tpl-slides');
      track.setAttribute('data-ratio', o.ratio || '4:5');
      for (var i = 0; i < slots.length; i++) {
        track.appendChild(buildFrame(slots[i], o.ratio || '4:5', 'tpl-slide'));
      }
      sec.appendChild(track);
      if (o.auto) installAuto(track, Number(o.interval) || 4000);
      return sec;
    }
  };

  /**
   * 轮播自动翻页：用户一碰就永久停掉。
   *
   * 「碰过之后还在自动翻」是很招人烦的那种自作聪明 —— 手指正拨着它自己跳下一张，
   * 于是这里一旦监听到 pointerdown / touchstart / wheel 就 clearInterval 并解绑。
   */
  function installAuto(track, intervalMs) {
    var timer = setInterval(function () {
      var w = track.clientWidth;
      if (!w) return;
      var next = track.scrollLeft + w;
      // 到尾回到头：靠取模判断，别用 scrollWidth - clientWidth（含 snap 会差几个像素）
      if (next >= track.scrollWidth - 2) next = 0;
      try { track.scrollTo({ left: next, behavior: 'smooth' }); } catch (e) { track.scrollLeft = next; }
    }, intervalMs);
    var stop = function () {
      clearInterval(timer);
      ['pointerdown', 'touchstart', 'wheel'].forEach(function (t) {
        track.removeEventListener(t, stop);
      });
    };
    ['pointerdown', 'touchstart', 'wheel'].forEach(function (t) {
      track.addEventListener(t, stop, { passive: true });
    });
  }

  // ---------------------------------------------------------------- 渲染

  /** 主题变量写到 :root，模板 CSS 只用 var(--tpl-*) 取值 */
  function applyTheme(theme) {
    if (!theme) return;
    var rootStyle = global.document.documentElement.style;
    for (var k in theme) {
      if (Object.prototype.hasOwnProperty.call(theme, k)) rootStyle.setProperty(k, theme[k]);
    }
  }

  /**
   * 动画 / 特效声明落到根元素上，CSS 按属性选择器取用。
   *
   * <p>为什么不直接给每个板块挂类：**一套模板一种气质**，入场方式、封面节奏、
   * 文字浮现应该是整页统一的事，写 10 遍 `enter:'up'` 只会让声明变成噪音。
   * 单个板块要个性时，在 section 上写 `enter:'zoom'` 覆盖（类选择器优先级高于属性选择器）。
   *
   * <p>刻意**没有提供 blur 入场**：`filter: blur` 会让浏览器每帧重算整棵树的光栅，
   * 在手机上与滚动 / 粒子同时跑就是掉帧的元凶（大屏端已经踩过一次）。
   * 想「柔和浮现」用 zoom / up 就够。
   */
  function applyMotion(spec) {
    var m = spec.motion || {};
    var root = global.document.documentElement;
    if (m.enter) root.setAttribute('data-enter', m.enter);
    if (m.cover) root.setAttribute('data-cover', m.cover);
    if (m.text) root.setAttribute('data-text', m.text);
    if (m.photo) root.setAttribute('data-photo', m.photo);
  }

  /** 渲染完成后的统一增强：变量填充、照片裁剪、入场 / 灯箱 / 地图 / 氛围特效 */
  function enhance(spec) {
    if (global.InviteVars) { try { global.InviteVars.apply(global.document); } catch (e) { /* 不阻塞 */ } }
    if (global.InvitePhoto) { try { global.InvitePhoto.mountAll(global.document); } catch (e) { /* 不阻塞 */ } }
    var C = global.InviteCommon;
    if (C) {
      try { C.mountReveal && C.mountReveal(); } catch (e) { /* 不阻塞 */ }
      try { C.mountLightbox && C.mountLightbox('gallery'); } catch (e) { /* 不阻塞 */ }
      try { C.mountMap && C.mountMap(); } catch (e) { /* 不阻塞 */ }
    }
    // 氛围粒子层：独立脚本，没引就不挂（老模板不受影响）
    if (spec && spec.ambient && global.InviteFx) {
      // 记一份：管理台切「排版模式」会停掉粒子，切回来要按这份重新铺
      global.__WED_FX__ = spec.ambient;
      try { global.InviteFx.apply(spec.ambient); } catch (e) { /* 不阻塞 */ }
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
    applyMotion(spec);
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
        // 封面与结尾各自有专门的入场（封面缩放、结尾居中），不套通用 reveal
        if (s.type !== 'cover' && s.type !== 'closing') {
          node.classList.add('reveal');
          // 板块级 override：类选择器优先级高于根元素上的属性选择器
          if (s.enter) node.classList.add('reveal--' + s.enter);
        }
        host.appendChild(node);
        count++;
      }
    }
    // 浮层入口（底部动作栏）挂在 body 上，不随板块滚动
    if (floating.length && global.InviteForms) {
      try { global.InviteForms.mountActions(global.document.body, floating); } catch (e) { /* 不阻塞 */ }
    }
    enhance(spec);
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
