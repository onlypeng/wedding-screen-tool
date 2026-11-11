/**
 * 邀请函宾客表单：出席回执（RSVP）+ 祝福留言。
 *
 * 宾客身份用浏览器自生成的匿名标识（localStorage 持久化），请求时放进
 * X-Guest-Key 头 —— 免注册，服务端据此支撑「一人一条回执，重复提交覆盖」
 * 与「留言 5 秒频控」（见 InviteGuestController）。
 *
 * 两种呈现模式，模板按需选用（invite-tpl.js 的 rsvp / comments 板块）：
 *   · 内嵌 —— 表单直接长在页面板块里（mountRSVP / mountComments）
 *   · 浮层 —— 页面底部一条动作栏，点开底部抽屉（mountActions）
 *
 * 开关分层：后台关掉 rsvpEnabled / commentsEnabled 时服务端直接拒绝，
 * 这里只是配合地不渲染对应入口（体验层，不是安全层）。
 * 编辑模式（?__edit=1，管理台预览）里表单渲染但禁用，不产生真实提交。
 *
 * 安全约定：所有用户输入（姓名 / 留言 / 备注）渲染时一律 textContent，
 * 绝不 innerHTML —— 服务端存的是原文，转义责任在这一层。
 */
(function (global) {
  'use strict';

  var EDIT = global.__INVITE_EDIT__ === true;

  // ---------------------------------------------------------------- 基础件

  function el(tag, cls, html) {
    var n = global.document.createElement(tag);
    if (cls) n.className = cls;
    if (html !== undefined) n.innerHTML = html;   // 只装内部常量文案
    return n;
  }

  /** 宾客匿名标识（8~64 位 [A-Za-z0-9_-]，与服务端校验一致） */
  function guestKey() {
    try {
      var k = global.localStorage.getItem('wedding:guest-key');
      if (k && /^[A-Za-z0-9_-]{8,64}$/.test(k)) return k;
      var nk = (global.crypto && global.crypto.randomUUID)
        ? global.crypto.randomUUID()
        : 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
      global.localStorage.setItem('wedding:guest-key', nk);
      return nk;
    } catch (e) { return null; }   // 隐私模式拿不到 localStorage：接口会拒，表单给出提示
  }

  function api(method, path, body) {
    var key = guestKey();
    var headers = { 'Content-Type': 'application/json' };
    if (key) headers['X-Guest-Key'] = key;
    return fetch((global.__SITE_API_BASE__ || '') + path, {
      method: method,
      credentials: 'same-origin',
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(function (r) { return r.json(); });
  }

  function inviteCfg() { return (global.__SITE__ && global.__SITE__.invite) || {}; }
  function rsvpOn() { return inviteCfg().rsvpEnabled !== false; }
  function commentsOn() { return inviteCfg().commentsEnabled !== false; }

  function pad(n) { return n < 10 ? '0' + n : String(n); }
  function fmtTime(ts) {
    if (!ts) return '';
    var d = new Date(Number(ts));
    if (isNaN(d.getTime())) return '';
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
      + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function setMsg(box, text, kind) {
    box.textContent = text || '';
    box.className = 'ivf-msg' + (kind ? ' ivf-msg-' + kind : '');
  }

  var ATTEND_LABEL = { yes: '如约出席', unsure: '需要考虑', no: '遗憾错过' };

  // ---------------------------------------------------------------- 出席回执

  /**
   * 构建一个回执面板（可内嵌、可进抽屉）。
   * 打开即拉取「我的回执」预填；提交后切换到完成态，可再改。
   */
  function rsvpPanel(opts) {
    opts = opts || {};
    var root = el('div', 'ivf-rsvp');
    if (!rsvpOn()) { root.style.display = 'none'; return root; }

    var head = el('div', 'ivf-summary');
    var form = el('form', 'ivf-form');
    var msg = el('p', 'ivf-msg');
    root.appendChild(head);
    root.appendChild(form);
    root.appendChild(msg);

    var state = { attend: 'yes', count: 1, loaded: false };

    // —— 字段：称呼
    // 一客一链接：?to= 带来的姓名预填（清洗规则唯一实现在 InviteCommon.guestName，
    // 这里不重复实现；拿不到 common 的页面就不预填，绝不本地再抄一份）。
    var urlName = (global.InviteCommon && global.InviteCommon.guestName)
      ? global.InviteCommon.guestName() : null;
    if (urlName) state.name = urlName;
    var nameIn = el('input', 'ivf-input');
    nameIn.type = 'text'; nameIn.maxLength = 32; nameIn.placeholder = '怎么称呼您？（选填）';
    nameIn.value = state.name || '';

    // —— 字段：是否出席（分段选择）
    var seg = el('div', 'ivf-seg');
    var segBtns = {};
    ['yes', 'unsure', 'no'].forEach(function (k) {
      var b = el('button', 'ivf-seg-btn', ATTEND_LABEL[k]);
      b.type = 'button';
      b.addEventListener('click', function () {
        state.attend = k;
        refreshSeg();
      });
      segBtns[k] = b;
      seg.appendChild(b);
    });
    function refreshSeg() {
      for (var k in segBtns) segBtns[k].classList.toggle('on', k === state.attend);
      countRow.style.display = state.attend === 'no' ? 'none' : '';
    }

    // —— 字段：出席人数（步进器，1~20）
    var countRow = el('div', 'ivf-row');
    var countLab = el('span', 'ivf-row-label', '出席人数');
    var minus = el('button', 'ivf-step', '−'); minus.type = 'button';
    var plus = el('button', 'ivf-step', '+'); plus.type = 'button';
    var countVal = el('span', 'ivf-count', '1');
    function setCount(v) {
      state.count = Math.min(20, Math.max(1, v));
      countVal.textContent = String(state.count);
    }
    minus.addEventListener('click', function () { setCount(state.count - 1); });
    plus.addEventListener('click', function () { setCount(state.count + 1); });
    countRow.appendChild(countLab);
    var stepper = el('span', 'ivf-stepper');
    stepper.appendChild(minus); stepper.appendChild(countVal); stepper.appendChild(plus);
    countRow.appendChild(stepper);

    // —— 字段：留言
    var noteIn = el('textarea', 'ivf-input ivf-note');
    noteIn.maxLength = 200; noteIn.rows = 2; noteIn.placeholder = '想对新人说点什么？（选填）';

    var submit = el('button', 'ivf-submit', '提交回执');
    submit.type = 'submit';
    form.appendChild(fieldWrap('称呼', nameIn));
    form.appendChild(fieldWrap('是否出席', seg));
    form.appendChild(countRow);
    form.appendChild(fieldWrap('祝福', noteIn));
    form.appendChild(submit);

    function fieldWrap(labelText, control) {
      var w = el('label', 'ivf-field');
      var lab = el('span', 'ivf-label', labelText);
      w.appendChild(lab);
      w.appendChild(control);
      return w;
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (EDIT) { setMsg(msg, '预览模式：宾客在这里提交出席回执', 'info'); return; }
      submit.disabled = true;
      setMsg(msg, '');
      api('POST', '/invite/rsvp', {
        name: nameIn.value.trim(), attend: state.attend,
        count: state.count, note: noteIn.value.trim()
      }).then(function (body) {
        if (body && body.code === 200) {
          state.name = nameIn.value.trim();
          renderDone(true);
          refreshSummary();
        } else {
          setMsg(msg, (body && body.msg) || '提交失败，请稍后再试', 'err');
        }
      }).catch(function () {
        setMsg(msg, '网络不太好，请稍后再试', 'err');
      }).then(function () { submit.disabled = false; });
    });

    /** 完成态：一句感谢 + 回执内容 + 「修改回执」入口 */
    function renderDone(submitted) {
      form.style.display = 'none';
      var done = el('div', 'ivf-done');
      var line1 = el('p', 'ivf-done-title',
        state.attend === 'yes' ? '期待与您见面！' : (state.attend === 'no' ? '很遗憾这次见不到您' : '收到！有确定消息会第一时间告诉您'));
      var line2 = el('p', 'ivf-done-line');
      line2.appendChild(document.createTextNode(
        (state.name || '您') + ' · ' + (ATTEND_LABEL[state.attend] || '')
        + (state.attend !== 'no' ? ' · ' + state.count + ' 人' : '')));
      var again = el('button', 'ivf-link', '修改回执');
      again.type = 'button';
      again.addEventListener('click', function () {
        done.remove(); form.style.display = '';
      });
      done.appendChild(line1);
      if (submitted !== false) done.appendChild(line2);
      done.appendChild(again);
      root.insertBefore(done, msg);
    }

    /** 汇总行：已有 N 组宾客确认出席 · 共 M 人（接口失败就静默隐藏） */
    function refreshSummary() {
      api('GET', '/invite/rsvp/summary').then(function (body) {
        if (!body || body.code !== 200 || !body.data) return;
        head.textContent = '已有 ' + (body.data.confirmed || 0)
          + ' 组宾客确认出席 · 共 ' + (body.data.people || 0) + ' 人';
        head.style.display = '';
      }).catch(function () { head.style.display = 'none'; });
    }

    // 打开即预填我的回执 + 拉汇总
    refreshSummary();
    if (!EDIT) {
      api('GET', '/invite/rsvp/mine').then(function (body) {
        var mine = body && body.code === 200 ? body.data : null;
        if (!mine) return;
        state.loaded = true;
        // 宾客自己填过的优先；没填过就留住 ?to= 预填的姓名（别被空值清掉）
        state.name = mine.name || state.name || '';
        state.attend = ATTEND_LABEL[mine.attend] ? mine.attend : 'yes';
        setCount(Number(mine.count) || 1);
        nameIn.value = state.name;
        noteIn.value = mine.note || '';
        refreshSeg();
        renderDone(false);   // 已填过：直接展示完成态
      }).catch(function () { /* 拉不到就按未填写处理 */ });
    }
    refreshSeg();
    head.style.display = 'none';
    return root;
  }

  // ---------------------------------------------------------------- 祝福留言

  /**
   * 构建一个留言面板：留言墙（分页加载）+ 底部发布表单。
   * 发送成功后本地插到墙顶（不必等下一次拉取），计数 +1。
   */
  function commentsPanel(opts) {
    opts = opts || {};
    var PAGE_SIZE = 10;
    var root = el('div', 'ivf-comments');
    if (!commentsOn()) { root.style.display = 'none'; return root; }

    var wall = el('div', 'ivf-wall');
    var empty = el('p', 'ivf-empty', '还没有祝福，快来抢第一条吧～');
    var more = el('button', 'ivf-more', '看更多祝福');
    more.type = 'button';
    more.style.display = 'none';
    root.appendChild(wall);
    root.appendChild(empty);
    root.appendChild(more);

    var form = el('form', 'ivf-form');
    var nameIn = el('input', 'ivf-input');
    nameIn.type = 'text'; nameIn.maxLength = 32; nameIn.placeholder = '怎么称呼您？（选填）';
    var contentIn = el('textarea', 'ivf-input ivf-note');
    contentIn.maxLength = 500; contentIn.rows = 2; contentIn.placeholder = '写下您的祝福…';
    var send = el('button', 'ivf-submit', '送上祝福');
    send.type = 'submit';
    var msg = el('p', 'ivf-msg');
    form.appendChild(nameIn);
    form.appendChild(contentIn);
    form.appendChild(send);
    root.appendChild(form);
    root.appendChild(msg);

    var page = 0, total = 0;

    function addItem(item, prepend) {
      var card = el('div', 'ivf-item');
      var top = el('div', 'ivf-item-top');
      var name = el('span', 'ivf-item-name');
      name.textContent = item.name || '一位宾客';
      var time = el('span', 'ivf-item-time');
      time.textContent = fmtTime(item.date);
      top.appendChild(name); top.appendChild(time);
      var text = el('p', 'ivf-item-text');
      text.textContent = item.content || '';
      card.appendChild(top); card.appendChild(text);
      if (prepend && wall.firstChild) wall.insertBefore(card, wall.firstChild);
      else wall.appendChild(card);
    }

    function loadMore() {
      if (EDIT) { empty.style.display = 'none'; return; }
      more.disabled = true;
      api('GET', '/invite/comments?pageNum=' + (page + 1) + '&pageSize=' + PAGE_SIZE)
        .then(function (body) {
          if (!body || body.code !== 200 || !body.data) return;
          page++;
          total = Number(body.data.total) || 0;
          var list = body.data.list || [];
          for (var i = 0; i < list.length; i++) addItem(list[i], false);
          more.style.display = wall.children.length < total ? '' : 'none';
          empty.style.display = wall.children.length ? 'none' : '';
        })
        .catch(function () { empty.style.display = wall.children.length ? 'none' : ''; })
        .then(function () { more.disabled = false; });
    }
    more.addEventListener('click', loadMore);
    loadMore();

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var content = contentIn.value.trim();
      if (!content) { setMsg(msg, '先写下祝福再发送吧', 'err'); return; }
      if (EDIT) { setMsg(msg, '预览模式：宾客在这里发送祝福', 'info'); return; }
      send.disabled = true;
      setMsg(msg, '');
      api('POST', '/invite/comment', { name: nameIn.value.trim(), content: content })
        .then(function (body) {
          if (body && body.code === 200) {
            addItem({ name: nameIn.value.trim(), content: content, date: Date.now() }, true);
            contentIn.value = '';
            total++;
            empty.style.display = 'none';
            more.style.display = wall.children.length < total ? '' : 'none';
            setMsg(msg, '祝福已送达，谢谢您！', 'ok');
          } else {
            setMsg(msg, (body && body.msg) || '发送失败，请稍后再试', 'err');
          }
        })
        .catch(function () { setMsg(msg, '网络不太好，请稍后再试', 'err'); })
        .then(function () { send.disabled = false; });
    });

    return root;
  }

  // ---------------------------------------------------------------- 浮层抽屉与动作栏

  /**
   * 底部抽屉：标题 + 面板内容，遮罩点击 / 关闭按钮收起。
   * 返回 {open, node}。
   */
  function sheet(title, panel) {
    var root = el('div', 'ivf-sheet');
    var mask = el('div', 'ivf-sheet-mask');
    var box = el('div', 'ivf-sheet-panel');
    var bar = el('div', 'ivf-sheet-bar');
    var close = el('button', 'ivf-sheet-close', '×');
    close.type = 'button';
    var titleEl = el('span', 'ivf-sheet-title', title || '');
    bar.appendChild(titleEl); bar.appendChild(close);
    var body = el('div', 'ivf-sheet-body');
    body.appendChild(panel);
    box.appendChild(bar); box.appendChild(body);
    root.appendChild(mask); root.appendChild(box);

    function setOpen(on) {
      root.classList.toggle('show', !!on);
      global.document.body.style.overflow = on ? 'hidden' : '';
    }
    close.addEventListener('click', function () { setOpen(false); });
    mask.addEventListener('click', function () { setOpen(false); });

    return { node: root, open: function () { setOpen(true); } };
  }

  /**
   * 底部动作栏：给浮层模式的回执 / 留言入口。
   * items: [{label, icon, title, build}] —— build() 返回面板节点（构建一次复用）。
   * 编辑模式不渲染动作栏（预览里不该有可点的提交入口，内嵌禁用态已够表达）。
   */
  function actionsBar(items) {
    var usable = (items || []).filter(function (it) {
      return it.type === 'rsvp' ? rsvpOn() : commentsOn();
    });
    if (!usable.length || EDIT) return null;
    var bar = el('div', 'ivf-actions');
    usable.forEach(function (it) {
      var btn = el('button', 'ivf-action');
      btn.type = 'button';
      if (it.icon) {
        var ico = el('span', 'ivf-action-icon', it.icon);
        btn.appendChild(ico);
      }
      var lab = el('span', 'ivf-action-label');
      lab.textContent = it.label || (it.type === 'rsvp' ? '填写回执' : '送上祝福');
      btn.appendChild(lab);
      var opened = null;
      btn.addEventListener('click', function () {
        if (!opened) opened = sheet(it.title || lab.textContent, it.build());
        global.document.body.appendChild(opened.node);
        opened.open();
      });
      bar.appendChild(btn);
    });
    return bar;
  }

  // ---------------------------------------------------------------- 挂载入口

  /** 内嵌回执：包一层板块容器（模板渲染器用） */
  function mountRSVP(host, opts) {
    if (!host) return null;
    var sec = el('div', 'tpl-sec tpl-sec-form');
    if (opts && opts.title) {
      sec.appendChild(el('div', 'sec-head',
        (opts.kicker ? '<span class="en">' + opts.kicker + '</span>' : '')
        + '<h2>' + opts.title + '</h2><div class="rule"></div>'));
    }
    sec.appendChild(rsvpPanel(opts));
    host.appendChild(sec);
    return sec;
  }

  /** 内嵌留言：包一层板块容器（模板渲染器用） */
  function mountComments(host, opts) {
    if (!host) return null;
    var sec = el('div', 'tpl-sec tpl-sec-form');
    if (opts && opts.title) {
      sec.appendChild(el('div', 'sec-head',
        (opts.kicker ? '<span class="en">' + opts.kicker + '</span>' : '')
        + '<h2>' + opts.title + '</h2><div class="rule"></div>'));
    }
    sec.appendChild(commentsPanel(opts));
    host.appendChild(sec);
    return sec;
  }

  /** 底部动作栏挂载（模板渲染器收集完浮层板块后调用） */
  function mountActions(host, items) {
    var bar = actionsBar(items);
    if (bar && host) host.appendChild(bar);
    return bar;
  }

  global.InviteForms = {
    rsvpPanel: rsvpPanel,
    commentsPanel: commentsPanel,
    actionsBar: actionsBar,
    sheet: sheet,
    mountRSVP: mountRSVP,
    mountComments: mountComments,
    mountActions: mountActions,
    /** 供自检用 */
    guestKey: guestKey
  };
})(window);
