/**
 * 邀请函运行时：把后端下发的「照片 / 音乐 / 模板」落到页面上。
 *
 * 为什么用「运行时替换」而不是直接改 HTML：
 * 这份邀请函的排版是手写死的（每个板块哪张图、什么动画、停在几点几秒都是精心调过的），
 * 把 18 个图片位置改成模板变量等于重写整页，风险极高。而页面里每张图都写着
 * `./public/photo/3.jpg` 这样的固定路径 —— 于是约定：
 *
 *     第 N 个槽位（photo/N.jpg）使用后台配置里的第 N 张照片，超出就循环。
 *
 * 这样「哪一张图出现在哪里」的排版完全不变，换的只是图片本身；
 * 后台传 3 张就三张轮着用，传 18 张就是一图一位。音乐同理，只是没有槽位概念。
 *
 * 模板（配色主题）走 body[data-template]，具体样式见 public/css/templates.css。
 *
 * 编辑模式（管理台实时预览）的逻辑已拆到 invite-edit.js —— 那部分宾客页一行都用不到，
 * 只在 URL 带 `?__edit=1` 时才按需注入（见本文件中部），宾客首屏少解析约 350 行。
 *
 * 依赖：window.__SITE__（由 site-config.js 写入）、window.__SITE_API_BASE__（同源时为空）。
 */
(function () {
  'use strict';

  var DEFAULT_MUSIC = '/invite/public/music/music.mp3';
  // ../ 前缀给布局模板子目录（modern/、chinese/）用：它们相对自己的目录引用公共资源
  var PHOTO_PATH_RE = /(?:\.\/|\.\.\/)?public\/photo\/(\d+)\.(?:jpe?g|png|webp)/i;
  var PHOTO_IN_CSS_RE = /url\(\s*(['"]?)(?:\.\/|\.\.\/)?public\/photo\/(\d+)\.(?:jpe?g|png|webp)\1\s*\)/gi;

  // ---------------------------------------------------------------- 编辑模式入参
  // 管理台「管理照片」弹窗会把真实邀请页嵌进 iframe，并带上 ?__edit=1：
  //   __draft    JSON 数组 [{n:槽位号, url:照片地址}|null,...]，管理台当前的照片草稿
  //   __goto     classic：加载后翻到第几屏（编辑完某个槽位回到原来的位置）
  //   __scrollto 滚动布局：加载后滚到哪个槽位
  // 编辑模式下页面就是宾客看到的页面，只是照片槽可以点击、音乐被静音。
  var qs = null;
  try { qs = new URLSearchParams(location.search); } catch (e) { qs = null; }
  var EDIT = !!(qs && qs.get('__edit') === '1');
  /** 是否运行在 iframe 里（手机壳、管理台预览）：桌面壳里需要鼠标/键盘翻页桥 */
  var IN_FRAME = (function () {
    try { return window.self !== window.top; } catch (e) { return true; }
  })();
  var draftMap = {};   // 槽位号 -> url（管理台明确指定的照片）
  var draftList = [];  // 有照片的槽位，按槽位号排序（未指定槽位的循环兜底）
  if (EDIT && qs.get('__draft')) {
    try {
      JSON.parse(qs.get('__draft')).forEach(function (item) {
        if (item && item.n && item.url) draftMap[item.n] = item.url;
      });
      Object.keys(draftMap).map(Number).sort(function (a, b) { return a - b; })
        .forEach(function (n) { draftList.push({ n: n, url: draftMap[n] }); });
    } catch (e) { /* 草稿参数坏了就按无草稿处理 */ }
  }

  if (EDIT) {
    // 编辑模式标记：宿主页面据此跳过「等背景音乐解码完成」的加载门槛，
    // 保证照片槽立即可点（音乐失效时旧门槛会让遮罩永久挡住页面）。
    window.__INVITE_EDIT__ = true;
    // 弹窗里不该出声：把 iframe 内的音频播放整体静音（不影响宾客页）
    try {
      var origPlay = HTMLAudioElement.prototype.play;
      HTMLAudioElement.prototype.play = function () { return Promise.resolve(); };
      void origPlay;
    } catch (e) { /* 旧浏览器忽略 */ }
  }

  var applied = false;
  var readyConfig = null;
  var readyCallbacks = [];

  /** 站内相对地址补上后端域名（前后端分域部署时才需要） */
  function abs(url) {
    if (!url) return url;
    if (/^(https?:)?\/\//i.test(url) || url.indexOf('data:') === 0) return url;
    var base = window.__SITE_API_BASE__ || '';
    return base + url;
  }

  function photosOf(invite) {
    var list = (invite && invite.photos) || [];
    return list.filter(function (p) { return p && p.url; });
  }

  function urlForSlot(slot, photos) {
    // 编辑模式：管理台明确指定的照片优先，没指定的槽位用「已填槽位」循环兜底，
    // 和宾客页的循环规则一致，预览效果才与最终保存的结果对得上。
    if (EDIT) {
      if (draftMap[slot]) return draftMap[slot];
      if (draftList.length) return draftList[(slot - 1) % draftList.length].url;
      return null; // 没有任何照片：保留页面里的占位图
    }
    return photos[(slot - 1) % photos.length].url;
  }

  function slotOf(value) {
    if (!value) return 0;
    var m = String(value).match(PHOTO_PATH_RE);
    // 注意：PHOTO_PATH_RE 里只有一个捕获组（槽位号），所以取 m[1]。
    // 写成 m[2] 会拿到 undefined，parseInt 之后是 NaN，替换会静默地一张都不做。
    return m ? parseInt(m[1], 10) : 0;
  }

  /** 照片槽登记表（编辑模式用；宾客页保持空数组，零成本） */
  var slotNodes = [];

  /** 编辑模式：把照片槽登记下来（不绑定点击，命中有专门的逻辑，见 invite-edit.js） */
  function tagSlot(node, slot) {
    // 页面顶部那批 .load-img 是「预加载占位图」（visibility:hidden，只负责 loadDone 计数），
    // 它们既点不到、也不是用户眼里的照片。登记进去只会让「列表 hover → 预览高亮」
    // 高亮到一个看不见的元素上（框还会画到页面顶部去）。
    if (node.className && String(node.className).indexOf('load-img') >= 0) return;
    node.classList.add('wed-slot');
    node.setAttribute('data-slot', String(slot));
    if (slotNodes.indexOf(node) < 0) slotNodes.push(node);
  }

  /** 把 <img src="./public/photo/N.jpg"> 换成配置里的第 N 张 */
  function applyPhotoTags(photos) {
    var changed = 0;
    var imgs = document.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      // 显式 data-slot 优先（滚动布局用它标槽位），没有才回落到从 src 里解析
      var slot = parseInt(imgs[i].getAttribute('data-slot'), 10) || slotOf(imgs[i].getAttribute('src'));
      if (!slot) continue;
      var url = urlForSlot(slot, photos);
      if (url) {
        imgs[i].setAttribute('src', abs(url));
        changed++;
      }
      if (EDIT) tagSlot(imgs[i], slot);
    }
    return changed;
  }

  /** 把内联 style 里的 background-image 换成配置里的第 N 张 */
  function applyBackgrounds(photos) {
    var changed = 0;
    var nodes = document.querySelectorAll('[style]');
    for (var i = 0; i < nodes.length; i++) {
      // 显式 data-slot 优先，没有才从 style 里解析
      var declared = parseInt(nodes[i].getAttribute('data-slot'), 10) || 0;
      var style = nodes[i].getAttribute('style');
      var slot = declared;
      if (!style || (style.indexOf('public/photo/') < 0 && !declared)) continue;
      var next = style.replace(PHOTO_IN_CSS_RE, function (all, quote, n) {
        if (!slot) slot = parseInt(n, 10);
        var url = urlForSlot(slot, photos);
        return url ? 'url(' + abs(url) + ')' : all;
      });
      if (next !== style) {
        nodes[i].setAttribute('style', next);
        changed++;
      }
      if (EDIT && slot) tagSlot(nodes[i], slot);
    }
    return changed;
  }

  function applyMusic(invite) {
    var url = invite && invite.musicUrl;
    if (!url) return 0;
    var changed = 0;
    var audios = document.querySelectorAll('audio');
    for (var i = 0; i < audios.length; i++) {
      audios[i].setAttribute('src', abs(url));
      changed++;
    }
    // 后台关掉音乐时，收起播放按钮，避免点了没反应让人困惑
    var btn = document.getElementById('play-btn');
    if (btn && invite.musicEnabled === false) btn.style.display = 'none';
    return changed;
  }

  /** 「视频邀约」板块：配置了 invite.videoUrl 才显示（modern/chinese/ins 支持该板块） */
  function applyVideo(invite) {
    var section = document.getElementById('inviteVideoSection');
    if (!section) return 0;
    var url = invite && invite.videoUrl;
    if (!url) return 0;
    var video = section.querySelector('video');
    if (video) video.setAttribute('src', abs(url));
    section.hidden = false;
    return 1;
  }

  function apply(config) {
    if (!config) return;
    var invite = config.invite || {};
    var photos = photosOf(invite);

    readyConfig = config;

    function dom() {
      var n = 0;
      // 编辑模式即使一张照片都没有也要跑一遍：槽位得登记下来才能点
      if (photos.length || EDIT) n += applyPhotoTags(photos) + applyBackgrounds(photos);
      n += applyMusic(invite);
      n += applyVideo(invite);
      applied = true;
      // 模板基础设施（{{}} 变量填充 / 照片槽比例与焦点）：页面引入了对应脚本
      // 才生效 —— classic 等老布局没引入就跳过，零成本、零行为变化。
      try { if (window.InviteVars) window.InviteVars.apply(document); } catch (e) { /* 不阻塞媒体替换 */ }
      try { if (window.InvitePhoto) window.InvitePhoto.mountAll(document); } catch (e) { /* 同上 */ }
      return n;
    }

    var replaced = 0;
    if (document.readyState === 'loading') {
      // 配置比 DOM 先到：等解析完再改，否则 querySelectorAll 拿不到节点
      document.addEventListener('DOMContentLoaded', function () { replaced = dom(); }, { once: true });
    } else {
      replaced = dom();
    }

    var listeners = readyCallbacks.slice();
    readyCallbacks.length = 0;
    listeners.forEach(function (cb) {
      try { cb(config) } catch (e) { console.error('[邀请函] 配置就绪回调出错', e) }
    });

    return replaced;
  }

  window.__INVITE_RUNTIME__ = {
    /** 由 site-config.js 在拿到 /config/public 后调用 */
    apply: apply,

    /**
     * 当前应使用的音乐地址。
     * 页面里创建音频对象时配置可能还没到，先用默认值，随后由 onConfigReady 换成配置值。
     */
    musicUrl: function () {
      var invite = (readyConfig && readyConfig.invite) || null;
      return abs((invite && invite.musicUrl) || DEFAULT_MUSIC);
    },

    /**
     * 第 N 槽照片应使用的地址（模板引擎 invite-tpl.js 构建照片槽时调用）。
     * 返回 null 表示「没有照片可放」，调用方自行给占位块。
     * 编辑模式下自动返回管理台草稿指定的照片（与 applyPhotoTags 同一规则）。
     */
    photoUrl: function (slot) {
      var invite = (readyConfig && readyConfig.invite) || {};
      var photos = photosOf(invite);
      if (!photos.length) return null;
      return abs(urlForSlot(Number(slot) || 1, photos));
    },

    /** 配置就绪回调；若已经就绪则立即执行 */
    onConfigReady: function (cb) {
      if (readyConfig) { try { cb(readyConfig) } catch (e) { console.error(e) } }
      else readyCallbacks.push(cb);
    },

    /** 供自检/调试使用 */
    applied: function () { return applied; }
  };

  // 编辑模式脚本（invite-edit.js）要用的内部件：槽位登记表必须是**同一个数组引用**，
  // 所以在这里挂出去而不是复制一份。
  window.__INVITE_EDIT_API__ = {
    qs: qs,
    editMode: { draftMap: draftMap, draftList: draftList },
    slotNodes: slotNodes,
    slotOf: slotOf
  };

  if (EDIT) {
    // 按需注入编辑模式脚本。正常情况下本文件是在页面**还在解析时**同步执行的
    // （classic 是 body 里的 <script src>，滚动布局由 invite-common.js 用 document.write
    // 注入），所以这里的 document.write 安全 —— 脚本插到当前位置之后、同步执行，
    // 正好能读到上面刚挂出的 __INVITE_EDIT_API__。
    //
    // 万一将来有人把它改成 async / 动态加载（那时 DOM 已解析完），document.write 会把
    // 整个文档清空 —— 所以加一道保险：已解析完就退化成普通脚本注入（异步，但依然可用）。
    if (document.readyState === 'loading') {
      document.write('<script src="' + (window.__SITE_API_BASE__ || '')
        + '/invite/public/js/invite-edit.js"><\/script>');
    } else {
      var editScript = document.createElement('script');
      editScript.src = (window.__SITE_API_BASE__ || '') + '/invite/public/js/invite-edit.js';
      document.head.appendChild(editScript);
    }
  } else if (IN_FRAME) {
    // 手机壳里的 classic：同样需要鼠标/键盘翻页（无需编辑模式的热点与角标）
    document.addEventListener('DOMContentLoaded', function () {
      var tries = 0;
      var timer = setInterval(function () {
        tries++;
        if (!window.fullpage || typeof window.fullpage.moveTo !== 'function') {
          if (tries > 16) clearInterval(timer);
          return;
        }
        clearInterval(timer);
        var last = 0;
        function step(delta) {
          var cur = typeof window.fullpage.getCurIndex === 'function' ? window.fullpage.getCurIndex() : 0;
          window.fullpage.moveTo(cur + delta, true);
        }
        window.addEventListener('wheel', function (e) {
          var now = Date.now();
          if (now - last < 650 || Math.abs(e.deltaY) < 25) return;
          last = now;
          step(e.deltaY > 0 ? 1 : -1);
        }, { passive: true });
        window.addEventListener('keydown', function (e) {
          var delta = e.key === 'ArrowDown' || e.key === 'PageDown' ? 1
            : e.key === 'ArrowUp' || e.key === 'PageUp' ? -1 : 0;
          if (!delta) return;
          e.preventDefault();
          step(delta);
        });
      }, 300);
    });
  }
})();
