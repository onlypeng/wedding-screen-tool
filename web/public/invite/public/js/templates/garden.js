/**
 * 模板「花园」（garden）—— 参照婚礼纪「花园 / 户外」分类：
 * 暖纸底 + 玫瑰粉强调，单图做成拱门形（户外仪式的标志视觉）。
 */
InviteTpl.register('garden', {
  name: '花园',
  theme: {
    '--tpl-bg': '#f7f1ec',
    '--tpl-ink': '#5a4a42',
    '--tpl-ink-soft': '#a8918a',
    '--tpl-accent': '#c97b8e',
    '--tpl-accent-soft': '#f4e0e5',
    '--tpl-card': '#fffefc',
    '--tpl-line': 'rgba(90,74,66,.13)',
    '--tpl-radius': '18px'
  },
  style: [
    '.tpl-cover-veil{background:linear-gradient(to bottom,rgba(52,32,36,.3),rgba(52,32,36,.62))}',
    '.tpl-cover-names .amp{font-style:italic}',
    // 拱门形单图：上圆下方，呼应户外仪式拱门
    '.tpl-photo-frame{border-radius:170px 170px 14px 14px}',
    '.tpl-cover-names{flex-direction:column;gap:4px}'
  ].join('\n'),
  sections: [
    { type: 'cover', slot: 1, kicker: 'GARDEN OF LOVE' },
    { type: 'text', kicker: 'BLOOMING', title: '花开有期',
      body: '{{groom}} 与 {{bride}} 的花园，\n将在 {{date}} 开得最盛，\n请您来赏花，也来见证。' },
    { type: 'photo', slot: 2, ratio: '3:4' },
    { type: 'gallery', slots: [3, 4, 5, 6], ratio: '1:1', cols: 2, caption: '花园里的四季' },
    { type: 'countdown', title: '花期倒计时' },
    { type: 'video', kicker: 'GARDEN FILM', title: '视频邀约' },
    { type: 'map' },
    { type: 'rsvp', mode: 'inline', kicker: 'R.S.V.P', title: '出席回执' },
    { type: 'comments', mode: 'inline', kicker: 'BLESSINGS', title: '宾客祝福' },
    { type: 'closing', text: '花开时节，盼您前来' }
  ]
});
