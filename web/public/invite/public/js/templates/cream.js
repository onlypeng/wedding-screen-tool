/**
 * 模板「奶油」（cream）—— 参照婚礼纪「奶油色系 / 甜系」分类：
 * 暖米底 + 脏粉强调 + 大圆角卡片，整体柔软甜感。
 * 留言用底部动作栏（floating）演示浮层模式。
 */
InviteTpl.register('cream', {
  name: '奶油',
  theme: {
    '--tpl-bg': '#faf3ec',
    '--tpl-ink': '#4a3e34',
    '--tpl-ink-soft': '#a4907e',
    '--tpl-accent': '#d3927f',
    '--tpl-accent-soft': '#f6e2d9',
    '--tpl-card': '#fffdf9',
    '--tpl-line': 'rgba(74,62,52,.13)',
    '--tpl-radius': '22px'
  },
  style: [
    '.tpl-cover-veil{background:linear-gradient(to bottom,rgba(58,42,32,.26),rgba(58,42,32,.6))}',
    '.tpl-photo-frame,.tpl-count-cell{box-shadow:0 14px 30px rgba(120,84,60,.14)}',
    '.ivf-form{border-radius:20px}'
  ].join('\n'),
  sections: [
    { type: 'cover', slot: 1, kicker: 'CREAM & SWEET' },
    { type: 'text', kicker: 'OUR LOVE', title: '甜甜的日子',
      body: '{{groom}} 和 {{bride}} 决定，\n把日子过成奶油那样柔软，\n也想分您一勺甜。' },
    { type: 'photo', slot: 2, ratio: '4:5' },
    { type: 'countdown', title: '甜蜜倒计时' },
    { type: 'gallery', slots: [3, 4], ratio: '4:5', cols: 2 },
    { type: 'map' },
    { type: 'rsvp', mode: 'inline', kicker: 'R.S.V.P', title: '出席回执' },
    { type: 'comments', mode: 'floating', label: '送上祝福', icon: '♥' },
    { type: 'closing', text: '期待与您分享这份甜' }
  ]
});
