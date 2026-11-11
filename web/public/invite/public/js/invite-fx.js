/**
 * 邀请函氛围特效：花瓣 / 星光 / 雪花 / 光斑。
 *
 * 模板声明里写一句就能开（见 invite-tpl.js 的 `ambient`）：
 *
 *   ambient: { type: 'petals', density: 14, speed: 1 }
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * 三条不能破的规矩（都是踩出来的）
 *
 * 1. **只用 transform / opacity 做动画**。任何 `filter`（含 blur、drop-shadow）
 *    会让浏览器每帧重算整棵树的光栅 —— 大屏端已经为「blur + 子树动画」付出过
 *    ≈240ms/帧的代价。粒子是常驻动画，碰了就是全程掉帧。
 *
 * 2. **整层 `pointer-events:none`**。粒子铺满全屏，挡住点击的话按钮就废了。
 *
 * 3. **该停就得停**：管理台「排版模式」要能一眼看全版面（粒子在上会干扰选照片），
 *    系统开了「减少动态效果」更必须停。见 `stop()`。
 *
 * 数量控制在个位数到二十几：手机上每多一个常驻动画节点都是实打实的开销，
 * 而观感在 12 个左右就到顶了，再加只是烧电。
 */
(function (global) {
  'use strict';

  var MAX = 24;          // 上限：再多不提升观感，只烧 CPU
  var state = { layer: null, timer: 0 };

  /** 四种粒子的外观与运动参数（duration 是单个粒子飘完一屏的秒数基准） */
  var KINDS = {
    petals: { cls: 'fx-petal', glyph: '\u2740', minDur: 9, maxDur: 16, drift: 90, spin: true },
    stars: { cls: 'fx-star', glyph: '\u2727', minDur: 3, maxDur: 7, drift: 0, twinkle: true },
    snow: { cls: 'fx-snow', glyph: '\u2022', minDur: 7, maxDur: 13, drift: 50, spin: false },
    bokeh: { cls: 'fx-bokeh', glyph: '', minDur: 12, maxDur: 22, drift: 120, spin: false }
  };

  function rand(a, b) { return a + Math.random() * (b - a); }

  /** 建（或复用）那一层容器：固定定位铺满视口，纯装饰 */
  function ensureLayer() {
    if (state.layer && state.layer.parentNode) return state.layer;
    var layer = global.document.createElement('div');
    layer.id = 'inviteFx';
    layer.className = 'invite-fx';
    layer.setAttribute('aria-hidden', 'true');
    layer.style.pointerEvents = 'none';
    (global.document.body || global.document.documentElement).appendChild(layer);
    state.layer = layer;
    return layer;
  }

  /**
   * 撒一批粒子。
   *
   * 每个粒子的起始位置、时长、延迟都是随机的 —— 整齐划一的下落一眼就假。
   * 横向漂移用 `--dx`（CSS 变量）传给关键帧：一条 `@keyframes` 服务所有粒子，
   * 不必为每个粒子生成一份动画。
   */
  function spawn(layer, kind, count, speed) {
    var k = KINDS[kind] || KINDS.petals;
    for (var i = 0; i < count; i++) {
      var p = global.document.createElement('span');
      p.className = 'fx ' + k.cls;
      if (k.glyph) p.textContent = k.glyph;
      var dur = rand(k.minDur, k.maxDur) / (speed || 1);
      p.style.setProperty('--dx', Math.round(rand(-k.drift, k.drift)) + 'px');
      p.style.setProperty('--dur', dur.toFixed(2) + 's');
      p.style.setProperty('--delay', (-rand(0, dur)).toFixed(2) + 's');
      p.style.setProperty('--scale', rand(0.6, 1.25).toFixed(2));
      p.style.left = rand(0, 100).toFixed(2) + '%';
      // 起始高度错开：负延迟已经把动画推到中途，再把 top 摊开更自然
      p.style.top = rand(-10, 20).toFixed(2) + '%';
      if (k.spin) p.style.setProperty('--spin', Math.round(rand(-220, 220)) + 'deg');
      layer.appendChild(p);
    }
  }

  /** 停：清掉整层（排版模式 / 减少动态效果 / 换模板） */
  function stop() {
    if (state.layer && state.layer.parentNode) state.layer.parentNode.removeChild(state.layer);
    state.layer = null;
  }

  /** 系统级「减少动态效果」：尊重用户设置，这条比任何模板声明都优先 */
  function reduceMotion() {
    try {
      return global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) {
      return false;
    }
  }

  /**
   * 按模板声明铺一层粒子。
   *
   * @param {{type?:string, density?:number, speed?:number}|string} cfg
   *        传字符串时按 type 处理（简写 `ambient:'petals'` 也认）。
   */
  function apply(cfg) {
    stop();
    if (!cfg) return 0;
    var type = typeof cfg === 'string' ? cfg : cfg.type;
    if (!type || type === 'none' || !KINDS[type]) return 0;
    if (reduceMotion()) return 0;

    var count = Math.max(1, Math.min(MAX, Number(cfg.density) || 12));
    var speed = Math.max(0.4, Math.min(2.5, Number(cfg.speed) || 1));
    var layer = ensureLayer();
    layer.setAttribute('data-fx', type);
    spawn(layer, type, count, speed);
    return count;
  }

  global.InviteFx = {
    apply: apply,
    stop: stop,
    /** 供自检：支持的粒子类型 */
    kinds: Object.keys(KINDS)
  };
})(window);
