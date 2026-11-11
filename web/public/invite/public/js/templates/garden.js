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
  // 花园偏轻快：上浮 + 字距展开（花开的字面感），照片悬停扫一道高光
  motion: { enter: 'up', cover: 'kenburns', text: 'lines', photo: 'sweep' },
  // 花瓣，密度 14：花园要「在花里」的感觉
  ambient: { type: 'petals', density: 14, speed: 1.05 },
  sections: [
    { type: 'cover', slot: 1, kicker: 'GARDEN OF LOVE' },
    { type: 'text', kicker: 'BLOOMING', title: '花开有期',
      body: '{{groom}} 与 {{bride}} 的花园，\n将在 {{date}} 开得最盛，\n请您来赏花，也来见证。' },
    { type: 'photo', slot: 2, ratio: '3:4' },
    { type: 'gallery', slots: [3, 4, 5], ratio: '1:1', cols: 2, caption: '花园里的四季' },
    { type: 'quote', text: '愿得一人心，白首不相离', by: '—— 卓文君' },
    // 伴娘伴郎：槽位 6、7 是这轮为人物介绍新增的
    { type: 'people', kicker: 'OUR PEOPLE', title: '花丛里的他们',
      items: [
        { slot: 6, name: '伴娘', copy: 'garden_bridesmaid', role: 'BRIDESMAID', desc: '陪她挑了一下午的花' },
        { slot: 7, name: '伴郎', copy: 'garden_groomsman', role: 'GROOMSMAN', desc: '负责把他准时送到' }
      ] },
    { type: 'countdown', title: '花期倒计时' },
    { type: 'schedule', kicker: 'SCHEDULE', title: '当天安排',
      items: [
        { time: '15:30', title: '花园签到', place: '藤架下' },
        { time: '16:30', title: '户外仪式', place: '玫瑰园' },
        { time: '18:00', title: '花园晚宴', place: '玻璃花房' }
      ] },
    { type: 'video', kicker: 'GARDEN FILM', title: '视频邀约' },
    /* —— 上半页补内容（2026-11-05）：花园纪事 / 花园指引 / 赏花须知 —— */
    { type: 'timeline', kicker: 'IN THE GARDEN', title: '花园纪事',
      items: [
        { time: '春 · 初见', title: '在花市擦肩', body: '你抱着一束洋桔梗，我抱着一盆薄荷。', slot: 8, ratio: '4:3' },
        { time: '夏 · 相伴', title: '把阳台种满了花', body: '从两盆到二十盆，浇水成了每天的话头。', slot: 9, ratio: '4:3' },
        { time: '秋 · 约定', title: '在花园里说「好」', body: '花瓣落了一地，我们决定把往后的四季也种在一起。', slot: 10, ratio: '4:3' }
      ] },
    { type: 'text', kicker: 'GETTING HERE', title: '花园指引',
      body: '{{venue}} · {{address}}\n\n自驾：导航「{{venue}}」，园内免费停车\n地铁：2 号线云栖站 B 口，步行 6 分钟\n外地宾客可代订客房' },
    { type: 'text', card: true, kicker: 'BLOOM NOTES', title: '赏花须知',
      body: '🌿 花园草地松软，建议平底鞋\n☀️ 户外仪式请做好防晒\n📷 欢迎拍照，请勿攀折花枝\n🚭 园内禁烟，宠物请留在家中' },
    { type: 'map' },
    { type: 'rsvp', mode: 'inline', kicker: 'R.S.V.P', title: '出席回执' },
    { type: 'comments', mode: 'inline', kicker: 'BLESSINGS', title: '宾客祝福' },
    { type: 'closing', text: '花开时节，盼您前来' }
  ]
});
