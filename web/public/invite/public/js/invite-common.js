/**
 * 滚动版布局（modern / chinese / ins）的公共引导脚本。
 *
 * 这三个布局页的「骨架」不同（封面、板块顺序、配色），但**行为完全一致**：
 *   1. 解析阶段同步注入 /config/public.js（百度地图与布局路由都依赖它）
 *   2. 拦掉百度地图 AK 被禁时的 alert（否则弹窗卡死页面）
 *   3. 按配置写入百度地图脚本（必须在解析阶段，document.write 的限制）
 *   4. 配置就绪后做布局路由：后台选的不是本页就 replace 过去
 *   5. 建地图（纯查看模式）+ 滚动入场动画 + 相册灯箱 + 背景音乐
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
    location.replace(want === 'classic' ? '/invitation' : '/invite/' + want + '/');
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

    function initMap() {
      var cfg = (global.__SITE__ && global.__SITE__.map) || {};
      var lng = Number(cfg.longitude) || 0;
      var lat = Number(cfg.latitude) || 0;
      var zoom = Number(cfg.zoom) || PAGE.zoom;
      var host = document.getElementById('map');
      if (!host) return;

      // 「打开导航」不管地图渲染成功与否都可以给：百度手机版 URI API
      var link = document.getElementById('navLink');
      if (link && lng && lat) {
        link.href = 'https://api.map.baidu.com/marker?location=' + lat + ',' + lng
          + '&title=' + encodeURIComponent(cfg.placeName || '婚礼地点')
          + '&content=' + encodeURIComponent(cfg.placeName || '婚礼地点')
          + '&output=html&src=weddinginvite';
      } else if (link) {
        link.style.display = 'none';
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
    },

    /** 同一份配置里的照片地址（供布局页自定义逻辑复用） */
    abs: abs,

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
