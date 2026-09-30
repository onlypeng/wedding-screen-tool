/**
 * 模板「星夜」（night）—— 参照婚礼纪「星空 / 深色系」分类：
 * 深夜蓝底 + 金线点缀，适合晚宴 / 婚礼晚场，照片在暗底上更突出。
 * 回执用底部动作栏（floating）演示浮层模式。
 */
InviteTpl.register('night', {
  name: '星夜',
  theme: {
    '--tpl-bg': '#10141f',
    '--tpl-ink': '#e9e5da',
    '--tpl-ink-soft': '#9298a6',
    '--tpl-accent': '#c9a45c',
    '--tpl-accent-soft': 'rgba(201,164,92,.15)',
    '--tpl-card': '#1a2030',
    '--tpl-line': 'rgba(233,229,218,.16)',
    '--tpl-radius': '14px'
  },
  style: [
    '#lightbox{background:rgba(6,8,14,.92)}',
    '.tpl-cover-veil{background:linear-gradient(to bottom,rgba(6,9,16,.4),rgba(6,9,16,.72))}',
    '.ivf-action{background:rgba(16,20,31,.82)}',
    '.tpl-count-cell,.tpl-photo-frame,.tpl-mapbox{box-shadow:0 14px 30px rgba(0,0,0,.45)}',
    '#play-btn{background:var(--tpl-card);color:var(--tpl-accent)}'
  ].join('\n'),
  sections: [
    { type: 'cover', slot: 1, kicker: 'UNDER THE STARS' },
    { type: 'countdown', kicker: 'COUNTDOWN', title: '星夜将至' },
    { type: 'photo', slot: 2, ratio: '9:16', caption: '{{date}} · {{weekday}}' },
    { type: 'text', kicker: 'OUR VOWS', title: '星夜之约',
      body: '{{groom}} 与 {{bride}}，\n把最重要的那个夜晚留给您，\n星光作证，盼您出席。' },
    { type: 'gallery', slots: [3, 4, 5], ratio: '4:5', cols: 3 },
    { type: 'video', kicker: 'OUR FILM', title: '视频邀约' },
    { type: 'map' },
    { type: 'rsvp', mode: 'floating', label: '填写回执', icon: '✉' },
    { type: 'comments', mode: 'inline', kicker: 'BLESSINGS', title: '宾客祝福' },
    { type: 'closing', text: '愿星光引路，与您共赴' }
  ]
});
