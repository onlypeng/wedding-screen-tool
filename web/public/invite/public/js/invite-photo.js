/**
 * 邀请函照片组件：自动居中裁剪 + 手动缩放拖拽。
 *
 * 两类使用者、两种交互：
 *   · 宾客 —— 照片按模板预设的比例（data-ratio）用 object-fit:cover 自动
 *     居中裁剪，绝不变形；点开灯箱后可滚轮/双指缩放、拖拽平移看细节。
 *   · 新人（编辑模式 ?__edit=1）—— 在照片槽上直接「拖拽挪焦点、滚轮缩放」，
 *     调整每个槽位显示照片的哪一部分；结果以焦点数据 {x, y, s} 通过
 *     postMessage {__weddingFocal} 发给管理台，随邀请函设置保存到
 *     invite.photoFocal，宾客端按保存值渲染。
 *
 * 页面标记（模板渲染器 / 手写布局都可以用）：
 *   <figure class="ip-frame" data-slot="2" data-ratio="3:4">
 *     <img src="...">        ← 运行时替换为配置里的第 2 张照片
 *   </figure>
 */
(function (global) {
  'use strict';

  var clamp = function (v, lo, hi) { return Math.min(hi, Math.max(lo, v)); };

  /** 默认焦点：居中、不放大 */
  function defaultFocal() { return { x: 50, y: 50, s: 1 }; }

  /** 从配置读某个槽位的焦点（invite.photoFocal） */
  function focalOf(slot) {
    var map = (global.__SITE__ && global.__SITE__.invite && global.__SITE__.invite.photoFocal) || {};
    var f = map[String(slot)];
    if (!f) return defaultFocal();
    return {
      x: clamp(Number(f.x) || 50, 0, 100),
      y: clamp(Number(f.y) || 50, 0, 100),
      s: clamp(Number(f.s) || 1, 1, 3)
    };
  }

  /** 把焦点应用到 frame 里的 img：object-position 定焦点，transform 放大 */
  function applyFocal(frame, focal) {
    // frame 既可以是 .ip-frame 容器，也可以直接是 <img>（老布局的普通照片槽）
    var img = frame && frame.tagName === 'IMG' ? frame : (frame ? frame.querySelector('img') : null);
    if (!img) return;
    var f = focal || focalOf(frame.getAttribute('data-slot'));
    img.style.objectPosition = f.x + '% ' + f.y + '%';
    if (f.s > 1) {
      // 缩放围绕焦点：origin 用百分比（x% y% 同时也是 object-position 的语义）
      img.style.transformOrigin = f.x + '% ' + f.y + '%';
      img.style.transform = 'scale(' + f.s + ')';
    } else {
      img.style.transform = '';
    }
    frame.setAttribute('data-focal', f.x + ',' + f.y + ',' + f.s);
  }

  /** 解析 "3:4" → 设置 aspect-ratio 行内样式（老浏览器没有 aspect-ratio 就退回 padding 撑高） */
  function ensureRatio(frame) {
    var ratio = frame.getAttribute('data-ratio');
    if (!ratio) return;
    var m = ratio.match(/^\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)\s*$/);
    if (!m) return;
    var w = parseFloat(m[1]), h = parseFloat(m[2]);
    if (!w || !h) return;
    if (CSS.supports && CSS.supports('aspect-ratio', '1/1')) {
      frame.style.aspectRatio = w + '/' + h;
    } else {
      // padding-top 百分比是相对宽度的，兼容旧 WebView
      frame.style.height = '0';
      frame.style.paddingTop = (h / w * 100) + '%';
      frame.classList.add('ip-frame-pad');
    }
  }

  // ---------------------------------------------------------------- 编辑态：焦点调整
  /**
   * 编辑模式下的槽位交互：拖拽 = 挪焦点，滚轮 = 缩放。
   * 调整即时生效（所见即所得），松手/停顿后把结果发给管理台保存。
   */
  function installEditorAdjust(frame) {
    if (frame.getAttribute('data-focal-edit') === '1') return;
    frame.setAttribute('data-focal-edit', '1');

    var f = (function () {
      var parts = (frame.getAttribute('data-focal') || '50,50,1').split(',');
      return { x: +parts[0] || 50, y: +parts[1] || 50, s: +parts[2] || 1 };
    })();
    var slot = frame.getAttribute('data-slot');
    var drag = null;
    var reportTimer = 0;

    function report() {
      clearTimeout(reportTimer);
      reportTimer = setTimeout(function () {
        applyFocal(frame, f);
        try {
          parent.postMessage({ __weddingFocal: { slot: Number(slot), x: f.x, y: f.y, s: f.s } }, '*');
        } catch (e) { /* 不在 iframe 里就忽略 */ }
      }, 180);
    }

    frame.addEventListener('pointerdown', function (e) {
      if (!slot) return;
      drag = { x: e.clientX, y: e.clientY, fx: f.x, fy: f.y };
      frame.setPointerCapture && frame.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    frame.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var r = frame.getBoundingClientRect();
      // 拖 1 个 frame 宽 ≈ 焦点走 100%（跟手），照片放大时走得更少（已放大不重复加速）
      f.x = clamp(drag.fx + (e.clientX - drag.x) / Math.max(r.width, 1) * 100, 0, 100);
      f.y = clamp(drag.fy + (e.clientY - drag.y) / Math.max(r.height, 1) * 100, 0, 100);
      applyFocal(frame, f);
    });
    frame.addEventListener('pointerup', function () { if (drag) { drag = null; report(); } });
    frame.addEventListener('pointercancel', function () { if (drag) { drag = null; report(); } });
    frame.addEventListener('wheel', function (e) {
      if (!slot) return;
      // 满屏封面会吃掉整页滚轮 —— 只在「已放大」或触控板捏合（ctrl+wheel）时
      // 拦下来缩放，其余放行页面滚动，别把编辑预览的滚动锁死。
      if (f.s <= 1 && !e.ctrlKey) return;
      e.preventDefault();
      f.s = clamp(f.s * (e.deltaY < 0 ? 1.08 : 0.925), 1, 3);
      applyFocal(frame, f);
      report();
    }, { passive: false });
  }

  // ---------------------------------------------------------------- 宾客灯箱：缩放拖拽
  /**
   * 给既有灯箱（#lightbox > img）补上滚轮/双指缩放与拖拽平移。
   * 原来的灯箱只有「点开看大图」，照片放大后想看细节（比如合影里的人脸）
   * 就无能为力了 —— 这里把它变成完整的看图交互。
   */
  function enhanceLightbox(lightbox) {
    if (!lightbox || lightbox.getAttribute('data-zoomable') === '1') return;
    lightbox.setAttribute('data-zoomable', '1');
    var img = lightbox.querySelector('img');
    if (!img) return;
    if (getComputedStyle(lightbox).touchAction !== 'none') {
      lightbox.style.touchAction = 'none';
    }

    var scale = 1, tx = 0, ty = 0;
    var pts = new Map();     // pointerId → {x, y}（双指捏合用）
    var lastDist = 0, drag = null;

    function render() {
      img.style.transform = 'translate(' + tx + 'px,' + ty + 'px) scale(' + scale + ')';
      img.style.transformOrigin = 'center center';
    }
    function reset() { scale = 1; tx = 0; ty = 0; render(); }

    lightbox.addEventListener('wheel', function (e) {
      if (!lightbox.classList.contains('show')) return;
      e.preventDefault();
      scale = clamp(scale * (e.deltaY < 0 ? 1.15 : 0.87), 1, 5);
      if (scale === 1) { tx = 0; ty = 0; }
      render();
    }, { passive: false });

    lightbox.addEventListener('pointerdown', function (e) {
      if (!lightbox.classList.contains('show')) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 1) {
        drag = { x: e.clientX, y: e.clientY, tx: tx, ty: ty };
      } else if (pts.size === 2) {
        drag = null;
        var arr = Array.from(pts.values());
        lastDist = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
      }
      if (scale > 1) e.preventDefault();
    });
    lightbox.addEventListener('pointermove', function (e) {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        var arr = Array.from(pts.values());
        var dist = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
        if (lastDist > 0) {
          scale = clamp(scale * dist / lastDist, 1, 5);
          render();
        }
        lastDist = dist;
      } else if (drag && scale > 1) {
        tx = drag.tx + (e.clientX - drag.x);
        ty = drag.ty + (e.clientY - drag.y);
        render();
      }
    });
    function lift(e) {
      pts.delete(e.pointerId);
      if (pts.size < 2) lastDist = 0;
      if (pts.size === 0) drag = null;
    }
    lightbox.addEventListener('pointerup', lift);
    lightbox.addEventListener('pointercancel', lift);
    lightbox.addEventListener('dblclick', reset);

    // 每次打开新图都复位，别把上一张的缩放带到下一张
    var mo = new MutationObserver(function () {
      if (lightbox.classList.contains('show') && img.src) reset();
    });
    mo.observe(lightbox, { attributes: true, attributeFilter: ['class'] });
    lightbox.addEventListener('transitionend', function () {
      if (!lightbox.classList.contains('show')) reset();
    });
  }

  // ---------------------------------------------------------------- 挂载
  /**
   * 挂载 root（缺省文档）内所有 .ip-frame：
   * 设比例、按配置应用焦点、编辑模式接上调整交互。
   * 返回挂载的 frame 数（自检用）。
   */
  function mountAll(root) {
    root = root || global.document;
    var frames = root.querySelectorAll('.ip-frame');
    var edit = global.__INVITE_EDIT__ === true;
    for (var i = 0; i < frames.length; i++) {
      var frame = frames[i];
      ensureRatio(frame);
      var img = frame.querySelector('img');
      if (img) img.style.objectFit = 'cover';
      applyFocal(frame, null);
      if (edit) installEditorAdjust(frame);
    }
    return frames.length;
  }

  global.InvitePhoto = {
    mountAll: mountAll,
    applyFocal: applyFocal,
    focalOf: focalOf,
    enhanceLightbox: enhanceLightbox,
    /** 编辑态焦点调整（invite-edit.js 对老布局的普通 <img> 槽位也要装） */
    editAdjust: installEditorAdjust
  };
})(window);
