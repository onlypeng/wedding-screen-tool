/**
 * 模板「胶片」（film）—— 参照婚礼纪「复古 / 胶片」分类：
 * 炭黑底 + 相纸白边 + 轻微褪色，像一本婚拍样片册。
 * 回执与留言都走底部动作栏（纯浮层），版面里没有表单，照片更多。
 */
InviteTpl.register('film', {
  name: '胶片',
  theme: {
    '--tpl-bg': '#191714',
    '--tpl-ink': '#efe9dd',
    '--tpl-ink-soft': '#99927f',
    '--tpl-accent': '#c8b98e',
    '--tpl-accent-soft': 'rgba(200,185,142,.14)',
    '--tpl-card': '#242019',
    '--tpl-line': 'rgba(239,233,221,.15)',
    '--tpl-radius': '4px'
  },
  style: [
    // 胶片感：大图配相纸白边（底部厚边），网格图细白描边像底片
    '.tpl-photo-frame{border:10px solid #f3eee2;border-bottom-width:34px;box-shadow:0 14px 30px rgba(0,0,0,.5)}',
    '.tpl-photo-frame img{filter:sepia(.08) contrast(.98)}',
    '.tpl-grid-frame{outline:1px solid rgba(243,238,226,.22);outline-offset:-1px}',
    '.sec-head .en{color:var(--tpl-accent)}',
    '.tpl-cover-veil{background:linear-gradient(to bottom,rgba(10,9,7,.42),rgba(10,9,7,.74))}',
    '.ivf-action{background:rgba(25,23,20,.85)}',
    '#lightbox{background:rgba(8,7,5,.93)}'
  ].join('\n'),
  sections: [
    { type: 'cover', slot: 1, kicker: 'A WEDDING FILM' },
    { type: 'gallery', slots: [1, 2, 3, 4], ratio: '1:1', cols: 2, caption: 'FRAMES · 一些片段' },
    { type: 'text', kicker: 'SCENE 02', title: '导演的话',
      body: '人生这部片子里，\n{{groom}} 与 {{bride}} 想把最浪漫的一卷，\n留给 {{date}}，也留给您。' },
    { type: 'photo', slot: 5, ratio: '16:9', caption: 'MAIN FRAME · 正片预览' },
    { type: 'countdown', kicker: 'PREMIERE', title: '首映倒计时' },
    { type: 'map' },
    { type: 'rsvp', mode: 'floating', label: '出席登记', icon: '✉' },
    { type: 'comments', mode: 'floating', label: '送上祝福', icon: '♥' },
    { type: 'closing', text: 'FIN · 敬请出席' }
  ]
});
