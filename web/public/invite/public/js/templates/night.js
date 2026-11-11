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
  // 星夜要「聚拢」的感觉：板块从稍小的状态推近，封面保持缓慢拉近
  motion: { enter: 'zoom', cover: 'zoom', text: 'lines' },
  // 星光：原地明暗呼吸，不下落（昼夜感靠它撑）
  ambient: { type: 'stars', density: 18, speed: 1 },
  sections: [
    { type: 'cover', slot: 1, kicker: 'UNDER THE STARS' },
    { type: 'countdown', kicker: 'COUNTDOWN', title: '星夜将至' },
    { type: 'photo', slot: 2, ratio: '9:16', caption: '{{date}} · {{weekday}}' },
    { type: 'text', kicker: 'OUR VOWS', title: '星夜之约',
      body: '{{groom}} 与 {{bride}}，\n把最重要的那个夜晚留给您，\n星光作证，盼您出席。' },
    { type: 'quote', text: '你是我藏在星夜里的那句「愿意」', by: '—— {{groom}} & {{bride}}' },
    { type: 'gallery', slots: [3, 4, 5], ratio: '4:5', cols: 3 },
    { type: 'schedule', kicker: 'SCHEDULE', title: '当晚流程',
      items: [
        { time: '18:00', title: '签到 · 鸡尾酒会', place: '露台' },
        { time: '19:08', title: '晚宴开始', place: '星夜厅' },
        { time: '20:30', title: '第一支舞', place: '中央舞池' }
      ] },
    { type: 'video', kicker: 'OUR FILM', title: '视频邀约' },
    /* —— 上半页补内容（2026-11-05）：星夜纪事 / 抵达星空 / 星夜须知 —— */
    { type: 'timeline', kicker: 'NIGHT LOG', title: '星夜纪事',
      items: [
        { time: '第一夜 · 相遇', title: '天台上的流星雨', body: '你指着天空说「快许愿」，我许的愿是下一次还能见到你。', slot: 6, ratio: '4:3' },
        { time: '许多夜 · 相伴', title: '把加班夜过成了约饭夜', body: '同一盏路灯下，我们交换了一整年的晚安。', slot: 7, ratio: '4:3' },
        { time: '今夜 · 相约', title: '把星夜留给你', body: '{{date}}，请来赴一场有星星的婚礼。', slot: 8, ratio: '4:3' }
      ] },
    { type: 'text', kicker: 'GETTING HERE', title: '抵达星空',
      body: '{{venue}} · {{address}}\n\n自驾：导航酒店名，B2 免费停车\n地铁：2 号线云栖站 B 口，步行 6 分钟\n外地宾客可代订客房' },
    { type: 'text', card: true, kicker: 'NOTES', title: '星夜须知',
      body: '🕰 18:00 入场签到，18:58 仪式开始\n👗 着装建议：深色 / 星空色系\n📷 现场有摄影团队，欢迎入镜\n🚭 场地内禁烟' },
    { type: 'map' },
    { type: 'rsvp', mode: 'floating', label: '填写回执', icon: '✉' },
    { type: 'comments', mode: 'inline', kicker: 'BLESSINGS', title: '宾客祝福' },
    { type: 'closing', text: '愿星光引路，与您共赴' }
  ]
});
