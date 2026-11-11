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
  // 森系偏静：缓慢上浮入场 + 封面缓慢平移，文字逐行浮现（像被念出来）
  motion: { enter: 'up', cover: 'kenburns', text: 'lines' },
  // 花瓣飘落，密度压到 10 —— 森系要的是「偶尔一片」，不是漫天
  ambient: { type: 'petals', density: 10, speed: 0.9 },
  sections: [
    { type: 'cover', slot: 1, kicker: 'FOREST WEDDING' },
    { type: 'text', kicker: 'OUR STORY', title: '山野有信',
      body: '{{groom}} 与 {{bride}}，\n在草木生长的地方交换誓言，\n现在，风把这一页翻给您。' },
    { type: 'photo', slot: 2, ratio: '3:4', caption: '{{venue}} · {{date}}' },
    { type: 'quote', text: '愿我如星君如月，夜夜流光相皎洁', by: '—— 范成大' },
    { type: 'countdown', title: '距离山野之约' },
    { type: 'gallery', slots: [3, 4, 5], ratio: '1:1', cols: 3, caption: '一起走过的时光' },
    { type: 'timeline', kicker: 'OUR DAYS', title: '一路走来',
      items: [
        { time: '初见', title: '那年的春天', body: '在一次朋友聚会里，第一次听见彼此的名字。', slot: 6, ratio: '4:3' },
        { time: '同行', title: '走过很多路', body: '从一个人的周末，变成两个人的日常。', slot: 7, ratio: '4:3' },
        { time: '此刻', title: '我们把这一天交给您', body: '{{date}}，等您来。', slot: 8, ratio: '4:3' }
      ] },
    { type: 'schedule', kicker: 'SCHEDULE', title: '当日流程',
      items: [
        { time: '16:30', title: '宾客签到', place: '林间入口' },
        { time: '17:30', title: '仪式开始', place: '草坪主会场' },
        { time: '18:30', title: '晚宴开席', place: '森语厅' }
      ] },
    /* —— 上半页补内容（2026-11-05）：山野来信 / 出行与集合 / 山野须知 ——
       森系已有时间轴与流程，缺的是「邀请的语气」和「怎么到山里」；
       这两块补上，页面才从「一堆图」变成一封完整的信。 */
    { type: 'text', kicker: 'A LETTER', title: '山野来信',
      body: '我们在山里认识了彼此，\n也把婚礼选回了山里。\n\n不必盛装，带一件外套就好——\n午后风大，草地上会有点凉。\n\n{{date}}，等您来。' },
    { type: 'text', kicker: 'GETTING HERE', title: '出行与集合',
      body: '{{venue}} · {{address}}\n\n自驾：导航「{{venue}}」，山脚有停车坪\n接驳：11:00 起每 20 分钟一班，末班 11:50\n外地宾客可代订山下民宿' },
    { type: 'text', card: true, kicker: 'IN THE WOODS', title: '山野须知',
      body: '👟 草地松软，建议平底鞋\n🧥 山里昼夜温差大，带件外套\n🦟 傍晚有蚊虫，我们备好了驱蚊水\n🚭 林区严禁明火与吸烟' },
    { type: 'map' },
    { type: 'rsvp', mode: 'inline', kicker: 'R.S.V.P', title: '出席回执' },
    { type: 'comments', mode: 'inline', kicker: 'BLESSINGS', title: '宾客祝福' },
    { type: 'closing', text: '山野微风，期待与您相遇' }
  ]
});
