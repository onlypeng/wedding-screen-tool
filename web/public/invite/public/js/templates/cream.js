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
  // 奶油偏软：上浮入场 + 封面缓慢平移，文字不逐行（整段淡入更柔）
  motion: { enter: 'up', cover: 'kenburns', photo: 'sweep' },
  // 光斑：暖色柔光点缓慢飘，不用 filter 做柔边（走 radial-gradient）
  ambient: { type: 'bokeh', density: 9, speed: 0.7 },
  sections: [
    { type: 'cover', slot: 1, kicker: 'CREAM & SWEET' },
    { type: 'text', kicker: 'OUR LOVE', title: '甜甜的日子',
      body: '{{groom}} 和 {{bride}} 决定，\n把日子过成奶油那样柔软，\n也想分您一勺甜。' },
    { type: 'photo', slot: 2, ratio: '4:5' },
    { type: 'countdown', title: '甜蜜倒计时' },
    // 相册 4 张（2026-11-05）：2 张时整行留白太多，4 张 2×2 更满，也让「更多照片」有地方放
    { type: 'gallery', slots: [3, 4, 7, 8], ratio: '4:5', cols: 2 },
    // 伴娘伴郎 / 双方父母：槽位 5、6 是这轮为人物介绍新增的
    { type: 'people', kicker: 'OUR PEOPLE', title: '想介绍给您',
      items: [
        { slot: 5, name: '伴娘', copy: 'cream_bridesmaid', role: 'BRIDESMAID', desc: '新娘的十年闺蜜' },
        { slot: 6, name: '伴郎', copy: 'cream_groomsman', role: 'GROOMSMAN', desc: '新郎的发小兄弟' }
      ] },
    /* —— 上半页补内容（2026-11-05）：故事 / 爸妈的话 / 交通住宿 / 温馨提示 ——
       原来整页只有 6 个板块、4300px，照片和文案都很赶；补上这四块后，
       往下翻才有「一本小册子」的节奏，而不是「封面 + 一堆图」。 */
    { type: 'timeline', kicker: 'OUR DAYS', title: '我们的故事',
      items: [
        { time: '2019 · 初遇', title: '一杯拿铁的距离', body: '同一家小咖啡馆，隔着一张木桌，第一次说上话。', slot: 9, ratio: '4:3' },
        { time: '2021 · 同行', title: '把假期走成了习惯', body: '从海边到山里，行李箱越装越满，话也越说越长。', slot: 10, ratio: '4:3' },
        { time: '2025 · 决定', title: '把日子过成奶油那样', body: '没有盛大的仪式，只是某个清晨，我们同时说了「好」。', slot: 11, ratio: '4:3' }
      ] },
    { type: 'text', kicker: 'FROM OUR PARENTS', title: '爸妈的话',
      body: '看着 {{groom}} 与 {{bride}} 从相识到相守，我们满心欢喜。\n今日谨备薄酒，愿与诸位一同见证。\n诚邀您携家人拨冗光临。' },
    { type: 'text', kicker: 'GETTING HERE', title: '交通与住宿',
      body: '{{venue}} · {{address}}\n\n自驾：导航酒店名，B2 免费停车\n地铁：2 号线云栖站 B 口，步行 6 分钟\n外地宾客可代订客房，请提前告知人数' },
    { type: 'text', card: true, kicker: 'NOTES', title: '温馨提示',
      body: '🕰 建议 11:30 前入场签到，仪式 12:08 准时开始\n👗 着装建议：浅色系 / 奶油色系\n📷 现场有摄影团队，欢迎一起留下影像\n🚭 场地内禁烟，宠物请留在家中' },
    { type: 'map' },
    { type: 'rsvp', mode: 'inline', kicker: 'R.S.V.P', title: '出席回执' },
    { type: 'comments', mode: 'floating', label: '送上祝福', icon: '♥' },
    { type: 'closing', text: '期待与您分享这份甜' }
  ]
});
