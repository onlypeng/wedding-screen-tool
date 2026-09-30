/**
 * 模板「森语」（forest）—— 参照婚礼纪「绿色森系」分类的设计语言：
 * 低饱和草木色 + 大幅留白 + 衬线体 + 照片大图主导。
 *
 * 声明即模板：主题变量（theme）、少量差异样式（style）、板块清单（sections）。
 * 渲染、变量填充、照片裁剪、表单全部由公共引擎（invite-tpl.js 等）完成。
 */
InviteTpl.register('forest', {
  name: '森语',
  theme: {
    '--tpl-bg': '#f1f4ee',
    '--tpl-ink': '#37402f',
    '--tpl-ink-soft': '#7d8677',
    '--tpl-accent': '#5c7a58',
    '--tpl-accent-soft': '#dfe9d9',
    '--tpl-card': '#fbfdfa',
    '--tpl-line': 'rgba(55, 64, 47, 0.14)',
    '--tpl-radius': '16px'
  },
  style: [
    '.tpl-cover-veil{background:linear-gradient(to bottom,rgba(24,32,20,.34),rgba(24,32,20,.66))}',
    '.tpl-body{letter-spacing:.06em}',
    '.tpl-sec-count .sec-head h2{color:var(--tpl-accent)}'
  ].join('\n'),
  sections: [
    { type: 'cover', slot: 1, kicker: 'FOREST WEDDING' },
    { type: 'text', kicker: 'OUR STORY', title: '山野有信',
      body: '{{groom}} 与 {{bride}}，\n在草木生长的地方交换誓言，\n现在，风把这一页翻给您。' },
    { type: 'photo', slot: 2, ratio: '3:4', caption: '{{venue}} · {{date}}' },
    { type: 'countdown', title: '距离山野之约' },
    { type: 'gallery', slots: [3, 4, 5], ratio: '1:1', cols: 3, caption: '一起走过的时光' },
    { type: 'map' },
    { type: 'rsvp', mode: 'inline', kicker: 'R.S.V.P', title: '出席回执' },
    { type: 'comments', mode: 'inline', kicker: 'BLESSINGS', title: '宾客祝福' },
    { type: 'closing', text: '山野微风，期待与您相遇' }
  ]
});
