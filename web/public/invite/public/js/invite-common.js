/**
 * 滚动版布局（modern / chinese / ins）的公共引导脚本。
 *
 * 这三个布局页的「骨架」不同（封面、板块顺序、配色），但**行为完全一致**：
 *   1. 解析阶段同步注入 /config/public.js（百度地图与布局路由都依赖它）
 *   2. 拦掉百度地图 AK 被禁时的 alert（否则弹窗卡死页面）
 *   3. 按配置写入百度地图脚本（必须在解析阶段，document.write 的限制）
 *   4. 配置就绪后做布局路由：后台选的不是本页就 replace 过去（查询串透传）
 *   5. 建地图（纯查看模式）+ 滚动入场动画 + 相册灯箱 + 背景音乐
 *   6. 一客一链接：URL 带 ?to=称呼 时在封面插「谨呈」（8 套静态模板通用）
 *   7. 私密锁：配了访问口令时盖一张全屏口令屏（校验走服务端 /invite/unlock）
 *
 * 这段逻辑原先在三个页面里各抄了一份（约 120 行 × 3），改一处要改三遍，
 * 地图的一个 bug 要修四次。现在统一收在这里，页面里只剩骨架与差异化样式。
 *
 * 用法（页面底部，顺序不能变）：
 *   <script src="/invite/public/js/invite-common.js"></script>
 *   <script>InviteCommon.boot('modern')</script>
 *
 * @param {string} layout 本页对应的布局 id（modern / chinese / ins）
 */
(function (global) {
  'use strict';

  var PAGE = {
    layout: 'modern',
    zoom: 15,
    mapLabel: { padding: '4px 10px', fontSize: '12px', borderColor: '#b08d4f', color: '#2c2a26' }
  };

  /** 站内相对地址补上后端域名（前后端分域部署时才需要） */
  function abs(url) {
    if (!url) return url;
    if (/^(https?:)?\/\//i.test(url) || url.indexOf('data:') === 0) return url;
    return (global.__SITE_API_BASE__ || '') + url;
  }

  function qs(name) {
    try { return new URLSearchParams(location.search).get(name); } catch (e) { return null; }
  }

  /**
   * 建元素的小助手（invite-forms.js / invite-tpl.js 各有一份同名的，
   * 但那些不在本文件的加载清单里 —— 本文件自给自足，不跨文件借）。
   * html 参数只允许装内部常量文案，任何用户输入一律走 textContent。
   */
  function el(tag, cls, html) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html !== undefined) n.innerHTML = html;
    return n;
  }

  // ------------------------------------------------------------------ 一客一链接（?to=）
  /**
   * 「送呈专属姓名」：URL 带 ?to=张三 时封面显示「谨呈 张三」，
   * 回执表单的「称呼」也预填它（宾客自己填过的以宾客为准）。
   *
   * 清洗规则（管理台链接生成器与验收脚本三方一致，改限长要同步）：
   *   · 去控制字符（含换行 —— 防一行姓名把封面撑爆）
   *   · 连续空白压成一个空格
   *   · 限长 20 字（超长截断，不是拒绝 —— 发链接时名字打错一个字也该显示）
   *   · 空串返回 null，调用方按「没有称呼」处理
   */
  var GUEST_NAME_MAX = 20;
  function guestName() {
    var raw = qs('to');
    if (!raw) return null;
    var name = String(raw)
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!name) return null;
    return name.slice(0, GUEST_NAME_MAX);
  }

  /**
   * 封面「谨呈」行：在姓名标题前插一行小字。
   * 锚点按布局类型找（引擎页 / 中式手写页 / ins / modern 各不相同）；
   * 引擎页的封面是配置就绪后才渲染的，所以要轮询等它出现。
   * 找不到锚点就静默放弃 —— 称呼是装饰，永远不能把页面搞坏。
   */
  var SALUTE_STYLE_ID = 'inv-guest-salute-style';
  function ensureSaluteStyle() {
    if (document.getElementById(SALUTE_STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = SALUTE_STYLE_ID;
    // 只定尺寸与间距，颜色/字体继承各页自己的（8 套模板审美各不相同）
    st.textContent = '.inv-guest-salute{margin:0 0 .9em;font-size:15px;font-weight:400;'
      + 'letter-spacing:.35em;text-indent:.35em;opacity:.82;}'
      + '@keyframes inv-salute-in{from{opacity:0;transform:translateY(6px);}to{opacity:.82;transform:none;}}'
      + '@media (prefers-reduced-motion:no-preference){.inv-guest-salute{animation:inv-salute-in .8s ease both;}}';
    document.head.appendChild(st);
  }
  function saluteAnchor() {
    // 引擎页（cream/film/forest/garden/night）：封面内层，插在 kicker 与 names 之间
    var inner = document.querySelector('.tpl-cover-inner');
    if (inner) return { host: inner, before: inner.querySelector('.tpl-cover-names') };
    // 手写页：chinese(.cover .names) / ins(.names) / modern(.hero-names) —— 姓名标题前
    var names = document.querySelector('.cover .names, .names, .hero-names');
    if (names && names.parentNode) return { host: names.parentNode, before: names };
    return null;
  }
  function installGuestSalute() {
    var name = guestName();
    if (!name) return;
    var tries = 0;
    var timer = global.setInterval(function () {
      var a = saluteAnchor();
      if (a && a.before) {
        global.clearInterval(timer);
        ensureSaluteStyle();
        var p = document.createElement('p');
        p.className = 'inv-guest-salute';
        p.textContent = '谨呈 ' + name;   // textContent：URL 里的标签永远不会被执行
        a.host.insertBefore(p, a.before);
        return;
      }
      if (++tries > 80) global.clearInterval(timer);   // 8s 等不到就放弃（配置慢/布局无封面）
    }, 100);
  }

  // ------------------------------------------------------------------ 私密锁（访问口令）
  /**
   * 邀请函访问口令门（P0-3 之后新增）：管理台配了口令时，没解锁的访客看到的是
   * 一张全屏口令屏，而不是请柬内容。
   *
   * <p><b>校验在服务端</b>：口令的管理台侧存的是哈希（明文从不落库），
   * 「输入的对不对」由 {@code POST /invite/unlock} 比较 —— 页面只负责
   * 收集输入与展示状态，不自己判（前端自己判等于没判）。
   *
   * <p><b>解锁记忆按哈希做 key</b>：{@code wedding:invite-unlock:<hash>}。
   * 口令一换哈希就变，旧解锁记录自动失效 —— 不用记「哪个站点哪条口令」。
   *
   * <p><b>诚实边界</b>：请柬内容（照片/文案）本来就在公开配置里，这个门防的是
   * 「顺手转发」；拿着 devtools 的人总能拿到内容。产品语义按这个写，不夸大。
   *
   * <p>编辑预览（{@code ?__edit=1}）不锁 —— 新人自己看页面不该被口令挡住。
   */
  var GATE_STYLE_ID = 'inv-access-gate-style';
  function ensureGateStyle() {
    if (document.getElementById(GATE_STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = GATE_STYLE_ID;
    st.textContent =
      '.inv-gate{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;'
      + 'background:#faf7f2;font-family:inherit;}'
      + '.inv-gate__card{width:min(86vw,22rem);padding:2.2rem 1.6rem;text-align:center;'
      + 'background:#fff;border:1px solid #e8dfd2;border-radius:1rem;box-shadow:0 12px 40px rgba(90,70,40,.10);}'
      + '.inv-gate__title{margin:0 0 .3rem;font-size:1.05rem;letter-spacing:.28em;text-indent:.28em;color:#5b4a36;}'
      + '.inv-gate__sub{margin:0 0 1.4rem;font-size:.72rem;letter-spacing:.08em;color:#a89880;}'
      + '.inv-gate__input{width:100%;box-sizing:border-box;padding:.6rem .8rem;font-size:1rem;text-align:center;'
      + 'letter-spacing:.18em;color:#5b4a36;background:#faf7f2;border:1px solid #e0d5c2;border-radius:.5rem;outline:none;}'
      + '.inv-gate__input:focus{border-color:#c9b48c;}'
      + '.inv-gate__btn{margin-top:1.1rem;width:100%;padding:.6rem 0;font-size:.92rem;letter-spacing:.3em;'
      + 'text-indent:.3em;color:#fff;background:#b3895e;border:0;border-radius:.5rem;cursor:pointer;}'
      + '.inv-gate__btn:disabled{opacity:.55;cursor:default;}'
      + '.inv-gate__err{min-height:1.1rem;margin-top:.7rem;font-size:.74rem;color:#c0503c;}'
      + '@keyframes inv-gate-shake{0%,100%{transform:translateX(0)}20%,60%{transform:translateX(-7px)}40%,80%{transform:translateX(7px)}}'
      + '.inv-gate__card.shake{animation:inv-gate-shake .38s ease;}';
    document.head.appendChild(st);
  }

  function installAccessGate() {
    if (qs('__edit') === '1') return;   // 管理台预览：不锁
    var site = global.__SITE__ || {};
    var hash = (site.invite && site.invite.accessCodeHash) || '';
    if (!hash) return;                  // 没配口令：零行为变化
    var KEY = 'wedding:invite-unlock:' + hash;
    try { if (global.localStorage.getItem(KEY)) return; } catch (e) { /* 隐私模式：每次都问 */ }

    ensureGateStyle();
    var root = el('div', 'inv-gate');
    root.setAttribute('data-testid', 'invite-access-gate');
    var card = el('div', 'inv-gate__card');
    var title = el('p', 'inv-gate__title', '私密邀请');
    var sub = el('p', 'inv-gate__sub', '这场婚礼只邀请重要的你 · 请输入口令进入');
    var input = document.createElement('input');
    input.className = 'inv-gate__input';
    input.type = 'password';
    input.placeholder = '访问口令';
    input.maxLength = 64;
    input.setAttribute('data-testid', 'invite-gate-input');
    var err = el('p', 'inv-gate__err');
    err.setAttribute('data-testid', 'invite-gate-err');
    var btn = el('button', 'inv-gate__btn', '进 入');
    btn.type = 'button';
    btn.setAttribute('data-testid', 'invite-gate-submit');

    function shake() {
      card.classList.remove('shake');
      void card.offsetWidth;   // 强制重排，让动画能连放
      card.classList.add('shake');
    }
    function submit() {
      var code = input.value.trim();
      if (!code) { err.textContent = '请输入访问口令'; shake(); return; }
      btn.disabled = true;
      err.textContent = '';
      fetch((global.__SITE_API_BASE__ || '') + '/invite/unlock', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code })
      }).then(function (r) { return r.json(); }).then(function (body) {
        if (body && body.code === 200) {
          try { global.localStorage.setItem(KEY, '1'); } catch (e) { /* 隐私模式：本次会话有效 */ }
          root.remove();
          return;
        }
        btn.disabled = false;
        err.textContent = (body && body.msg) || '口令不正确，请重试';
        shake();
      }).catch(function () {
        btn.disabled = false;
        err.textContent = '网络不太好，请稍后再试';
        shake();
      });
    }
    btn.addEventListener('click', submit);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
    });
    card.appendChild(title); card.appendChild(sub); card.appendChild(input);
    card.appendChild(err); card.appendChild(btn);
    root.appendChild(card);
    document.body.appendChild(root);
    input.focus();
  }

  // ------------------------------------------------------------------ 解析阶段注入
  /**
   * 解析阶段注入配置与地图。必须在 document.write 可用的时刻调用，
   * 也就是页面还在被解析的时候（见各布局页底部的位置）。
   */
  function injectHead() {
    // 百度地图在 AK 被禁/未授权时会直接 alert 并中断，页面就卡住了。
    // 转成页面内提示（地图区域自己会显示原因）。
    var nativeAlert = global.alert;
    global.__mapRefusedReason = '';
    global.alert = function (msg) {
      if (/禁用|未授权|白名单|referer|ak/i.test(String(msg || ''))) return;
      return nativeAlert.apply(global, arguments);
    };

    var base = typeof global.__WEDDING_API_BASE__ === 'string' ? global.__WEDDING_API_BASE__ : '';
    base = base.replace(/\/+$/, '');
    document.write('<script src="' + base + '/config/public.js"><\/script>');

    // 地图脚本：AK 在刚注入的配置里（此时已同步就绪）。
    // 注意这里是 /public/js 绝对路径 —— 布局页在子目录（/modern/）下。
    document.write('<script src="'
      + (base || '') + '/invite/public/js/lunar.js"><\/script>');
    document.write('<script src="'
      + (base || '') + '/invite/public/js/site-config.js"><\/script>');

    var ak = (global.__SITE__ && global.__SITE__.map && global.__SITE__.map.ak) || '';
    if (ak) {
      document.write('<script src="https://api.map.baidu.com/api?v=2.0&ak='
        + encodeURIComponent(ak) + '"><\/script>');
    }

    // 运行时必须在配置之后加载（它要接管 onConfigReady 回调）
    document.write('<script src="'
      + (base || '') + '/invite/public/js/invite-runtime.js"><\/script>');
  }

  // ------------------------------------------------------------------ 布局路由
  /**
   * 后台「邀请函布局」选了别的整页设计时，在配置就绪后跳过去。
   * 必须在 onConfigReady 里做（解析期头部读不到配置），配置拿不到回落 classic 防死循环。
   */
  function installRoute(layout) {
    var route = function (config) {
      if (qs('__edit') === '1') return;   // 管理台预览指定了布局页，不抢跳
    var want = (config.invite && config.invite.layout) || 'classic';
    if (want === layout) return;
    // worktree 落点：classic 由 Next 承接在 /invitation；其余静态模板在 /invite/<layout>/
    // 查询串必须原样透传（?to= 一客一链接的称呼就在里面，丢了姓名就没了）
    location.replace((want === 'classic' ? '/invitation' : '/invite/' + want + '/') + location.search);
    };
    if (global.__INVITE_RUNTIME__) global.__INVITE_RUNTIME__.onConfigReady(route);
  }

  // ------------------------------------------------------------------ 地图
  function installMap(labelStyle) {
    function showMapNotice(text) {
      var host = document.getElementById('map');
      if (!host) return;
      host.innerHTML = '<p class="map-failed">地图位置还没设置<br><span>' + text + '</span></p>';
    }

    /**
     * 坐标系（BD-09 / GCJ-02）由管理台按服务商存好，宾客端**不做换算** ——
     * 导航链接走哪家就用哪家的坐标系，原样拼进 URL 即可。
     * 需要换算的只有小程序（wx.openLocation 只认 GCJ-02），见 miniprogram/utils/geo.ts。
     */
    function mapProviderOf(cfg) {
      return String((cfg && cfg.provider) || '').toLowerCase() === 'amap' ? 'amap' : 'baidu';
    }

    /** 一键导航：官方 URI 在没装 App 时会自动降级到网页版，自拼 scheme 会直接失败 */
    function buildNavUrl(provider, lng, lat, name, address) {
      var label = encodeURIComponent(name || '婚礼地点');
      var detail = encodeURIComponent(address || name || '婚礼地点');
      if (provider === 'amap') {
        return 'https://uri.amap.com/marker?position=' + lng + ',' + lat
          + '&name=' + label + '&src=weddinginvite&coordinate=gaode&callnative=1';
      }
      // 百度 marker 的 location 是「纬度,经度」（顺序反着来，写错会导到别的省）
      return 'https://api.map.baidu.com/marker?location=' + lat + ',' + lng
        + '&title=' + label + '&content=' + detail
        + '&output=html&coord_type=bd09ll&src=weddinginvite';
    }

    /**
     * 高德走静态图：宾客端地图本来就禁掉了拖拽缩放（纯查看），静态图正好；
     * 还省掉高德 JS SDK 与「安全密钥」—— v2 的部分服务要额外配 securityJsCode，
     * 多一个配错就白屏的地方。
     */
    function renderAmap(host, cfg, lng, lat, zoom) {
      var key = cfg.amapKey || '';
      if (!key) { showMapNotice('高德 Key 还没填（管理台「邀请函 → 地图」）'); return; }
      var z = Math.min(19, Math.max(3, Math.round(zoom) || 15));
      var src = 'https://restapi.amap.com/v3/staticmap?location=' + lng + ',' + lat
        + '&zoom=' + z + '&size=600*360&scale=2'
        + '&markers=mid,0xC9A063,:' + lng + ',' + lat
        + '&key=' + encodeURIComponent(key);
      var img = document.createElement('img');
      img.alt = cfg.placeName || '婚礼地点';
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block';
      img.onerror = function () { showMapNotice('高德地图没能加载（检查 Key 与服务类型）'); };
      img.src = src;
      host.innerHTML = '';
      host.appendChild(img);
    }

    function initMap() {
      var cfg = (global.__SITE__ && global.__SITE__.map) || {};
      var lng = Number(cfg.longitude) || 0;
      var lat = Number(cfg.latitude) || 0;
      var zoom = Number(cfg.zoom) || PAGE.zoom;
      var provider = mapProviderOf(cfg);
      var host = document.getElementById('map');
      if (!host) return;

      /*
        「一键导航」：交给 InviteNav 按平台拉起地图 App（scheme），
        而不是给一个 https 标点链接让人进网页版 —— 详见 invite-nav.js 的头注释。
        buildNavUrl 仍保留作兜底：invite-nav.js 没加载（老缓存 / 极端情况）时，
        至少还能打开官方网页版。
      */
      var link = document.getElementById('navLink');
      if (link && lng && lat) {
        var addr = (global.__SITE__ && global.__SITE__.brand && global.__SITE__.brand.address) || '';
        if (global.InviteNav) {
          global.InviteNav.attach(link, {
            lng: lng,
            lat: lat,
            name: cfg.placeName || '婚礼地点',
            address: addr,
            provider: provider
          });
        } else {
          link.href = buildNavUrl(provider, lng, lat, cfg.placeName, addr);
        }
      } else if (link) {
        link.style.display = 'none';
      }

      if (provider === 'amap') {
        if (!lng || !lat) { showMapNotice('在管理台「邀请函 → 地图」里点一下地图即可'); return; }
        renderAmap(host, cfg, lng, lat, zoom);
        return;
      }

      if (!global.BMap) { showMapNotice('地图脚本没加载出来（检查百度 AK 配置）'); return; }
      if (!lng || !lat) { showMapNotice('在管理台「邀请函 → 婚礼地点」里点一下地图即可'); return; }

      host.innerHTML = '';
      // 纯查看模式：关闭拖拽 / 双击缩放 / 滚轮缩放 —— 宾客只需要看，
      // 交互式地图会跟页面滚动抢手势。导航走下方按钮。
      var map = new BMap.Map('map');
      var point = new BMap.Point(lng, lat);
      map.centerAndZoom(point, zoom);
      map.disableDragging();
      map.disableDoubleClickZoom();
      var marker = new BMap.Marker(point);
      map.addOverlay(marker);
      var label = new BMap.Label(cfg.placeName || '', { offset: new BMap.Size(12, -14) });
      label.setStyle(labelStyle || PAGE.mapLabel);
      marker.setLabel(label);
    }

    // 首次进入视口时初始化；并加一个超时兜底 —— 某些环境（无头浏览器、
    // 嵌入式 WebView）里 IntersectionObserver 不触发，不能让地图永远空着
    var mapBuilt = false;
    function buildMapOnce() {
      if (mapBuilt) return;
      mapBuilt = true;
      initMap();
    }
    var host = document.getElementById('map');
    if (!host) return;
    if (global.IntersectionObserver) {
      var mapIO = new IntersectionObserver(function (entries) {
        if (!entries[0].isIntersecting || mapBuilt) return;
        mapIO.disconnect();
        buildMapOnce();
      }, { threshold: 0.2 });
      mapIO.observe(host);
    }
    setTimeout(buildMapOnce, 3500);
  }

  // ------------------------------------------------------------------ 滚动入场
  function installReveal() {
    var nodes = document.querySelectorAll('.reveal');
    if (!global.IntersectionObserver) {
      for (var i = 0; i < nodes.length; i++) nodes[i].classList.add('in');
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.18 });
    for (var j = 0; j < nodes.length; j++) io.observe(nodes[j]);
  }

  // ------------------------------------------------------------------ 相册灯箱
  function installLightbox(hostId) {
    var lightbox = document.getElementById('lightbox');
    var host = document.getElementById(hostId || 'gallery');
    if (!lightbox || !host) return;
    var lightImg = lightbox.querySelector('img');
    host.addEventListener('click', function (e) {
      var img = e.target.closest ? e.target.closest('img') : null;
      if (!img) return;
      if (lightImg) lightImg.src = img.src;
      lightbox.classList.add('show');
    });
    lightbox.addEventListener('click', function () { lightbox.classList.remove('show'); });
  }

  // ------------------------------------------------------------------ 背景音乐
  function installMusic() {
    var audio = document.getElementById('bgm');
    var btn = document.getElementById('play-btn');
    if (!audio || !btn) return;

    function refreshBtn() { btn.classList.toggle('muted', audio.paused); }
    btn.addEventListener('click', function () {
      if (audio.paused) { var p = audio.play(); if (p && p.catch) p.catch(function () {}); }
      else audio.pause();
    });
    audio.addEventListener('play', refreshBtn);
    audio.addEventListener('pause', refreshBtn);

    if (global.__INVITE_RUNTIME__) {
      global.__INVITE_RUNTIME__.onConfigReady(function (config) {
        var invite = config.invite || {};
        if (invite.musicUrl) audio.src = abs(invite.musicUrl);
        if (invite.musicEnabled === false) {
          btn.style.display = 'none';
          audio.pause();
          return;
        }
        // 先试着自动播；被浏览器拦下就保持按钮可点（宾客点一下即出声）
        var p = audio.play();
        if (p && p.catch) p.catch(function () {});
      });
    }
    refreshBtn();
  }

  global.InviteCommon = {
    /** 解析阶段：注入配置与地图脚本（必须在页面底部、document.write 可用时调用） */
    inject: injectHead,

    /**
     * 引导一个滚动版布局页。应在 inject() 之后调用，例如：
     *   InviteCommon.inject(); InviteCommon.boot('modern');
     * @param {string} layout 布局 id
     * @param {object} [opts] { galleryId, mapLabel }
     */
    boot: function (layout, opts) {
      opts = opts || {};
      PAGE.layout = layout;
      installRoute(layout);
      installReveal();
      installLightbox(opts.galleryId);
      installMap(opts.mapLabel);
      installMusic();
      installGuestSalute();   // 一客一链接：有 ?to= 就在封面插「谨呈」
      // 私密锁：配置就绪后才判断有没有口令（hash 在 __SITE__ 里）
      if (global.__INVITE_RUNTIME__) global.__INVITE_RUNTIME__.onConfigReady(installAccessGate);
    },

    /** 同一份配置里的照片地址（供布局页自定义逻辑复用） */
    abs: abs,

    /** 一客一链接：?to= 清洗后的称呼（无则 null；回执表单预填也走这里） */
    guestName: guestName,

    /**
     * 事后挂载件：给「配置就绪后才渲染内容」的页面（模板引擎）复用。
     * boot() 在解析期跑过一轮，那时动态板块还不存在，所以渲染器完成后
     * 要再调一次对应挂载；找不到宿主就空转，重复调用无害。
     */
    mountReveal: installReveal,
    mountLightbox: installLightbox,
    mountMap: function () { installMap(PAGE.mapLabel); }
  };
})(window);
