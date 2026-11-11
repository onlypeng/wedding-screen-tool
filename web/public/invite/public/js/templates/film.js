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
  // 胶片要「一格一格」的节奏：轻微倾斜上浮（像卡片被抽出来），封面缓慢拉近
  motion: { enter: 'tilt', cover: 'kenburns', text: 'lines' },
  // 胶片不加粒子：本身是暗调照片册，再飘东西就糊了
  ambient: { type: 'none' },
  sections: [
    { type: 'cover', slot: 1, kicker: 'A WEDDING FILM' },
    /*
      拼贴：1 张横幅主图 + 4 张竖图（2026-11-05 用户「拼贴更有变化」）。
      首图横跨两列做 16:9（选海边日落 —— 横向构图裁 16:9 损失最小），
      其余四张 4:5 两两成行。变化只发生在「列宽」，不跨行，
      所以每行内照片高度仍一致 —— 这是和早先 big/tall 错落的关键差别。
      槽位：7 是主图，2–5 是四张小图，1 留给封面（重复出现会很跳）。
    */
    { type: 'collage', kicker: 'FRAMES', title: '一些片段', layout: 'lead',
      items: [
        { slot: 7 }, { slot: 2 }, { slot: 3 },
        { slot: 4 }, { slot: 5 }
      ] },
    { type: 'text', kicker: 'SCENE 02', title: '导演的话',
      body: '人生这部片子里，\n{{groom}} 与 {{bride}} 想把最浪漫的一卷，\n留给 {{date}}，也留给您。' },
    { type: 'photo', slot: 6, ratio: '16:9', caption: 'MAIN FRAME · 正片预览' },
    // 轮播相册：手指横滑，不自动播放（自动翻会跟用户抢）
    { type: 'slides', kicker: 'REEL', title: '连拍', slots: [8, 9], ratio: '4:5' },
    { type: 'quote', text: '所有伟大的爱情，都值得一次隆重上映', by: '—— {{groom}} & {{bride}}' },
    { type: 'countdown', kicker: 'PREMIERE', title: '首映倒计时' },
    /* —— 上半页补内容（2026-11-05）：幕后 / 到达放映厅 / 放映须知 ——
       胶片这套的叙事本来就是「一部片子」，所以用 TAKE 编号把故事讲下去，
       交通和须知也换成电影语汇，免得和其它模板读起来一模一样。 */
    { type: 'timeline', kicker: 'BEHIND THE SCENES', title: '幕后',
      items: [
        { time: 'TAKE 01 · 相遇', title: '一场没有剧本的偶遇', body: '那年冬天，谁也没想到这会是一部长片的开场。', slot: 10, ratio: '4:3' },
        { time: 'TAKE 02 · 相知', title: '把日常拍成了长镜头', body: '一起做饭、一起赶末班车，琐碎被我们拍成了慢镜头。', slot: 11, ratio: '4:3' },
        { time: 'TAKE 03 · 决定', title: '这一卷，要请您来看', body: '{{date}}，我们把最重要的一场戏，留给在座的每一位。', slot: 12, ratio: '4:3' }
      ] },
    { type: 'text', kicker: 'GETTING TO THE THEATER', title: '到达放映厅',
      body: '{{venue}} · {{address}}\n\n自驾：导航酒店名，B2 免费停车\n地铁：2 号线云栖站 B 口，步行 6 分钟\n外地宾客可代订客房，请提前告知人数' },
    { type: 'text', card: true, kicker: 'SCREENING NOTES', title: '放映须知',
      body: '🕰 11:30 入场签到，12:08 准时开演\n👗 着装建议：深色系更有胶片质感\n📷 现场有摄影团队，欢迎入镜\n🚭 放映厅内请勿吸烟' },
    { type: 'map' },
    { type: 'rsvp', mode: 'floating', label: '出席登记', icon: '✉' },
    { type: 'comments', mode: 'floating', label: '送上祝福', icon: '♥' },
    { type: 'closing', text: 'FIN · 敬请出席' }
  ]
});
