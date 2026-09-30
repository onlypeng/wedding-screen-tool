/**
 * 邀请函编辑模式（管理台「邀请函编辑器」的实时预览 iframe 专用）。
 *
 * 这整块逻辑只在 URL 带 `?__edit=1` 时才有意义 —— 宾客页一行都用不到它。
 * 原先它长在 invite-runtime.js 里，占掉那个文件近 2/3 的体积，宾客首屏也要
 * 下载并解析。现在拆出来，由 invite-runtime.js **按需注入**：
 *
 *     只有检测到 __edit=1，才会 document.write 本脚本（解析阶段，同步生效）。
 *
 * 与管理台的协议：
 *   · 入参（URL query）
 *       __edit=1        进入编辑模式
 *       __draft=JSON    [{n:槽位号, url}|null,…] 管理台当前的照片草稿
 *       __goto=N        classic：加载后翻到第 N 屏（编辑完某槽位回到原位）
 *       __scrollto=N    滚动布局：加载后滚到第 N 个槽位
 *       __reveal=1      排版模式：进场就全显（跳过入场/循环动画）
 *   · 出参（postMessage 给父窗口）
 *       {__weddingEdit:'slot', slot, page}   点了某个照片槽
 *       {__weddingFocal:{slot,x,y,s}}        槽位焦点调整结果（拖拽/滚轮，随设置保存）
 *   · 入站（父窗口 postMessage 给本页）
 *       {__wedHighlight: n}        高亮第 n 个槽（0 = 取消）
 *       {__wedHighlight:n, __wedScroll:true}  翻到该槽所在屏再高亮
 *       {__wedRevealAll: bool}     排版模式开关
 *
 * 依赖：window.__INVITE_SLOTS__（invite-runtime.js 登记的照片槽节点表）
 *       GET_ / PHOTO_PATH_RE 等由 invite-runtime.js 挂在 window 上（见其导出）
 */
(function () {
  'use strict';

  var api = window.__INVITE_EDIT_API__;
  if (!api) return;   // invite-runtime.js 没准备好（不该发生，防御性返回）

  var slotNodes = api.slotNodes;       // 已登记的照片槽节点（数组，会被本模块 push）

  var qs = api.qs;

  // ---------------------------------------------------------------- 样式与角标
  // 槽位样式 + 编辑角标 + 悬停高亮框。高亮框单独一层画在最上面：
  // 照片本身可能被遮罩盖着，直接在照片上描边是看不见的。
  function installStyleAndBadge() {
    var editStyle = document.createElement('style');
    editStyle.textContent =
      '.wed-slot{cursor:pointer!important}' +
      '#lightbox{display:none!important}' +
      '.wed-edit-badge{position:fixed;bottom:10px;left:50%;transform:translateX(-50%);z-index:2147483647;' +
      'background:rgba(0,0,0,.62);color:#fff;font-size:12px;line-height:1.5;padding:4px 12px;' +
      'border-radius:12px;pointer-events:none;white-space:nowrap;font-family:system-ui,sans-serif}' +
      '.wed-hover-box{position:fixed;z-index:2147483646;pointer-events:none;border-radius:4px;' +
      'outline:2px dashed #ff6b8f;outline-offset:-2px;box-shadow:0 0 0 9999px rgba(8,8,12,.28) inset}' +
      '.wed-hover-box.cycle{outline-style:solid;outline-color:#ffd166}';
    document.head.appendChild(editStyle);

    var badge = document.createElement('div');
    badge.className = 'wed-edit-badge';
    badge.textContent = '编辑模式 · 点击换图 / 拖拽调焦点 / 滚轮缩放（照片被盖住会自动穿透）';
    document.body.appendChild(badge);
    return badge;
  }

  /**
   * 加载遮罩在编辑模式里必须让路：它是盖满整屏的一层，只要还在，
   * 拍照槽就一律点不中。宾客端的门槛照旧（见 index.html 的 15 秒兜底）。
   */
  function dropMask() {
    var mask = document.getElementById('loading-mask');
    if (mask) mask.style.display = 'none';
  }

  /**
   * 排版模式开关（编辑器「动画预览 / 排版模式」切换）：
   *  · 开 —— 跳过入场/循环动画、隐藏元素全部显示（classic 的 .hide、
   *    滚动布局的 .reveal / composer 的 [data-reveal]），每张照片都
   *    可见可点，改照片不再「靠列表猜」；
   *  · 关 —— 与宾客端完全一致，动画照常播放。
   */
  function applyRevealAll(on) {
    window.__WED_REVEAL_ALL__ = on;
    var styleEl = document.getElementById('wedRevealStyle');
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = 'wedRevealStyle';
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = on
      ? '.hide{display:block!important}.reveal,[data-reveal]{opacity:1!important;transform:none!important}'
      : '';
    if (on) {
      // 已经处于隐藏态的元素立即放出来，不等下一次翻页
      var hidden = document.querySelectorAll('.js-animate.hide');
      for (var i = 0; i < hidden.length; i++) hidden[i].classList.remove('hide');
    }
  }

  // ---------------------------------------------------------------- 槽位命中
  /**
   * 取某个屏幕坐标下的照片槽，按「从上层到下层」返回整个栈。
   *
   * 为什么不用事件目标：邀请函的照片上常常还盖着东西 —— classic 翻页版每屏都有
   * 铺满全屏的文字框、渐变压暗层、装饰元素，modern 的相册格子还有灯箱遮罩。
   * 只认 e.target 时，点到这些遮罩就等于什么都没点到，照片根本选不上。
   * elementsFromPoint 会把这一个点上的元素从最上层到最下层全部列出来，
   * 于是「照片被盖住了」也能照样选中它本身。
   */
  function slotStackAt(x, y) {
    var stack = [];
    try {
      if (document.elementsFromPoint) {
        stack = document.elementsFromPoint(x, y) || [];
      } else if (document.elementFromPoint) {
        var one = document.elementFromPoint(x, y);
        if (one) stack = [one];
      }
    } catch (e) { stack = []; }
    var hits = [];
    for (var i = 0; i < stack.length; i++) {
      var el = stack[i];
      var holder = null;
      if (el && el.getAttribute && el.getAttribute('data-slot')) holder = el;
      else if (el && el.closest) holder = el.closest('[data-slot]');
      if (holder && hits.indexOf(holder) < 0) hits.push(holder);
    }
    return hits;
  }

  /**
   * 在点击点附近撒网采样：照片正中往往被文字框、姓名牌、装饰元素压着，
   * 但它的边缘多半露着。以点击点为中心取 9 个采样点依次试，
   * 第一个命中的采样点就当作点击点 —— 大幅提高「看得到却点不中」的命中率。
   *
   * @returns {{hits:Array, px:number, py:number}} hits 为空时 px/py 无意义
   */
  function slotNear(x, y) {
    var OFFSETS = [[0, 0], [-30, 0], [30, 0], [0, -30], [0, 30],
      [-30, -30], [30, -30], [-30, 30], [30, 30]];
    for (var i = 0; i < OFFSETS.length; i++) {
      var px = x + OFFSETS[i][0], py = y + OFFSETS[i][1];
      if (px < 0 || py < 0 || px > window.innerWidth || py > window.innerHeight) continue;
      var hits = slotStackAt(px, py);
      if (hits.length) return { hits: hits, px: px, py: py };
    }
    return { hits: [], px: x, py: y };
  }

  /** 找到某个槽位当前登记的第一个节点（同号槽位可能有多层，取最先登记的） */
  function findSlot(slot) {
    var want = String(slot);
    for (var i = 0; i < slotNodes.length; i++) {
      if (slotNodes[i].getAttribute('data-slot') === want) return slotNodes[i];
    }
    return null;
  }

  // ---------------------------------------------------------------- 翻页桥
  /**
   * 桌面翻页桥：classic 的翻页库只监听触摸事件，而桌面（手机壳 iframe、编辑预览）
   * 只有鼠标和键盘，必须补一条通路。滚动版式（modern / chinese / ins）没有
   * window.fullpage，轮询自然空转结束，无副作用。
   */
  function installWheelBridge() {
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
  }

  // ---------------------------------------------------------------- 焦点编辑
  /**
   * 给普通 <img> 槽位接上「拖拽调焦点 / 滚轮缩放」（invite-photo.js 的编辑态交互）。
   * 只处理 object-fit:cover 的图 —— 非裁剪排版里 object-position 没有视觉意义，
   * 装了也是假交互；背景图槽位（background-image）不支持焦点，跳过。
   * .ip-frame 槽位（模板引擎产出）由 InvitePhoto.mountAll 自己装，这里不重复。
   *
   * 槽位表由 invite-runtime 在配置就绪后填充，所以这里轮询等登记完成；
   * 装之前先把配置里已保存的焦点同步到 data-focal（editAdjust 从该属性起步）。
   */
  function installFocalEdit() {
    if (!window.InvitePhoto || typeof window.InvitePhoto.editAdjust !== 'function') return 0;
    var installed = 0;
    for (var i = 0; i < slotNodes.length; i++) {
      var node = slotNodes[i];
      if (node.classList.contains('ip-frame')) continue;
      if (node.getAttribute('data-focal-edit') === '1') { installed++; continue; }
      var img = node.tagName === 'IMG' ? node : (node.querySelector ? node.querySelector('img') : null);
      if (!img) continue;
      var fit = '';
      try { fit = getComputedStyle(img).objectFit; } catch (e) { fit = ''; }
      if (fit !== 'cover') continue;
      try { window.InvitePhoto.applyFocal(node, null); } catch (e) { /* 没配置焦点就用缺省 */ }
      window.InvitePhoto.editAdjust(node);
      installed++;
    }
    return installed;
  }

  // ---------------------------------------------------------------- 引导
  function boot() {
    var badge = installStyleAndBadge();

    dropMask();
    var maskTries = 0;
    var maskTimer = setInterval(function () {
      dropMask();
      if (++maskTries > 20) clearInterval(maskTimer);
    }, 400);

    // 预览地址带 __reveal=1（编辑器排版模式）：加载时就进入全显状态
    if (qs && qs.get('__reveal') === '1') applyRevealAll(true);

    var hoverBox = document.createElement('div');
    hoverBox.className = 'wed-hover-box';
    hoverBox.style.display = 'none';
    document.body.appendChild(hoverBox);

    /** 把高亮框挪到某个槽位上方；传 null 表示收起 */
    function highlight(node, cycled) {
      if (!node) { hoverBox.style.display = 'none'; return; }
      var r = node.getBoundingClientRect();
      if (!r.width || !r.height) { hoverBox.style.display = 'none'; return; }
      hoverBox.style.display = 'block';
      hoverBox.style.left = r.left + 'px';
      hoverBox.style.top = r.top + 'px';
      hoverBox.style.width = r.width + 'px';
      hoverBox.style.height = r.height + 'px';
      hoverBox.className = 'wed-hover-box' + (cycled ? ' cycle' : '');
    }

    // 悬停：只做提示，不改变点击语义。用 rAF 节流，避免 mousemove 高频重排。
    var hoverX = 0, hoverY = 0, hoverRaf = 0, hoverAt = -1;
    var lastClick = null;

    document.addEventListener('mousemove', function (e) {
      hoverX = e.clientX; hoverY = e.clientY;
      if (hoverRaf) return;
      hoverRaf = requestAnimationFrame(function () {
        hoverRaf = 0;
        var near = slotNear(hoverX, hoverY);
        var hits = near.hits;
        if (!hits.length) { highlight(null); hoverAt = -1; return; }
        // 与上一次点击同一处时，预览用户下次会选中的那一层
        var idx = 0;
        if (lastClick && Math.abs(lastClick.x - near.px) < 8 && Math.abs(lastClick.y - near.py) < 8
            && Date.now() - lastClick.ts < 4000 && hits.length > 1) {
          idx = (lastClick.index + 1) % hits.length;
        }
        if (idx !== hoverAt) hoverAt = idx;
        highlight(hits[idx], idx > 0);
      });
    }, { passive: true });

    /**
     * 同一处再点一次 = 选被压在下面的那一层。
     * 没有这个机制时，两张完全重叠的照片（classic 第二屏就是两层铺满的照片）
     * 永远只有最上面那张能被换掉。
     */
    function pickSlotAt(x, y) {
      var near = slotNear(x, y);
      var hits = near.hits;
      if (!hits.length) return { node: null, hits: hits };
      var idx = 0;
      if (lastClick && Math.abs(lastClick.x - near.px) < 8 && Math.abs(lastClick.y - near.py) < 8
          && Date.now() - lastClick.ts < 4000) {
        idx = (lastClick.index + 1) % hits.length;
      }
      // 记录的是「实际命中的采样点」：同处再点一次要和它对齐才轮换得起来
      lastClick = { x: near.px, y: near.py, index: idx, ts: Date.now() };
      return { node: hits[idx], hits: hits };
    }

    /**
     * 定位到某个槽位：classic 是逐屏翻页的，目标槽位往往在**别的屏**上
     * （那屏 `display:none`，rect 是 0×0，高亮框画不出来、也点不到）。
     * 所以先把翻页库挪到那一屏，等翻页动画落定再高亮。
     */
    function focusSlot(slot) {
      var node = findSlot(slot);
      if (!node) return;
      var page = node.closest ? node.closest('.page') : null;
      var pageIndex = -1;
      if (page) {
        var pages = document.querySelectorAll('.page');
        for (var i = 0; i < pages.length; i++) if (pages[i] === page) pageIndex = i;
      }

      /*
        翻页与高亮都要重试，两件事各自都可能「还没准备好」：
          · 预览刚打开时翻页库（window.fullpage）可能还没初始化完 —— 这时点管理台的行
            会什么反应都没有，看着像坏了；
          · 翻页是带动画的，`moveTo` 返回时目标屏往往还是 `display:none`（rect 0×0），
            这时画框只会画到 (0,0) 或干脆被丢掉。
        所以统一成「等到元素真的有尺寸再画」，最多试约 2.4 秒；不用固定延时去猜设备性能。
      */
      var tries = 0;
      (function attempt() {
        var r = node.getBoundingClientRect();
        if (r && r.width && r.height) {
          highlight(node, false);
          if (node.scrollIntoView) node.scrollIntoView({ block: 'center' });
          return;
        }
        if (pageIndex >= 0 && window.fullpage && typeof window.fullpage.moveTo === 'function'
            && typeof window.fullpage.getCurIndex === 'function'
            && window.fullpage.getCurIndex() !== pageIndex) {
          window.fullpage.moveTo(pageIndex, true);
        }
        if (++tries > 12) return;
        setTimeout(attempt, 200);
      })();
    }

    /**
     * 管理台槽位列表 ↔ 预览的双向呼应。
     *
     * 管理台把鼠标停在某一槽位那一行时发 `__wedHighlight` 过来，这里把对应的照片框
     * 高亮出来；带 `__wedScroll`（点那一行）时先翻到它所在的那一屏再高亮。
     * 只高亮「看得见的」槽位：跨屏的槽位 rect 为 0，硬画一个框只会出现在页面角落。
     * `__wedHighlight` 为 0 表示取消高亮。
     */
    window.addEventListener('message', function (e) {
      var d = e.data || {};
      // 排版模式开关（编辑器「动画预览 / 排版模式」）：独立于高亮指令
      if (d.__wedRevealAll !== undefined) {
        applyRevealAll(!!d.__wedRevealAll);
        return;
      }
      if (d.__wedHighlight === undefined) return;
      if (!d.__wedHighlight) { highlight(null); return; }
      // 编辑模式下留一小份「上次收到的指令与命中情况」：管理台的高亮没反应时，
      // 在控制台里看一眼就知道是消息没到、还是槽位在别的屏上（0×0）。只在预览里存在。
      var node0 = findSlot(d.__wedHighlight);
      var r0 = node0 ? node0.getBoundingClientRect() : null;
      window.__wedHighlightDebug = {
        requested: d.__wedHighlight, scroll: !!d.__wedScroll,
        found: !!node0, w: r0 ? Math.round(r0.width) : 0, h: r0 ? Math.round(r0.height) : 0
      };
      if (d.__wedScroll) { focusSlot(d.__wedHighlight); return; }
      var node = node0;
      var r = r0;
      highlight(node && r && r.width && r.height ? node : null, false);
    });

    // 捕获阶段拦点击：页面自己的交互（相册灯箱、锚点跳转）不该在换图时被触发
    document.addEventListener('click', function (e) {
      var picked = pickSlotAt(e.clientX, e.clientY);
      var node = picked.node;
      if (!node) return;
      e.preventDefault();
      e.stopPropagation();
      var slot = parseInt(node.getAttribute('data-slot'), 10);
      if (!slot) return;
      var page = node.closest ? node.closest('.page') : null;
      var pageIndex = -1;
      if (page) {
        var pages = document.querySelectorAll('.page');
        for (var i = 0; i < pages.length; i++) if (pages[i] === page) pageIndex = i;
      }
      badge.textContent = picked.hits.length > 1
        ? '这里有 ' + picked.hits.length + ' 张照片叠着 · 正在编辑第 ' + (lastClick.index + 1) + ' 层（同处再点一次换下一层）'
        : '编辑模式 · 点击换图 / 拖拽调焦点 / 滚轮缩放（照片被盖住会自动穿透）';
      highlight(node, picked.hits.length > 1);
      try {
        parent.postMessage({ __weddingEdit: 'slot', slot: slot, page: pageIndex }, '*');
      } catch (err) { /* 不在 iframe 里就忽略 */ }
    }, true);

    // 编辑完成后回到原位置：classic 翻屏，滚动布局滚到槽位
    var gotoPage = qs ? parseInt(qs.get('__goto'), 10) : NaN;
    var scrollToSlot = qs ? parseInt(qs.get('__scrollto'), 10) : NaN;
    if (!isNaN(gotoPage) && gotoPage >= 0) {
      var tries = 0;
      var timer = setInterval(function () {
        tries++;
        if (window.fullpage && typeof window.fullpage.moveTo === 'function') {
          clearInterval(timer);
          window.fullpage.moveTo(gotoPage, true);
        } else if (tries > 16) clearInterval(timer);
      }, 300);
    } else if (!isNaN(scrollToSlot) && scrollToSlot > 0) {
      setTimeout(function () {
        var el = document.querySelector('[data-slot="' + scrollToSlot + '"]');
        if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center' });
      }, 600);
    }

    installWheelBridge();

    // 焦点编辑：等 invite-runtime 把槽位登记完（配置就绪 + DOM 解析完成），
    // 装上「拖拽调焦点 / 滚轮缩放」。一直没槽位就 8 秒后收手（纯文字预览页）。
    var focalTries = 0;
    var focalTimer = setInterval(function () {
      var installed = 0;
      try { installed = installFocalEdit() || 0; } catch (e) { installed = 0; }
      if (installed > 0 || ++focalTries > 20) clearInterval(focalTimer);
    }, 400);
  }

  // 正常情况下本脚本是被 invite-runtime.js 在解析阶段同步注入的（那时 body 已解析完），
  // 直接初始化即可；若走的是异步注入兜底（见 invite-runtime.js），就得等 DOM 就绪。
  function start() {
    if (document.body) boot();
    else document.addEventListener('DOMContentLoaded', boot, { once: true });
  }
  start();
})();
