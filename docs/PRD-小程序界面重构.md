# 婚礼现场互动微信小程序 · 界面重构 PRD

> 文档类型：产品定义方案（Product Definition / PRD）
> 版本：V1.0　|　作者：产品主理人　|　上游依据：团长传递的四项已拍板决策
> 交付对象：全栈研发师（实现依据）、质量测试官（用例与验收依据）、增长运营师（目标用户与指标依据）
> 代码影响：**本文为方案文档，不改动任何代码**

---

## 1. 背景

### 1.1 为什么做

WeddingShow 的宾客端小程序已具备完整的现场互动能力（抽奖、弹幕祝福、照片上墙、管理子页核销/禁言/推图），但界面长期停留在"功能能跑通、视觉没设计"的状态：

- `app.wxss` 仍是小程序模板残留的 `.container`（从未被任何页面使用），**全局没有设计系统**；
- 色值、尺寸普遍硬编码（`#dbf8fe` 天蓝底、`background-color:red` 的跳动爱心、`border:1px solid gold`、`font-family:monospace`），三个主页面卡片/按钮/间距互不统一；
- 弹幕页存在内联样式（`style="width:100rpx;height:100rpx;..."`、`style="margin-top:-10rpx"`），管理子页几乎是裸列表（`bulletManage.wxml` 5 行、`activityManage.wxml` 6 行），与主页面视觉割裂；
- 管理首页三个入口共用 TDesign 官方示例图 `example1.png`，是明显的"未完工"信号。

现场使用场景（婚礼/宴会，宾客扫码即参与、内容实时投到大屏）决定了界面的两个硬要求：**一是要耐看、配得上婚礼调性；二是要能配合大屏投影与现场灯光，字号与对比度必须够**。当前天蓝底 + 红色实心的视觉语言与"婚礼"场景严重不匹配。

### 1.2 依据（已拍板结论，不得私自变更）

| 决策项 | 结论 |
|---|---|
| 视觉方向 | **现代轻奢婚礼**：奶油白底 + 香槟金点缀 + 低饱和珊瑚强调色；大圆角卡片、柔和阴影、充足留白、细腻字重层级 |
| 范围 | **全部 7 个页面 + 全局设计 token** |
| 组件策略 | **TDesign 为主**（已集成 `tdesign-miniprogram`）+ 自定义 token |
| 深度 | **布局与信息层级一并优化**（WXML 结构可重排），但**交互路径与功能不变** |

**约束**：目标用户 = 婚礼/宴会现场宾客（主）+ 新人/司仪管理员（次）；平台形态 = 微信小程序单端。本次不涉及后端、大屏端、管理后台的改造。

---

## 2. 目标

### 2.1 业务目标

在**功能零变更**的前提下，把 7 个页面的视觉与信息层级统一到"现代轻奢婚礼"体系，使小程序在婚礼现场（含大屏投影）呈现得体、可读、易用。

### 2.2 北极星指标

**互动参与率** = 单场活动中，完成「参与抽奖」或「发送 ≥1 条弹幕」的**去重宾客数** ÷ 打开过小程序的**去重宾客数**。

- 目标值：**≥ 70%**，且**不低于重构前基线**（允许 ±3pp 波动）
- 统计口径：单场活动为粒度；分子取活动参与表与弹幕表的 openid 并集去重；分母取登录用户表中该场次新建的 openid 去重
- 数据来源：后端现有业务表（**本期不新增埋点**）

> 选它的理由：本次是纯视觉重构，唯一能证伪"改版改坏了"的指标就是核心互动闭环有没有掉。参与率同时覆盖抽奖与弹幕两条主路径，掉点即说明界面改出了可用性问题。

### 2.3 成功度量（配套指标）

| 指标 | 口径 | 数据来源 | 目标值 |
|---|---|---|---|
| M1 互动参与率（北极星） | 见 2.2 | 活动参与表 + 弹幕表 + 登录用户表 | ≥70%，不低于基线 |
| M2 视觉一致性 | 7 个页面 WXSS/WXML 中**硬编码色值残留数** | 静态扫描（正则匹配 `#xxx` / `rgb(` / `red` / `gold`） | **= 0**（豁免：accent 内联覆盖、TDesign 变量映射声明处） |
| M3 现场可读性 | 主行动文字 ≥36rpx、正文 ≥28rpx、正文与底色对比度 ≥4.5:1 | 逐页人工核对 + 对比度工具 | 100% 页面达标 |
| M4 核心路径步数 | 参与抽奖 / 发弹幕 / 核销 / 禁言 / 推送 各自的操作步数 | 用例走查 | 与重构前**完全一致**（参与 2 步、发弹幕 2 步、核销 2 步、禁言 2 步、推送 2 步） |
| M5 配置下发能力保持 | 修改服务端 `accent` 后小程序主色同步变化 | 人工回归 | 60s 内或下拉刷新后生效，且全部强调位同步 |
| M6 缺陷收敛 | P0 缺陷数 / P1 缺陷数 | 测试官用例 | 上线前 **P0 = 0**，P1 ≤ 3（且不影响主流程） |

---

## 3. 用户故事

| 编号 | 角色 | 故事 | 优先级 | 验收标准（可测量） |
|---|---|---|---|---|
| US-01 | 宾客 | 作为宾客，我打开小程序就能看懂这是一个婚礼活动，并知道离开奖还有多久 | P0 | 活动页首屏可见：品牌抬头、活动标题、倒计时；倒计时与服务端 `activityEndDate` 误差 ≤3s；三者在 375pt 宽设备上不裁切、不重叠 |
| US-02 | 宾客 | 作为宾客，我能一键参与抽奖，并立刻知道自己参与成功 | P0 | 点击「参与」后 ≤2s 内出现 toast「参与成功~」并弹出结果弹窗；参与态文案切换为 `act.joinedText`；重复点击不产生第二次请求（busy 置灰） |
| US-03 | 宾客 | 作为宾客，开奖后我能立刻看到自己中没中奖、中了什么、编号是多少 | P0 | 开奖后 ≤15s 自动弹出结果弹窗；中奖显示 `winText` + 奖品名 + 中奖编号 `openid`；未中奖显示 `loseText`；未参与显示 `missedText` |
| US-04 | 宾客 | 作为宾客，我能发一条祝福并看到它出现在列表里 | P0 | 发送成功后 ≤2s toast「发送成功」，输入框清空，列表首条为刚发送内容；空内容/超 60 字/2s 内重复点均有明确 toast 拦截 |
| US-05 | 宾客 | 作为宾客，弹幕被司仪临时关闭时，我能知道为什么发不了 | P1 | 输入区隐藏，页面顶部出现 warning 横幅显示服务端 `offText`；开关恢复后 ≤15s 横幅消失、输入区回来 |
| US-06 | 宾客 | 作为宾客，我能上传头像和昵称，让大屏上显示我的名字 | P0 | `chooseAvatar` + `nickname` 输入可用；保存成功 toast「已保存」；昵称与头像在下一次进入「我的」时仍存在（服务端为准） |
| US-07 | 宾客 | 作为宾客，网络不好时我知道发生了什么，而不是面对一片空白 | P1 | 活动页加载失败显示可点重试横幅；点击后重新请求；连续 3 次失败仍保留横幅不消失 |
| US-08 | 管理员 | 作为司仪，我能用密码登录管理中心 | P0 | 未登录点「管理中心」弹密码框；密码正确跳 `/pages/manage/manage`；错误/未配置/网络失败均有 toast 且**停留在弹窗、密码保留** |
| US-09 | 管理员 | 作为司仪，我能查中奖名单并核销 | P0 | 列表展示奖品名×数量、用户名、openid；可按 openid 搜索（前端过滤）；切换核销开关调 `setGetInfo`，成功后该行显示「已核销」金标 |
| US-10 | 管理员 | 作为司仪，我能禁言发不当内容的用户 | P0 | 列表展示弹幕正文、时间；切换开关调 `banUserByBulletId`；失败 toast `res.msg`；成功后该行显示「禁言中」标 |
| US-11 | 管理员 | 作为司仪，我能把照片推送到大屏轮播 | P1 | 选择图片后可点「确认推送」；推送中按钮 loading 禁点；成功后 toast；宾客端轮播 ≤60s 内可见新图 |
| US-12 | 运营/新人 | 作为运营，我在后台改强调色与文案，小程序不用发版就能跟着变 | P0 | 改 `mini.activity.accent` 后，活动页标题、参与按钮、结果弹窗主色同步变化；改 `joinText` 后按钮文案同步（含逐字动效自适应字数） |

---

## 4. 功能清单

| 编号 | 功能 | 描述 | 优先级 | 所属端/页 | 关联故事 | 判定理由 |
|---|---|---|---|---|---|---|
| F-01 | 全局设计 token 体系 | 在 `app.wxss` 的 `page{}` 上定义色/圆角/间距/阴影/字号 token，全站引用 | P0 | 全局 | US-01~12 | 没有它"统一视觉"这个核心价值不成立，所有页面无法收敛 |
| F-02 | TDesign 主题变量映射 | 覆盖 `--td-brand-color` / `--td-error-color-*` / `--td-bg-color-*` / `--td-cell-*` 等映射到自有 token，**不改任何组件属性** | P0 | 全局 | US-01~12 | 不映射则 TDesign 蓝/红与婚礼色板直接打架，且现有 `theme="danger"` 无法不动 |
| F-03 | 服务端 accent 覆盖通道 | 页面根节点注入 `--wb-accent`（及派生色阶），保证服务端下发的强调色能覆盖设计系统默认值 | P0 | 全局/活动页/弹幕页 | US-12 | 属于"已存在能力不得丢失"，丢失即线上功能回退 |
| F-04 | 卡片组件规范 | 标准卡片 + gold/glass/subtle 三种变体 | P0 | 全局 | US-01/04/09/10 | 卡片是本次所有页面的容器骨架，缺了信息层级无从谈起 |
| F-05 | 按钮组件规范 | 主按钮/次级按钮/文字链的规格与按压、禁用、loading 态 | P0 | 全局 | US-02/04/06/08/11 | 主按钮承载全部核心动作，缺了核心闭环视觉不成立 |
| F-06 | 列表单元规范 | 头像+主行+次行+元信息行+操作区的统一结构 | P0 | 全局 | US-04/09/10 | 弹幕列表与两个管理列表是三处核心内容区 |
| F-07 | 状态组件规范 | 空态/加载中/错误态/禁用态/成功反馈的统一视觉 | P1 | 全局 | US-05/07 | 缺失时闭环仍可走通，只影响"看得懂"，故非 P0 |
| F-08 | 弹窗组件规范 | 遮罩、容器、头部弧顶、内容、底部按钮、关闭 | P0 | 全局 | US-02/03/08 | 开奖结果弹窗是抽奖闭环的终点，缺了核心价值不成立 |
| F-09 | 提示横幅规范 | info/warning/danger 三种横幅 | P1 | 全局 | US-05/07 | 同 F-07 |
| F-10 | 页面底色与导航栏统一 | `app.json` window、各页 `navigationBarBackgroundColor` 改奶油白/香槟金 | P1 | 全局 | US-01 | 不改会与主视觉割裂，但闭环不受影响 |
| F-11 | tabBar 配色与图标统一 | `selectedColor` 改珊瑚/香槟金，`backgroundColor` 改奶油白，图标换轻奢线性双态 | P1 | 全局 | US-01 | 同上；且 tabBar 为静态配置，无法被 accent 动态覆盖（见风险 R-2） |
| F-12 | 现有动效保留与参数收敛 | 保留心跳/逐字跳动/标题缩放/彩色文字，收敛幅度与配色 | P0 | 全局/活动页/弹幕页 | US-02/04 | 红色实心爱心 `background-color:red` + 彩虹闪烁文字与轻奢方向正面冲突，不收敛则改版失败 |
| F-13 | 活动页信息层级与布局重排 | 由三段 `position:fixed` 硬编码改 scroll 容器 + 6 层信息层级 | P0 | pages/activity | US-01/02/03 | 活动页是首屏与核心闭环所在 |
| F-14 | 活动页开奖结果弹窗重构 | 红色渐变弧顶改 accent→香槟金渐变，规范内容区与按钮 | P0 | pages/activity | US-03 | 开奖是全场高潮点，视觉最不能被放过 |
| F-15 | 活动页错误重试/禁用态 | 现有 `errorTip` 与 `.is-busy` 换 token 化视觉 | P1 | pages/activity | US-07 | 已有功能，仅换皮 |
| F-16 | 弹幕页整体布局重排 | 去 `margin-top:430rpx` 硬编码补丁，改正常文档流 + 固定底输入栏 | P0 | pages/bullet | US-04/05 | 弹幕页是第二大主场景，且当前布局在有/无轮播间靠补丁切换 |
| F-17 | 弹幕列表单元规范化 | 去内联样式与 `margin-top:-10rpx` 负边距，头像/正文/昵称时间分层 | P0 | pages/bullet | US-04 | 内联样式是本次"硬编码"痛点的代表项 |
| F-18 | 弹幕空态/加载更多/关闭横幅 | 空态图文、`没有更多啦~`、warning 横幅 token 化 | P1 | pages/bullet | US-05 | 换皮 + 空态补全 |
| F-19 | 我的页资料区重构 | 定高 `topBox` 改卡片；头像/昵称/提示/保存按钮按层级重排 | P0 | pages/mine | US-06 | 三个 tab 之一，且是管理入口唯一宿主 |
| F-20 | 我的页管理入口与密码弹窗重构 | 300rpx 天蓝方块改列表单元；弹窗定宽定高改 token 化 | P1 | pages/mine | US-08 | 已有功能，仅换皮 |
| F-21 | 管理首页导航卡重构 | 替换 TDesign 示例图，改本地金色线性图标 + 页头 | P0 | pages/manage | US-08 | 示例图是"未完工"强信号，且是管理闭环唯一入口 |
| F-22 | 中奖名单页规范化 | 裸列表 → 统计条 + 搜索 + 卡片列表 + 核销态 + 四态 | P0 | pages/mine/activityManage | US-09 | 6 行裸列表是本次最严重的视觉债，且与主页面割裂 |
| F-23 | 弹幕管理页规范化 | 5 行裸列表 → 统计条 + 卡片列表 + 禁言态 + 四态 | P0 | pages/mine/bulletManage | US-10 | 同 F-22 |
| F-24 | 照片管理页重构 | 上传区卡片化 + 已选计数 + 底部操作条 + 空态 | P1 | pages/mine/imageManage | US-11 | 已有功能，仅换皮 |
| F-25 | 图标与配图资源重绘 | `img/` 换轻奢线性金线图标，空态插画绘制 | P2 | 全局 | — | V1.0 用 TDesign 图标 + 文案即可，推迟无伤 |
| F-26 | 页面入场微动效 | 卡片渐次浮现、弹窗弹性入场 | P2 | 全局 | — | 锦上添花 |
| F-27 | 大屏高对比模式 | 现场强光/暗场下的对比度切换 | P2 | 全局 | — | 需真实场地验证后再定 |
| F-28 | 品牌抬头在管理子页复用 | 管理子页顶部显示新人名 + 日期，防止司仪走错场次 | P2 | 管理子页 | — | 效率优化类，推迟无伤 |

**优先级统计**：P0 = 16 项（57.1%）、P1 = 8 项（28.6%）、P2 = 4 项（14.3%）——**P0 占比 ≤60%，无全 P0**。

---

## 5. 流程图说明

### 流程 A：宾客参与抽奖（核心闭环 A）

```
[扫码/分享进入] → 默认落在「活动」tab
   ↓ onLoad
   ├─ applyConfig()（先渲染缓存/内置配置，慢网不白屏）
   ├─ loadSiteConfig()
   │    └─ 异常A1 配置拉取失败 → 静默回落内置 FALLBACK，页面照常渲染（不弹错）
   └─ loadActivity()
        ├─ 异常A2 请求失败/非200 → 底部 errorTip 横幅「网络不太给力，点此重试」
        │                          → 点 retry() → 重回 loadActivity()
        └─ 成功 → whenTokenReady()
                   └─ 异常A3 Token 未就绪 → 页面先渲染，状态区留空，就绪后自动 getStatus
   ↓ 宾客点「参与」
   ├─ 异常A4 busy=true → 按钮置灰禁点（防连点重复提交）
   ├─ 异常A5 未填昵称 → showModal「留个名字吧」
   │      ├─ 确认「去填写」→ switchTab 到「我的」（路径不变）
   │      └─ 取消「直接参与」→ 继续 joinActivityApi()
   ├─ 异常A6 网络失败 → toast「网络异常，参与失败」→ 停留，可再点
   └─ 异常A7 业务失败 → toast res.msg → 停留，可再点
   ↓ 成功
toast「参与成功~」 → getStatus(silent, openPopup=true) → 弹出结果弹窗
   ↓ 点「好的」→ onClose() → 关闭，页面停在已参与态
   ↓ 已参与未开奖：每 15s 静默轮询 → 开奖后自动弹窗
   ↓ 异常A8 倒计时归零但服务端未开奖 → finishActivity() 仍去问一次真实状态，拿到才弹
[出口] 中奖 → 弹窗展示 winText + 奖品名 + 中奖编号，宾客凭编号现场核销
       未中奖 → 弹窗展示 loseText，流程结束
       未参与 → 弹窗展示 missedText，流程结束
```

### 流程 B：宾客发送弹幕祝福（核心闭环 B）

```
[进入「弹幕」tab] → onLoad: applyConfig() + apiSwiper()
   ├─ 异常B1 轮播拉取失败 → 静默留空（不阻断发弹幕）
   └─ onShow 起每 15s 轮询 /config/screen-state
        ├─ 异常B2 拉取失败 → 维持现状，**不隐藏正在打字的输入框**
        └─ 异常B3 总开关或现场开关任一关闭 → 输入区隐藏 + 顶部 warning 横幅（offText）
   ↓ 输入文案 → 点「发送」
   ├─ 异常B4 inputEnabled=false → toast offText
   ├─ 异常B5 2s 内重复点 → toast「发得太快啦，歇一下~」
   ├─ 异常B6 空内容 → toast「内容不能为空」
   ├─ 异常B7 超 60 字 → toast「最多 60 字」
   ├─ 异常B8 未填昵称 → showModal（确认→switchTab「我的」；取消→直接发送）
   ├─ 异常B9 网络失败 → toast「网络异常，发送失败」，**输入内容保留不清空**
   └─ 异常B10 业务失败 → toast res.msg，内容保留
   ↓ 成功
toast「发送成功」→ 清空输入 → 刷新第 1 页列表
[出口] 新弹幕出现在列表头部，并实时推送到大屏
```

### 流程 C：管理员登录与管理操作（核心闭环 C）

```
[「我的」页 → 点「管理中心」]
   ├─ C1 已有 ADMIN token → navigateTo /pages/manage/manage（路径不变）
   └─ C2 无 token → 弹出密码弹窗
        ├─ 异常C3 空密码 → toast「请输入密码」→ 停留弹窗
        ├─ 异常C4 密码错误/未配置 → toast res.msg → 停留弹窗，**已输入密码保留**
        └─ 异常C5 网络失败 → toast「网络异常，请重试」→ 停留弹窗
   ↓ 验证成功 → 关闭弹窗 → navigateTo /pages/manage/manage
   ↓ 点任一入口 → t-grid-item url 跳转（三个 url 完全不变）
   ├─ 异常C6 ADMIN token 过期 → 子页接口非 200 → 错误态横幅 + 重试
   │      └─ 重试仍失败 → 提示「请回到「我的」重新登录」（文字提示，不自动跳转）
   ↓ C-1 中奖名单页：搜索（前端按 openid 过滤）→ 切核销开关 → setGetInfo
   │      └─ 异常C7 请求失败 → toast + 开关 UI 回滚原状态（新增，见边界清单"允许新增#3"）
   ↓ C-2 弹幕管理页：切禁言开关 → banUserByBulletId
   │      └─ 异常C8 res.code≠200 → toast error + 开关 UI 回滚（同 C7）
   ↓ C-3 照片管理页：选图 → 点「确认推送」→ sendImgsToDisplay
          ├─ 异常C9 未选图 → 按钮禁用（灰区，需团长确认，见风险 R-5）
          └─ 异常C10 推送失败 → toast（沿用现状）
[出口] 返回管理首页 / 「我的」页可「退出管理登录」（clearAdminToken）
```

### 流程 D：强调色与文案下发生效（能力保持流程）

```
[运营在配置中心改 mini.activity.accent / 文案]
   ↓ 后端 /config/public 返回
   ↓ siteConfig.normalize() 归一化
        └─ 异常D1 accent 为空串 / 非法 → 回落到内置默认（现状 #f2786d，见风险 R-1）
   ↓ 页面根节点注入 --wb-accent（及 accent-soft / accent-deep 派生色阶）
        └─ 异常D2 部分基础库/Skyline 下 CSS 变量不继承 → 降级：关键强调位保留 style="color:{{accent}}" 内联
   ↓ 所有 var(--wb-accent) 处同步生效
[出口] 60s 缓存过期或下拉刷新后全站同步；改文案时逐字动效按字数自适应（无需改 CSS）
```

---

## 6. 数据需求

### 6.1 核心数据实体（沿用现有，**不新增、不改字段**）

| 实体 | 关键字段 | 在界面中的用途 |
|---|---|---|
| `SiteConfig.mini.activity` | title / joinText / joinedText / winText / loseText / okText / missedText / **accent** / bgImage / showPrizeList | 活动页全部文案与强调色、背景图 |
| `SiteConfig.mini.bullet` | placeholder / sendText / emptyText / offText / **accent** / showSwiper | 弹幕页全部文案与强调色、轮播开关 |
| `SiteConfig.brand` | groom / bride / weddingDate / dateShort / place / address / contact / title | 品牌抬头、导航栏标题 |
| `SiteConfig.features` | sendBullet | 弹幕总开关 |
| `Activity` | activityEndDate / activityDesc / prizeList[{prizeName, count}] | 倒计时、活动说明、奖品列表 |
| `Bullet` | id / uid / text / date / avatarUrl / nickName / isUserBan | 弹幕列表与禁言态 |
| `Winner` | prizeName / prizeNum / userName / openid / avatarUrl / isGet | 中奖名单与核销态 |
| `Image` | id / url / screenEnabled | 轮播图与照片推送 |

### 6.2 埋点与指标映射（本期不新增埋点）

| 事件名 | 触发时机 | 属性 | 对应指标 | 是否本期新增 |
|---|---|---|---|---|
| `activity_join_success` | 参与抽奖接口返回 200 | openid、activityCode | M1 互动参与率 | 否（取后端活动参与表） |
| `bullet_send_success` | 发送弹幕接口返回 200 | openid、textLength | M1 互动参与率 | 否（取后端弹幕表） |
| `manage_op_result` | 核销/禁言/推送接口返回 | op(verify/ban/push)、ok | M6 缺陷收敛 | 否（取接口返回码） |
| `bullet_send_click` | 点击发送按钮 | page、hasNickName、textLength | 弹幕发送成功率 | **V1.1 可选** |
| `activity_join_click` | 点击参与按钮 | page、hasNickName | 参与转化 | **V1.1 可选** |

---

## 7. 验收标准

### 7.1 逐功能验收（正常 + 异常，可测量）

| 编号 | 验收标准 |
|---|---|
| F-01 | ① `app.wxss` 中 `page{}` 定义 ≥45 个 `--wb-*` 变量；② 7 个页面 WXSS 中硬编码色值残留 = 0（豁免 accent 内联与 `--td-*` 映射声明处）；③ 模板残留 `.container` 已删除；④ 随机抽取 20 处样式声明，19 处以上引用 token |
| F-02 | ① 覆盖 `--td-brand-color` / `--td-error-color*` / `--td-bg-color-*` / `--td-cell-*` / `--td-button-*` / `--td-grid-item-*` / `--td-input-*` / `--td-switch-*`（如存在）≥8 个变量组；② 现有 3 处 `theme="danger"`、1 处 `theme="primary"` 属性**一个都没改**；③ TDesign 组件渲染色与 token 色板差值 ΔE ≤ 5 |
| F-03 | ① 服务端下发 `accent=#E08A76` 时，活动页标题、参与按钮、结果弹窗主色、弹幕页强调位 **4 处全部同步**为该色（取色比对 ΔE ≤ 5）；② 下发 `#3A7D8C`（冷色）时同样 4 处同步（验证不写死）；③ 冷启动、下拉刷新、60s 缓存过期三种路径均能生效；④ 基础库 2.20 / 3.0 各测一遍，变量不继承时有内联降级且不出现透明文字 |
| F-04 | ① 三种变体（standard/gold/glass）在活动页、弹幕页、管理子页各出现 ≥1 次；② 卡片圆角实测 = 32rpx；③ 卡片内**无** `overflow-y:scroll` 内嵌滚动（活动页说明区除外，其为既有可滚动区） |
| F-05 | ① 主按钮高 96rpx、圆角 pill、渐变 accent→accent-deep；② 禁用态底色 = `--wb-bg-sunken`、文字 = `--wb-text-4`、`pointer-events:none`；③ loading 态下点击不触发第二次请求（抓包验证请求数 = 1）；④ 按压态 120ms 过渡可感知 |
| F-06 | ① 弹幕列表、中奖名单、弹幕管理三处列表单元结构一致（头像 88/72rpx + 主行 + 次行 + 元信息行 + 操作区）；② 单元最小高 ≥128rpx；③ 无 `margin-top` 负值 |
| F-07 | ① 空态：列表为空时 7 个页面中 6 个（活动页无列表）显示图文空态，不出现纯空白；② 加载中：首屏 loading 出现且 ≤200ms 内可见；③ 错误态：断网时活动页显示可点重试横幅，点击后请求数 +1；④ 禁用：busy/saving/pushing 三处按钮点击无请求发出 |
| F-08 | ① 弹窗容器宽 = 560rpx 或屏宽 80% 取小；② 圆角 40rpx；③ 关闭按钮在弹窗内右上角可视（不溢出容器）；④ 活动页结果弹窗 4 个分支（已参与/中奖/未中奖/未参与）各自渲染正确文案 |
| F-09 | ① warning 横幅底色 = `#FBF1DC`、文字 = `#8A6D3B`；② 弹幕关闭时横幅出现，恢复后 ≤15s 消失；③ 横幅不遮挡列表首条 |
| F-10 | ① `app.json` window 与 7 个页面 json 的 `navigationBarBackgroundColor` 全部统一为奶油白系；② 活动页 `navigationStyle:custom` **保持不变** |
| F-11 | ① tabBar `selectedColor` 与 accent 同色系（ΔE ≤ 10）；② 图标三态（普通/选中）在真机上无锯齿；③ tabBar 三项顺序与页面路径**不变** |
| F-12 | ① 心跳、逐字跳动、标题缩放、彩色文字**四项动效均仍存在**（录屏逐项核对）；② 跳动爱心不再使用纯 `red`，改用 accent 渐变；③ 心跳 scale 幅度 ≤0.96~1；④ 彩色文字改为静态低饱和渐变（accent→accent-deep），**无** `zoom` 抖动；⑤ 改 `joinText` 字数后逐字动效自适应，无需改 CSS |
| F-13 | ① 活动页在 iPhone SE(375×667) 与 iPhone 14 Pro Max(430×932) 上均无裁切、无重叠、无横向滚动；② 页面无 `position:fixed` 三段式硬编码；③ 信息层级自上而下为：品牌抬头 → 标题 → 倒计时 → 主行动 → 说明/奖品；④ `page{overflow:hidden}` 已移除 |
| F-14 | ① 结果弹窗头部渐变 `accent → 金`；② 「温馨提示」字号 ≥40rpx 且为白色；③ 中奖分支显示「中奖编号：xxx」且编号与 `userInfo.openid` 一致；④ 角饰图不再使用 `-40rpx` 负偏移硬怼 |
| F-15 | ① 断网时 errorTip 横幅显示且可点；② 点击后请求数 +1；③ busy 期间点击无请求 |
| F-16 | ① 有轮播/无轮播两种情况下，列表首条距导航栏距离差 ≤40rpx（不再有 430rpx 空白）；② 底部输入栏固定且不被键盘遮挡（`cursor-spacing` 保留）；③ 页面底色 = `--wb-bg-page` 奶油白 |
| F-17 | ① 弹幕单元 WXML 中内联 `style` 数量 = 0；② 头像 88rpx 圆形；③ 昵称与时间在同一行且不与正文重叠；④ 正文最多 2 行截断 |
| F-18 | ① 列表为空时空态显示 `cfg.emptyText`；② 触底加载显示「加载中…」，无更多显示「没有更多啦~」；③ 横幅文案取自服务端 `offText` |
| F-19 | ① 资料区为卡片，无定高 400rpx；② 头像 144rpx + 金色描边；③ 保存按钮文案随 `hasProfile` 切换（更新资料/保存资料）不变 |
| F-20 | ① 管理入口为列表单元（非 300rpx 方块）；② 密码弹窗宽度自适应且 padding ≥40rpx；③ 关闭按钮 z-index ≤ 9999 且可点 |
| F-21 | ① 三个入口图**不再**是 `tdesign.gtimg.com` 示例图；② 三项标题/描述/url 与现状逐字一致；③ 图标本地资源且金色系 |
| F-22 | ① 搜索框、列表卡片、核销开关三项齐全；② 搜索 openid 前缀能过滤出正确结果（与现状逻辑一致）；③ 已核销行显示金标 + 降饱和；④ 空列表/搜索无结果/加载中/加载失败四态齐备；⑤ **抓包验证未新增任何请求** |
| F-23 | ① 列表展示正文 + 时间 + 禁言开关；② 禁言成功 toast + 行变 danger 态；③ 四态齐备；④ **抓包验证未新增任何请求** |
| F-24 | ① 上传区卡片化；② 「已选 N 张」计数与 `originFiles.length` 一致；③ 推送按钮 loading 期间点击无第二次请求；④ `gridConfig` 与 `media-type` 逻辑不变 |
| F-25~28 | 不在 V1.0 验收范围（见负向清单） |

### 7.2 整体验收口径

1. **核心流程全通过**：流程 A/B/C/D 的所有正常路径 + 全部列出的异常分支（A1~A8、B1~B10、C1~C10、D1~D2）用例 100% 通过；
2. **P0 缺陷为零**：上线前 P0 缺陷数 = 0；P1 缺陷 ≤ 3 且不影响主流程；
3. **功能零变更**：第 8 章"不得改动"清单逐条比对，`git diff` 中 `utils/**` 目录除新增 `theme.ts` 外**无改动**；
4. **视觉一致性**：M2 硬编码残留 = 0。

### 7.3 负向清单（**不在本期范围**）

| 不做的事 | 理由 |
|---|---|
| 改任何接口路径/入参/出参 | 功能不变的硬约束 |
| 新增埋点 | M1 可由现有业务表统计，不为视觉重构增加研发面 |
| 骨架屏 | 现场网络可控，V1.2+ 再评估 |
| 深色模式 | 婚礼场景以明亮为主，F-27 高对比模式已覆盖暗场诉求 |
| 弹幕管理页加搜索 | 新增交互，属功能变更，放 V1.1 评估 |
| 中奖名单 openid 一键复制 | 新增交互，V1.2+ |
| 活动说明"展开/收起" | 新增交互，V1.0 保持可滚动 |
| 大屏端（web）视觉改造 | 选型范围不含，V1.2 讨论 token 外溢 |
| 后端管理台改造 | 不在本次交付 |
| 修改 `siteConfig` 的 accent 兜底默认值 | 涉及与后端默认值对齐，见风险 R-1，**默认不改** |

---

## 8. 视觉设计体系

### 8.1 色彩

**中性（奶油白底座）**

| 名称 | HEX | 用途 |
|---|---|---|
| 页面底 | `#FBF7F2` | 全站页面底色（活动页除外，其为图片铺满） |
| 卡片面 | `#FFFFFF` | 卡片、列表单元、弹窗、底部栏 |
| 次级面 | `#F6F0E8` | 搜索框底、输入区底、分组条、标签底 |
| 凹陷面 | `#EFE7DC` | 禁用底、分隔块 |
| 弹窗遮罩 | `rgba(46,42,38,0.45)` | popup 遮罩 |
| 图片渐隐罩 | `linear-gradient(180deg, rgba(46,42,38,0) 0%, rgba(46,42,38,0.55) 100%)` | 活动页叠在背景图上的文字可读性保障 |

**文本**

| 名称 | HEX | 用途 |
|---|---|---|
| 一级 | `#2E2A26` | 页标题、卡片主行、按钮文字（深棕黑，比纯黑柔和） |
| 二级 | `#6B6259` | 正文、列表描述 |
| 三级 | `#9C9186` | 时间、辅助说明、占位符 |
| 四级 | `#C3BAAF` | 禁用文字 |
| 反色 | `#FFFFFF` | 深底/图片上的文字 |
| 金色文字 | `#A98243` | 小标题强调、统计数字、金色标签 |

**香槟金（点缀与结构，不随 accent 变化）**

| 名称 | HEX | 用途 |
|---|---|---|
| 金-1 | `#F3E7D2` | 最浅：卡片顶部渐变、标签底、图标圆底 |
| 金-2 | `#E2CBA4` | 浅金：分割线、描边、空态图标 |
| 金-3 | `#C9A063` | 主金：图标、描边强调、渐变末端 |
| 金-4 | `#A98243` | 深金：金色文字、按压态 |
| 金线 | `rgba(201,160,99,0.35)` | 1rpx 描边/分割线 |

**珊瑚（强调色，可被服务端覆盖）**

| 名称 | HEX | 用途 |
|---|---|---|
| accent | `#E08A76` | **主强调色**；运行时由 `mini.activity.accent` / `mini.bullet.accent` 覆盖 |
| accent-soft | `#F4CFC4` | 渐变末端、强调标签底（由 accent 派生） |
| accent-deep | `#C4694F` | 渐变起点深端、按压态（由 accent 派生） |
| accent-weak | `rgba(224,138,118,0.12)` | 弱底：徽标底、选中底 |
| accent-ring | `rgba(224,138,118,0.35)` | 光环：心跳爱心 glow、聚焦态 |

**语义色**

| 名称 | HEX | 用途 |
|---|---|---|
| success | `#6B9E78` / 底 `#EAF3EC` | 成功（低饱和婚礼绿） |
| warning | `#8A6D3B` / 底 `#FBF1DC` | 弹幕关闭横幅 |
| danger | `#C96A55` / 底 `#FBE9E5` | 禁言、登录失败、错误态 |
| info | `#8E9AA6` | 中性信息 |

### 8.2 圆角 / 间距 / 阴影 / 字号

| 类别 | 规格 |
|---|---|
| 圆角 | xs 8rpx（tag）· sm 16rpx（输入框/小标签）· md 24rpx（按钮/单元）· lg 32rpx（卡片）· xl 40rpx（大卡/弹窗）· pill 999rpx · avatar 50% |
| 间距 | 8 / 16 / 24 / 32 / 40 / 48 / 64 / 80rpx（4rpx 基准）；页面左右安全边距 32rpx；卡片间距 24rpx |
| 阴影 | sm `0 2rpx 8rpx rgba(46,42,38,.05)`（列表单元）· md `0 8rpx 24rpx rgba(46,42,38,.07)`（卡片/底栏）· lg `0 16rpx 48rpx rgba(46,42,38,.12)`（弹窗）· gold `0 8rpx 24rpx rgba(201,160,99,.18)` · accent `0 8rpx 32rpx var(--wb-accent-ring)` |
| 字号 | hero 72rpx/800（倒计时）· h1 44rpx/700（页主标题/弹窗主文案）· h2 36rpx/600（组标题/行动文案）· h3 32rpx/600（列表主行）· callout 30rpx/500（弹幕正文/按钮）· body 28rpx/400（正文）· caption 24rpx/400（时间/辅助）· tag 22rpx/500（徽标） |
| 行高 | tight 1.25（标题）· normal 1.5（正文）· loose 1.7（活动说明） |

### 8.3 配图与图标风格

- **图标**：TDesign 内置图标库为主，统一 1.5 描边线性风格；尺寸三档——行内 32rpx、卡内 48rpx、空态 96rpx；色值默认 `--wb-gold-3`，强调位用 `var(--wb-accent)`
- **空态插画**：V1.0 用 TDesign 图标（96rpx，`--wb-gold-2`）+ 文案；线稿插画属 F-25（P2）
- **照片**：`mode="aspectFill"`、圆角 `--wb-radius-md`、**无描边**；轮播图左右内缩 32rpx（不再 full-bleed）、底部收口圆角、指示点用金色
- **头像**：圆形，1rpx `--wb-gold-line` 描边；缺省图用 `img/valentine_011-hearts-love-affection-like.png`（不动现有资源）
- **背景图**：活动页 full-bleed + 顶部/底部双向渐隐罩
- **tabBar 图标**：现状为单色 png，F-11 换轻奢线性双态图标（P1）

---

## 9. 全局设计 token 清单（可直接落成 WXSS 变量）

> 约定：全部定义在 `app.wxss` 的 `page { ... }` 内，全站继承；组件内通过 `var(--wb-*)` 引用。
> 强调色三兄弟（`--wb-accent*`）由页面根节点 `style` 内联覆盖，实现服务端下发优先。

| 变量名 | 值 | 用途 |
|---|---|---|
| `--wb-bg-page` | `#FBF7F2` | 页面底色 |
| `--wb-bg-card` | `#FFFFFF` | 卡片/单元/弹窗/底栏 |
| `--wb-bg-subtle` | `#F6F0E8` | 搜索框底、输入区底、分组条 |
| `--wb-bg-sunken` | `#EFE7DC` | 禁用底、分隔块 |
| `--wb-bg-mask` | `rgba(46,42,38,.45)` | 弹窗遮罩 |
| `--wb-bg-scrim` | `linear-gradient(180deg,rgba(46,42,38,0) 0%,rgba(46,42,38,.55) 100%)` | 活动页叠图渐隐罩 |
| `--wb-text-1` | `#2E2A26` | 一级文字 |
| `--wb-text-2` | `#6B6259` | 二级文字 |
| `--wb-text-3` | `#9C9186` | 三级文字 |
| `--wb-text-4` | `#C3BAAF` | 禁用文字 |
| `--wb-text-inverse` | `#FFFFFF` | 反色文字 |
| `--wb-text-gold` | `#A98243` | 金色文字 |
| `--wb-gold-1` | `#F3E7D2` | 最浅金（标签底、图标圆底） |
| `--wb-gold-2` | `#E2CBA4` | 浅金（描边、空态图标） |
| `--wb-gold-3` | `#C9A063` | 主金（图标、渐变末端） |
| `--wb-gold-4` | `#A98243` | 深金（金色文字深态、按压） |
| `--wb-gold-line` | `rgba(201,160,99,.35)` | 1rpx 金线 |
| `--wb-accent` | `#E08A76` | **主强调色（可被服务端覆盖）** |
| `--wb-accent-soft` | `#F4CFC4` | 强调浅（渐变末端、标签底） |
| `--wb-accent-deep` | `#C4694F` | 强调深（渐变深端、按压） |
| `--wb-accent-weak` | `rgba(224,138,118,.12)` | 强调弱底 |
| `--wb-accent-ring` | `rgba(224,138,118,.35)` | 强调光环 |
| `--wb-success` | `#6B9E78` | 成功 |
| `--wb-success-bg` | `#EAF3EC` | 成功底 |
| `--wb-warning` | `#8A6D3B` | 警告 |
| `--wb-warning-bg` | `#FBF1DC` | 警告底 |
| `--wb-danger` | `#C96A55` | 危险/错误 |
| `--wb-danger-bg` | `#FBE9E5` | 危险底 |
| `--wb-info` | `#8E9AA6` | 信息 |
| `--wb-radius-xs` | `8rpx` | tag / 徽标 |
| `--wb-radius-sm` | `16rpx` | 输入框 / 小标签 |
| `--wb-radius-md` | `24rpx` | 按钮 / 列表单元 |
| `--wb-radius-lg` | `32rpx` | 卡片 |
| `--wb-radius-xl` | `40rpx` | 大卡片 / 弹窗 |
| `--wb-radius-pill` | `999rpx` | 药丸按钮 / 标签 |
| `--wb-radius-avatar` | `50%` | 头像 |
| `--wb-space-1` | `8rpx` | — |
| `--wb-space-2` | `16rpx` | — |
| `--wb-space-3` | `24rpx` | — |
| `--wb-space-4` | `32rpx` | — |
| `--wb-space-5` | `40rpx` | — |
| `--wb-space-6` | `48rpx` | — |
| `--wb-space-8` | `64rpx` | — |
| `--wb-space-10` | `80rpx` | — |
| `--wb-gutter` | `32rpx` | 页面左右安全边距 |
| `--wb-gap-card` | `24rpx` | 卡片间距 |
| `--wb-shadow-sm` | `0 2rpx 8rpx rgba(46,42,38,.05)` | 列表单元 |
| `--wb-shadow-md` | `0 8rpx 24rpx rgba(46,42,38,.07)` | 卡片 / 底部栏 |
| `--wb-shadow-lg` | `0 16rpx 48rpx rgba(46,42,38,.12)` | 弹窗 |
| `--wb-shadow-gold` | `0 8rpx 24rpx rgba(201,160,99,.18)` | 金色强调卡 |
| `--wb-shadow-accent` | `0 8rpx 32rpx var(--wb-accent-ring)` | 主按钮 / 心跳爱心 |
| `--wb-font-hero` | `72rpx` | 倒计时数字 |
| `--wb-font-h1` | `44rpx` | 页主标题 / 弹窗主文案 |
| `--wb-font-h2` | `36rpx` | 组标题 / 行动文案 |
| `--wb-font-h3` | `32rpx` | 列表主行 |
| `--wb-font-callout` | `30rpx` | 弹幕正文 / 按钮 |
| `--wb-font-body` | `28rpx` | 正文 |
| `--wb-font-caption` | `24rpx` | 时间 / 辅助 |
| `--wb-font-tag` | `22rpx` | 徽标 |
| `--wb-weight-bold` | `700` | 标题 |
| `--wb-weight-semibold` | `600` | 组标题 |
| `--wb-weight-medium` | `500` | 强调正文 |
| `--wb-weight-regular` | `400` | 正文 |
| `--wb-lh-tight` | `1.25` | 标题行高 |
| `--wb-lh-normal` | `1.5` | 正文行高 |
| `--wb-lh-loose` | `1.7` | 长文行高 |
| `--wb-h-btn` | `96rpx` | 主按钮高 |
| `--wb-h-btn-sm` | `72rpx` | 次级按钮高 |
| `--wb-h-cell` | `128rpx` | 列表单元最小高 |
| `--wb-h-input` | `88rpx` | 输入框高 |
| `--wb-size-avatar` | `88rpx` | 列表头像 |
| `--wb-size-avatar-lg` | `144rpx` | 我的页头像 |
| `--wb-safe-bottom` | `env(safe-area-inset-bottom)` | 底部安全区 |
| `--wb-dur-fast` | `120ms` | 按压/微交互 |
| `--wb-dur-base` | `240ms` | 弹窗/展开 |
| `--wb-ease` | `cubic-bezier(.25,.8,.25,1)` | 统一缓动 |

### 9.1 TDesign 主题变量映射（F-02，改变量不改属性）

| TDesign 变量 | 映射为 | 说明 |
|---|---|---|
| `--td-brand-color` / `-active` / `-light` / `-disabled` | `var(--wb-accent)` / `var(--wb-accent-deep)` / `var(--wb-accent-weak)` / `var(--wb-bg-sunken)` | 现有 `theme="primary"` 不动 |
| `--td-error-color` / `-active` / `-disabled` / `-1/-3/-6/-7` | `var(--wb-danger)` 系 | 现有 3 处 `theme="danger"` 不动 |
| `--td-success-color` | `var(--wb-success)` | — |
| `--td-warning-color` | `var(--wb-warning)` | — |
| `--td-bg-color-page` | `var(--wb-bg-page)` | — |
| `--td-bg-color-container` | `var(--wb-bg-card)` | — |
| `--td-bg-color-component` / `-active` | `var(--wb-bg-subtle)` / `var(--wb-bg-sunken)` | — |
| `--td-text-color-primary` / `-secondary` / `-placeholder` / `-disabled` | `var(--wb-text-1/2/3/4)` | — |
| `--td-border-color` / `--td-cell-border-color` / `--td-cell-group-border-color` | `var(--wb-gold-line)` | — |
| `--td-cell-bg-color` / `--td-cell-title-color` / `--td-cell-description-color` / `--td-cell-note-color` | `var(--wb-bg-card)` / `var(--wb-text-1)` / `var(--wb-text-2)` / `var(--wb-text-3)` | 取消 `!important` 强改字号 |
| `--td-cell-vertical-padding` / `--td-cell-horizontal-padding` | `var(--wb-space-3)` / `var(--wb-space-4)` | — |
| `--td-button-border-radius` | `var(--wb-radius-pill)` | — |
| `--td-button-primary-text-color` / `--td-button-danger-text-color` | `var(--wb-text-inverse)` | — |
| `--td-input-bg-color` / `--td-input-border-color` | `var(--wb-bg-subtle)` / `var(--wb-gold-line)` | 取消 `#e4faff!important` |
| `--td-grid-bg-color` / `--td-grid-card-radius` / `--td-grid-item-text-color` / `--td-grid-item-description-color` | `var(--wb-bg-card)` / `var(--wb-radius-lg)` / `var(--wb-text-1)` / `var(--wb-text-3)` | — |

---

## 10. 逐页信息架构与布局方案

### P-01 活动页 `pages/activity/activity`

**现状布局问题**
1. `navigationStyle:custom` + `page{overflow:hidden}` + 三段 `position:fixed`（`top:200rpx/h:550rpx`、`bottom:0/h:650rpx`）硬编码偏移 —— 机型高度一变就错位，长文案被裁；
2. 主视觉是**红色实心双块拼爱心**（`background-color:red`、`box-shadow:0 0 80rpx 0 red`），与奶油白+香槟金正面冲突，是本次最大视觉债；
3. 四类按钮（`btn-join/is-join/win/is-win`）共用同一套 absolute 定位，文案长度一变位置就漂；
4. 奖品列表 `border:1px solid gold` + `font-family:monospace` + 内嵌 `overflow-y:scroll` + 居中，层级弱且难读；
5. 倒计时 `color:red`、`font-size:60rpx` 硬编码；
6. `errorTip` 用 `rgba(255,96,96,.85)` 实色块；
7. `jump-text` 的 `nth-child(1~6)` 六条 CSS 规则是死代码（JS 已按 `index*0.15s` 注入 `animation-delay`）。

**新的信息层级**

| 层 | 内容 | 说明 |
|---|---|---|
| L0 背景层 | `bg` 图 aspectFill 全屏（`bg` 为空用 `img/wedding.jpg`） | 叠顶部 + 底部双向渐隐罩 `--wb-bg-scrim`，保证文字对比度 |
| L1 品牌抬头 | `{groom} & {bride}` · `{dateShort}` | 数据来自 `brand`（页面已在用），**仅新增呈现，不改接口** |
| L2 活动标题 | `act.title` | 保留 2s 缩放动画 |
| L3 倒计时 | `t-count-down`（`format="DD:HH:mm:ss"`、`splitWithUnit`、`size="large"` 不变） | 白色大字 |
| L4 主行动区 | 心跳爱心 + 状态文案（4 个分支不变） | 文案**移到爱心下方独立区块**，不再 absolute 叠在爱心上 |
| L5 说明与奖品 | 玻璃卡片：`activityDesc` + 奖品 chips | 两列 chips 网格替代单列居中文字 |
| L6 底部安全区 | `padding-bottom: calc(var(--wb-space-4) + env(safe-area-inset-bottom))` | — |

**WXML 骨架（可重排）**

```xml
<view class="page" style="--wb-accent:{{accent}};--wb-accent-soft:{{accentSoft}};--wb-accent-deep:{{accentDeep}};--wb-accent-ring:{{accentRing}};">
  <image class="bg" src="{{bg || '../../img/wedding.jpg'}}" mode="aspectFill" />
  <view class="scrim scrim--top" />
  <view class="scrim scrim--bottom" />
  <scroll-view class="content" scroll-y enhanced show-scrollbar="{{false}}">
    <view class="brand">…</view>          <!-- L1 -->
    <view class="title" animation="{{animationData}}" style="font-size:{{fontSize}}rpx;" bindtap="toManage">{{act.title}}</view>  <!-- L2 -->
    <view class="countdown-box">…t-count-down…</view>                                                                             <!-- L3 -->
    <view class="heart-zone">…爱心… <view class="action-text">…4 分支…</view></view>                                              <!-- L4 -->
    <view class="panel">…activityDesc… …prizeList chips…</view>                                                                   <!-- L5 -->
    <view class="safe-area" />
  </scroll-view>
  <t-popup visible="{{visible}}" …>…结果弹窗…</t-popup>
</view>
```

**关键元素规范**

| 元素 | 规范 |
|---|---|
| 背景图 | 全屏 aspectFill；上罩 200rpx、下罩 480rpx |
| 品牌抬头 | 24rpx / 400 / `rgba(255,255,255,.75)` / 字间距 2rpx / 居中 |
| 活动标题 | 44rpx / 700 / `var(--wb-accent)` / 居中 / 保留 2s 缩放（幅度收敛 1→1.12→1） |
| 倒计时数字 | 72rpx / 800 / `--wb-text-inverse`（`t-class-count` 覆盖） |
| 倒计时单位 | 24rpx / 400 / `--wb-gold-2`（`t-class-split` 覆盖） |
| 心跳爱心 | 320×300rpx；`linear-gradient(135deg, var(--wb-accent-soft) 0%, var(--wb-accent) 100%)`；`box-shadow: var(--wb-shadow-accent)`；跳动 scale 1→.96→1，1.4s |
| 参与/状态文案 | 36rpx / 700 / `var(--wb-accent)`；逐字跳动位移收敛到 -8rpx，延迟 `index*0.15s` |
| 玻璃面板 | `rgba(255,255,255,.92)` / 圆角 32rpx / shadow-md / `margin: 0 32rpx` / `padding: 32rpx` |
| 活动说明 | 28rpx / 400 / `--wb-text-2` / 行高 1.7 / `max-height 260rpx` 可滚 |
| 奖品 chips | pill / 底 `--wb-gold-1` / 文字 28rpx `--wb-text-1` / 数量 24rpx `--wb-text-gold`；两列 grid |
| 错误横幅 | 底 `rgba(201,106,85,.9)` / 字 `#FFFFFF` / 圆角 20rpx / 可点 `retry` |

---

### P-02 弹幕页 `pages/bullet/bullet`

**现状布局问题**
1. 页面底色 `#dbf8fe` 天蓝 + `navigationBarBackgroundColor:#dbf8fe`，与婚礼基调冲突；
2. `card-theme` 用 `position:fixed; z-index:9999` + `wrapper{margin-top:430rpx}`，无轮播时靠 `.without-swiper` 补丁 —— 补丁式布局；
3. `swiper-item` 内联 `background-color:#dbf8fe` 与 `style="height:100%"`；
4. `bulletBox` 定高 128rpx、头像内联样式、`margin-top:-10rpx` 负边距、`bulletTime` absolute 贴右下 —— 正文/昵称/时间争位；
5. `colorful-text` 红→紫→蓝→黄彩虹渐变 + `zoom` scale 1→1.2，大屏上刺眼且抖；
6. 空态 `sendMsgShow` 只是 50rpx 大字（`#d54941`），不是空态；
7. 输入区 `.t-input{background-color:#e4faff!important}` 硬编码蓝；`pupBox` 阴影 `rgb(194,194,194)` 灰。

**新的信息层级**

| 层 | 内容 | 说明 |
|---|---|---|
| L0 页面底 | `--wb-bg-page` 奶油白 | 移除所有 `#dbf8fe` |
| L1 照片轮播 | `swiper`（`cfg.showSwiper && swiperList.length` 判断不变） | 高 420rpx、左右内缩 32rpx、圆角 32rpx、底 `--wb-bg-subtle`、指示点金色 |
| L2 关闭横幅 | `offText`（`inputEnabled=false` 时） | warning 横幅，token 化 |
| L3 弹幕列表 | 卡片流 | 每个单元：左头像 88rpx / 右（正文 2 行 + 元信息行） |
| L4 列表底部态 | 「加载中…」/「没有更多啦~」 | 24rpx `--wb-text-3` 居中，上下 32rpx |
| L5 空态 | `cfg.emptyText` + 金色图标 | 垂直居中于列表区（min-height 480rpx） |
| L6 输入区（固定底） | `t-input` + 发送按钮 | 底 `--wb-bg-card` + shadow-md 上投影 + safe-area padding |

**WXML 骨架**

```xml
<view class="page" style="--wb-accent:{{cfg.accent}};…">
  <view class="swiper-card" wx:if="{{cfg.showSwiper && swiperList.length != 0}}">
    <swiper indicator-dots="{{true}}" autoplay="{{true}}" circular="{{true}}" indicator-color="…金2…" indicator-active-color="…金3…">
      <swiper-item wx:for="{{swiperList}}" wx:key="index"><image bindtap="bigImage" data-item="{{item}}" src="{{item}}" mode="aspectFill" /></swiper-item>
    </swiper>
  </view>
  <view class="list">
    <view class="banner banner--warning" wx:if="{{!inputEnabled}}">{{offText}}</view>
    <block wx:if="{{list.length != 0}}">
      <view class="bullet-card" wx:for="{{list}}" wx:key="index">
        <image class="avatar" src="{{item.avatarUrl || '../../img/valentine_011-hearts-love-affection-like.png'}}" mode="aspectFill" />
        <view class="body">
          <view class="text">{{item.text}}</view>
          <view class="meta">{{item.nickName ? item.nickName + ' · ' : ''}}{{item.date}}</view>
        </view>
      </view>
      <view class="list-footer">…加载中…/没有更多啦~…</view>
    </block>
    <view wx:else class="empty">…图标 + {{cfg.emptyText}}…</view>
  </view>
  <view class="composer" wx:if="{{inputEnabled}}">
    <t-input …><t-button slot="suffix" theme="danger" icon="heart-filled" bindtap="send" variant="outline" shape="round">{{cfg.sendText}}</t-button></t-input>
  </view>
</view>
```

**关键元素规范**

| 元素 | 规范 |
|---|---|
| 轮播卡 | 高 420rpx / `margin: 24rpx 32rpx` / 圆角 32rpx / overflow hidden / 底 `--wb-bg-subtle` |
| 轮播图 | aspectFill / 无圆角（由容器裁切） |
| 弹幕卡 | 底 `--wb-bg-card` / 圆角 32rpx / shadow-sm / `margin: 0 32rpx 24rpx` / `padding: 24rpx` / **最小高自适应（去掉固定 128rpx）** |
| 头像 | 88rpx 圆形 / 1rpx `--wb-gold-line` 描边 |
| 正文 | 30rpx / 500 / `linear-gradient(90deg, var(--wb-accent) 0%, var(--wb-accent-deep) 100%)` + `-webkit-background-clip:text` / **最多 2 行** / **静态，无 zoom 抖动** |
| 元信息行 | 26rpx 昵称 `--wb-text-2` + ` · ` + 24rpx 时间 `--wb-text-3`（**不再 absolute 贴右下**） |
| 输入区 | `padding: 16rpx 32rpx calc(16rpx + env(safe-area-inset-bottom))` / 底 `--wb-bg-card` / shadow-md |
| t-input | 底 `--wb-bg-subtle` / 圆角 pill / **去掉 `!important` 蓝色** |
| 发送按钮 | 保留 `theme="danger" variant="outline" shape="round" icon="heart-filled"`，**属性不动**，靠 `--td-error-color` 映射变珊瑚色 |
| 空态 | 图标 96rpx `--wb-gold-2` + 文案 30rpx `--wb-text-2`（`cfg.emptyText`）+ 容器 min-height 480rpx |

---

### P-03 我的页 `pages/mine/mine`

**现状布局问题**：`topBox` 定高 400rpx + `width:750rpx` 硬编码 + 灰阴影；管理中心是 **300rpx 天蓝方块 + 150rpx 巨星图标**（`#e1f7fd`），信息密度极低；`no-login` 占位灰块 `rgb(156,156,156)`；密码弹窗 `240px` 定宽定高、`inputBox` 用 `height:100rpx + margin-bottom:100rpx` 粗暴留白、关闭图标 `z-index:999999999`。

**新的信息层级**

| 层 | 内容 |
|---|---|
| L1 品牌抬头 | `headline`（新人名 · 短日期）居中，32rpx / 600 / `--wb-text-gold` |
| L2 资料卡 | 卡片（`--wb-radius-xl`）：头像 144rpx + 昵称输入 + 提示 + 保存按钮 |
| L3 管理入口 | 列表单元：左金色图标 56rpx（圆底 `--wb-gold-1`）+ 双行文本（「管理中心」/「管理抽奖、弹幕与大屏照片」）+ 右 chevron；`adminOn` 时右侧挂金色「已登录」tag |
| L4 退出登录 | 文字链 24rpx `--wb-text-3` 居中，上下 48rpx |
| L5 密码弹窗 | 宽 560rpx（或屏宽 80%）/ 圆角 40rpx / padding 48rpx / 标题「请输入管理密码」/ `t-input` / 满宽 pill 主按钮 / 右上角关闭图标 |

**关键元素规范**：头像 144rpx + 1rpx `--wb-gold-line` 描边，占位用金色图标底 `--wb-bg-subtle`；昵称输入 32rpx 居中，底线改 `--wb-gold-line`；保存按钮 pill，宽 320rpx、高 72rpx，文案沿用 `hasProfile ? '更新资料' : '保存资料'`；关闭按钮 `z-index` 收敛到 ≤9999 且置于弹窗内右上角（不再靠 `bottom: calc(-1*(48rpx+64rpx))` 跑到弹窗外）。

---

### P-04 管理首页 `pages/manage/manage`

**现状布局问题**：仅 `t-grid column=1 theme=card` + 三个 `t-grid-item`，**全部使用 TDesign 官方示例图 `https://tdesign.gtimg.com/miniprogram/images/example1.png`（三张一模一样）**；无页头、无登录态、无作用域说明。

**新形态**

| 层 | 内容 |
|---|---|
| L1 页头 | 「管理中心」44rpx/700/`--wb-text-1` + 「仅新人/司仪可见，请谨慎操作」24rpx/`--wb-text-3` |
| L2 三个入口卡 | 沿用 `t-grid column="1" theme="card"`，**`url` 三个路径逐字不变**；`image` 换本地金色线性图标 |
| L3 底部说明 | 24rpx `--wb-text-3`，说明三项作用域 |

| 入口 | 标题（不变） | 描述（不变） | 图标 |
|---|---|---|---|
| 1 | 活动管理 | 查看中奖人信息 | gift / trophy（64rpx，圆底 `--wb-gold-1`，图标色 `--wb-gold-3`） |
| 2 | 弹幕管理 | 禁用用户发言 | chat |
| 3 | 轮播图管理 | 管理大屏轮播图 | image |

---

### P-05 中奖名单页 `pages/mine/activityManage/activityManage`（裸列表 → 规范化）

**现状问题**：6 行 WXML；`t-input` + 裸 `t-cell` 循环；无页头/统计/空态/加载态/错误态；头像无兜底；`t-switch` 用 `defaultValue`（非受控）；`t-class-title` 用 `!important` 强改字号。

**新形态**

| 层 | 内容 | 说明 |
|---|---|---|
| L1 统计条 | 「共 N 位中奖宾客 · 已核销 M」 | **纯前端对已加载 `list` 计数，不新增请求** |
| L2 搜索区 | `t-input` pill，前缀放大镜图标 | placeholder 改为「搜索中奖编号」（现状「请输入」会误导为可搜昵称）；**过滤逻辑（按 openid）不变** |
| L3 列表卡片 | 左头像 88rpx → 中（奖品名×数量 / 用户名 / openid）→ 右（核销开关 + 状态 tag） | 已核销行：左侧 4rpx 金色竖条 + 整体 `opacity:.7` + 「已核销」金 tag；未核销：「待核销」灰 tag |
| L4 空态 | 列表为空 →「还没有中奖名单，开奖后自动出现」；搜索无结果 →「没有匹配的中奖编号」 | — |
| L5 加载中 | 首屏居中 loading +「加载中…」 | — |
| L6 错误态 | 横幅 + 重试按钮（调 `getList()`，不新增接口） | — |

---

### P-06 弹幕管理页 `pages/mine/bulletManage/bulletManage`（5 行裸列表 → 规范化）

**现状问题**：5 行 WXML；纯裸 `t-cell` + `t-switch`；无头像/时间/禁言视觉/空态/加载态/底部 footer；`onReachBottom` 无终止条件会无限请求。

**新形态**

| 层 | 内容 | 说明 |
|---|---|---|
| L1 统计条 | 「共 N 条祝福 · 已禁言 M 条」 | 纯前端计数，不新增请求 |
| L2 列表卡片 | 左头像 72rpx → 中（弹幕正文，最多 3 行 / 时间）→ 右（禁言开关 + 状态 tag） | 已禁言行：底 `--wb-danger-bg` + 左侧 4rpx `--wb-danger` 竖条 + 「禁言中」danger tag；正常：「正常」灰 tag |
| L3 空态 | 「还没有祝福弹幕」 | — |
| L4 加载中 / 错误态 | 同 P-05 | — |
| L5 底部 footer | 「加载中…」/「没有更多啦~」 | 需新增纯前端 `hasMore` 判断（`rows.length < pageSize`），**不得改变请求参数与顺序**（见边界清单"允许新增#5"） |

---

### P-07 照片管理页 `pages/mine/imageManage/imageManage`

**现状问题**：`wrapper` 无样式，`t-upload` 裸放；确认推送按钮 `theme="primary"`（TDesign 蓝）fixed 底部，无状态说明；无空态引导、无已选计数。

**新形态**

| 层 | 内容 |
|---|---|
| L1 说明条 | 「选择照片后可推送到现场大屏轮播，宾客端实时可见」（静态新增文案，需登记） |
| L2 上传卡 | 卡片包裹 `t-upload`，`padding:32rpx`；**`gridConfig` 与 `media-type` 逻辑不变** |
| L3 已选计数 | 「已选 N 张」24rpx `--wb-text-3`（来自 `originFiles.length`） |
| L4 底部操作条 | 固定底，`--wb-bg-card` + shadow-md + safe-area padding；上方小字「推送后大屏将在数秒内更新」；主按钮满宽 pill，`loading="{{pushing}}"` 保留 |
| L5 空态 | `originFiles` 为空 →「还没有选择照片」 |

---

## 11. 通用组件规范

| 组件 | 规格 |
|---|---|
| **卡片** | 底 `--wb-bg-card`；圆角 32rpx；`--wb-shadow-sm`；padding 32rpx；外边距 `0 var(--wb-gutter) var(--wb-gap-card)`。变体：`--gold`（顶部 2rpx 金线 + shadow-gold）、`--glass`（`rgba(255,255,255,.92)`，用于活动页叠图）、`--subtle`（底 `--wb-bg-subtle`，无阴影）。**禁止**内嵌 `overflow-y:scroll` |
| **主按钮** | 高 96rpx；圆角 pill；底 `linear-gradient(135deg, var(--wb-accent) 0%, var(--wb-accent-deep) 100%)`；文字 32rpx/600/`--wb-text-inverse`；最小宽 240rpx。按压 `scale(.98)` + `opacity:.9` / 120ms。禁用：底 `--wb-bg-sunken`、字 `--wb-text-4`、`pointer-events:none`。loading：TDesign `loading` 属性（沿用现有 `pushing`/`saving`）。**保留现有 `theme` 属性不动** |
| **次级按钮** | 高 96rpx；圆角 pill；透明底 + 1rpx `var(--wb-accent)` 描边；文字 32rpx/500/`var(--wb-accent)`。第三级文字链：无底无框，28rpx `--wb-text-2` |
| **列表单元** | 最小高 128rpx（自适应）；圆角 32rpx；底 `--wb-bg-card`；shadow-sm；padding 24rpx；元素间距 16rpx。结构：`[头像区] [主行 / 次行 / 元信息行] [操作区]`。用卡片间距代替 1rpx 分隔线 |
| **空态** | 容器 min-height 480rpx flex 居中；图标 96rpx `--wb-gold-2`；主文案 30rpx/500/`--wb-text-2`；副文案 24rpx/`--wb-text-3`（可选）。V1.0 **不加行动按钮** |
| **加载中** | 首屏：页面居中 `t-loading`（48rpx，`--wb-accent`）+「加载中…」24rpx `--wb-text-3`；列表内：底部 footer「加载中…」；按钮内：TDesign loading；全局：`wx.showLoading` 保持微信原生样式不改。骨架屏不做 |
| **错误态** | 横幅/卡片内：图标 48rpx `--wb-danger`；主文案 28rpx `--wb-text-1`；副文案 24rpx `--wb-text-3`；下方 pill 次级按钮「重试」 |
| **弹窗** | 遮罩 `--wb-bg-mask`；容器宽 560rpx（≤ 屏宽 80%）、圆角 40rpx、底 `--wb-bg-card`、shadow-lg、padding 48rpx；头部弧顶高 160rpx、`linear-gradient(135deg, var(--wb-accent) 0%, var(--wb-gold-3) 100%)`、标题 40rpx/700/白；内容区主文案 48rpx/700/`--wb-accent`；底部 pill 主按钮宽 320rpx 居中；关闭图标 48rpx 置于弹窗内右上角 |
| **提示横幅** | padding `20rpx 24rpx`；圆角 16rpx；左 32rpx 图标；info 底 `--wb-bg-subtle`/字 `--wb-text-2`；warning 底 `--wb-warning-bg`/字 `#8A6D3B`；danger 底 `--wb-danger-bg`/字 `--wb-danger` |

---

## 12. 交互与状态规范

| 状态 | 触发条件 | 视觉表现 | 出口 |
|---|---|---|---|
| 加载中-首屏 | `onLoad` 拉取 | 居中 loading + 「加载中…」 | 成功→渲染内容；失败→错误态 |
| 加载中-更多 | `onReachBottom` | 列表底部「加载中…」 | 成功→追加；无更多→「没有更多啦~」 |
| 加载中-按钮 | `joinActivity` / `sendImgsToDisplay` / `saveProfile` | 按钮 loading + 置灰禁点 | 结束后恢复可点 |
| 空 | 列表长度 = 0 | 图文空态（图标 + 文案） | 无操作，等待数据 |
| 空-搜索无结果 | 过滤后 = 0 | 「没有匹配的中奖编号」 | 清空搜索回到全量 |
| 错误-网络 | 请求 catch | 错误态横幅 + 重试按钮 | 点重试→重新请求 |
| 错误-业务 | `res.code != 200` | toast（**沿用现有文案**） | 停留原页面，不改状态 |
| 禁用-按钮 | `busy` / `saving` / `pushing` | 底 `--wb-bg-sunken`、字 `--wb-text-4`、不可点 | 请求结束恢复 |
| 禁用-输入 | `inputEnabled = false` | 输入区隐藏 + 顶部 warning 横幅常驻 | 开关恢复后 ≤15s 自动恢复 |
| 未登录-管理 | 无 ADMIN token | 点管理入口弹密码框 | 密码正确→进管理；错误/空/网络失败→toast + 停留弹窗、密码保留 |
| 成功 | 操作成功 | `wx.showToast`（沿用）+ 列表态更新 | 流程结束 |

---

## 13. 多端与角色一致性说明

本次为**单端（微信小程序）**交付，但同一小程序内存在两类使用者，需在同一套 token 下做角色化差异：

| 维度 | 宾客视图（活动/弹幕/我的） | 管理员视图（管理首页 + 3 个管理子页） | 一致性要求 |
|---|---|---|---|
| 信息密度 | 低密度、大留白、单列 | 高密度、紧凑列表、可搜索 | 同一 token 体系，靠间距档位区分 |
| 字号重心 | hero 72rpx / h1 44rpx，强情感 | h3 32rpx / body 28rpx，强效率 | 字号 token 共用，不另设 |
| 强调色用法 | accent 用于主行动与氛围（爱心、标题、按钮） | accent 仅用于主行动；状态用语义色（success/danger） | accent 语义统一为"主行动" |
| 状态可见 | toast + 弹窗 | toast + 列表 tag 回写 | 状态组件（F-07）共用 |
| 入口唯一 | 扫码 → 活动 tab；发祝福 → 弹幕 tab | 「我的」→ 管理中心 → 三个子页 | 入口路径**完全不变** |

**跨端（大屏 web / 后端管理台）**：不在本次范围。V1.2 建议把本文第 9 章 token 外溢为一套共享变量，使小程序与大屏同源（见 F-27/V1.2）。

---

## 14. 版本路线图

### V1.0（本次交付）

- **目标**：7 个页面 + 全局 token 全部统一到"现代轻奢婚礼"，功能零变更、配置下发能力不丢失
- **范围**：F-01 ~ F-24（全部 P0 16 项 + 页面级与全局级 P1 8 项）
  - *说明*：用户已拍板范围为「全部 7 页面 + 全局 token」，故**页面级 P1 随 V1.0 一并交付**——分批交付会造成二次视觉割裂，与本次目标冲突
- **成功指标**：M1 互动参与率 ≥70% 且不低于基线；M2 硬编码残留 = 0；M5 配置下发 4 处同步；上线前 P0 缺陷 = 0
- **时间窗**：单个迭代内

### V1.1（现场首场使用后 2~4 周）

- **目标**：消化 V1.0 现场反馈，补齐资源与氛围层
- **范围**：F-25（图标与配图重绘）、F-26（入场微动效）、F-28（品牌抬头在管理子页复用）；以及按数据触发的修补：
  - 若暗场可读性投诉 ≥3 次 → 上调正文字号下限（body 28rpx → 30rpx）
  - 若弹幕发送成功率 <95% → 加 `bullet_send_click` 埋点定位断点
  - 若司仪反馈管理列表找不到人 → 评估弹幕管理页加搜索（**属功能变更，需团长确认**）
- **成功指标**：现场视觉满意度反馈 ≥4.5/5；管理操作平均耗时下降 ≥20%

### V1.2+

- **范围**：F-27（大屏高对比模式）、设计 token 外溢到大屏端、骨架屏、openid 一键复制、活动说明展开/收起
- **原则**：全部为 P2 存量，逐版消化不并行

**版本间范围不重叠**：V1.0 只做 token + 布局 + 组件换皮；资源重绘与微动效（F-25/26/28）明确归入 V1.1；高对比与跨端（F-27）归入 V1.2。

---

## 15. 「功能不变」边界清单

### 15.1 不得改动（红线）

1. **交互路径与跳转**：tabBar 三项及顺序、7 个页面路径、`wx.switchTab` / `wx.navigateTo` 目标、`t-grid-item` 的 3 个 url、连击 5 次标题进「我的」
2. **事件绑定与方法名**：`joinActivity` `joinActivityApi` `showStatus` `retry` `onClose` `onVisibleChange` `toManage` `send` `apiSend` `onChange` `getPage` `apiSwiper` `bigImage` `openManage` `logoutAdmin` `saveProfile` `onChooseAvatar` `onNickName` `textChange` `changeSwitch` `handleSuccess` `handleRemove` `handleClick` `sendImgsToDisplay` —— **一个都不改**
3. **接口与参数**：`utils/**` 下所有 API 路径、入参、出参解析；`activityCode`；轮询间隔 15s；弹幕节流 2s；`MAX_BULLET_LENGTH = 60`；`STATUS_POLL_MS`
4. **服务端下发文案**：`act.*`（title/joinText/joinedText/winText/loseText/okText/missedText）与 `cfg.*`（placeholder/sendText/emptyText/offText）的取值与渲染位置，**不得在前端硬编码覆盖**
5. **accent 覆盖能力**：强调色不得写成无法被服务端覆盖的常量
6. **业务状态机**：`join/win/open` 四分支；弹幕双开关（`features.sendBullet` && `liveOn`）；ADMIN 登录态判定
7. **现有动效的存在性**：心跳、逐字跳动、标题缩放、彩色文字 —— 可改参数与配色，**不得删除**
8. **下拉刷新与上拉加载**：弹幕页与 3 个管理子页的 `enablePullDownRefresh` 与 `onReachBottom` 行为
9. **页面 json**：活动页 `navigationStyle:custom` 保持；`usingComponents` 只能增不能减

### 15.2 允许新增（纯展示层，不涉业务逻辑）

1. 新增 WXSS 变量与 class（不新增/删除 WXML 节点语义）
2. 新增**静态**界面文案：页头标题、统计条标签、空态文案、上传说明、密码弹窗标题 —— **需登记备查**
3. 新增纯前端**状态呈现**：空态 / 加载中 / 错误态 / 无更多 / 禁用的渲染（不新增请求）
4. 新增纯前端计数（`list.length` 派生），**不得新增请求**
5. 新增纯前端分页终止判断 `hasMore`（bulletManage），**不得改变请求参数与顺序**
6. 新增 `utils/theme.ts`：`accentVars(accent)` 纯函数，由单个 accent 派生 soft/deep/ring 三色（无网络请求、无副作用）
7. TDesign 主题变量映射（改 `--td-*`，**不改组件属性**）
8. 修正负 margin / 定高 / 内联样式造成的布局缺陷

### 15.3 灰区（需团长确认后再动）

| # | 事项 | 影响 | 建议 |
|---|---|---|---|
| R-1 | 把 `siteConfig` 的 `FALLBACK.accent` 从 `#f2786d` 改为 `#E08A76` | 前端 FALLBACK 必须与后端 `PublicConfigDto.Mini` 默认值逐字段对齐；只改前端会造成"配置中心显示 #f2786d、实际渲染 #E08A76" | **默认不改**；如需呈现低饱和珊瑚，由运营在配置中心改 accent。若团长与后端确认可同步改默认值，则前后端一起改 |
| R-2 | tabBar `selectedColor` 无法被 accent 动态覆盖 | tabBar 是 `app.json` 静态配置，服务端改 accent 后 tabBar 不会变 | 接受。tabBar 选中使用**香槟金 `#C9A063`**（不随 accent 变），规避"accent 被改成冷色时 tabBar 与主色打架" |
| R-3 | CSS 变量（`--wb-accent`）在部分基础库 / Skyline 渲染器下可能不继承 | 若不支持，强调位会变透明或回落默认色，直接破坏 US-12 | **必须先做冒烟验证**。F-03 验收项④要求基础库 2.20 / 3.0 各测一遍；不继承时降级为关键强调位保留 `style="color:{{accent}}"` 内联 |
| R-4 | 弹幕正文取消彩虹动画改为静态渐变 | 现场"热闹"氛围的一部分 | 已折中：保留彩色渐变感（accent → accent-deep），仅去掉闪烁与 zoom 抖动 |
| R-5 | 照片管理页「确认推送」在未选图时置灰 | 属轻微新增前置校验 | 建议 V1.0 **不做**（保持现状点击后由接口/toast 反馈），V1.1 评估 |
| R-6 | 管理页开关操作失败时 UI 回滚 | 现状不回滚，会出现"UI 已切、服务端没变" | 建议 V1.0 **做**（仅前端回滚 UI 状态，不改接口），可显著降低司仪误判风险；请团长确认 |

---

## 16. 验收清单（可勾选）

### 全局
- [ ] `app.wxss` 中 `page{}` 定义 ≥45 个 `--wb-*` 变量
- [ ] 模板残留 `.container` 已删除
- [ ] 7 个页面 WXSS/WXML 硬编码色值残留 = 0（豁免：accent 内联、`--td-*` 映射声明处）
- [ ] 7 个页面内联 `style` 数量 = 0（豁免：accent 变量注入、`animation-delay` 逐字延迟）
- [ ] TDesign `--td-*` 映射覆盖 ≥8 个变量组；现有 4 处 `theme="danger"/"primary"` 属性**未改动**
- [ ] 卡片 / 主按钮 / 次级按钮 / 列表单元 / 空态 / 加载中 / 错误态 / 弹窗 / 横幅 九类组件在对应页面均已落地
- [ ] tabBar 三项顺序与页面路径未变；`selectedColor` 已改香槟金
- [ ] `app.json` window 与各页 `navigationBarBackgroundColor` 统一为奶油白系

### 活动页
- [ ] 三段 `position:fixed` 硬编码已移除，改 scroll 容器
- [ ] `page{overflow:hidden}` 已移除
- [ ] 信息层级为：品牌抬头 → 标题 → 倒计时 → 主行动 → 说明/奖品
- [ ] 心跳爱心不再使用纯 `red`，改为 accent 渐变 + accent 光环
- [ ] 四项动效（心跳/逐字跳动/标题缩放/彩色文字）**均仍存在**
- [ ] 结果弹窗 4 个分支文案渲染正确；头部渐变 accent → 金
- [ ] 断网显示可点重试横幅，点击后请求数 +1
- [ ] iPhone SE 与 14 Pro Max 上无裁切、无重叠、无横向滚动

### 弹幕页
- [ ] 页面底色为奶油白（`#dbf8fe` 已清除）
- [ ] 有/无轮播两种情况下列表首条位置差 ≤40rpx（无 430rpx 空白）
- [ ] 弹幕单元内联样式 = 0；无 `margin-top` 负值
- [ ] 正文静态渐变、最多 2 行、无 zoom 抖动
- [ ] 昵称与时间在正文下方独立一行，不与正文重叠
- [ ] 空态 / 加载更多 / 没有更多 / 关闭横幅 四态齐备
- [ ] 输入区固定底 + safe-area padding；`cursor-spacing` 保留；`!important` 蓝色已去除

### 我的页
- [ ] 资料区为卡片，无定高 400rpx
- [ ] 头像 144rpx + 金色描边；占位态不再是灰色块
- [ ] 管理中心为列表单元（非 300rpx 天蓝方块）
- [ ] 密码弹窗宽度自适应、padding ≥40rpx、关闭按钮在弹窗内

### 管理首页与三个管理子页
- [ ] 管理首页三个入口图**不再是** `tdesign.gtimg.com` 示例图
- [ ] 三项标题 / 描述 / url 与现状逐字一致
- [ ] 中奖名单页：统计条 + 搜索 + 卡片列表 + 核销态 + 四态齐备
- [ ] 弹幕管理页：统计条 + 卡片列表 + 禁言态 + 四态齐备
- [ ] 照片管理页：说明条 + 上传卡 + 已选计数 + 底部操作条 + 空态
- [ ] **抓包验证三个管理子页未新增任何请求**

### 配置能力与回归
- [ ] `accent` 改 `#E08A76` → 活动页标题、参与按钮、结果弹窗主色、弹幕页强调位 4 处同步
- [ ] `accent` 改冷色 `#3A7D8C` → 同样 4 处同步（验证不写死）
- [ ] 改 `joinText` 字数 → 逐字动效自适应，无需改 CSS
- [ ] `git diff` 中 `utils/**` 除新增 `theme.ts` 外无改动
- [ ] 流程 A/B/C/D 全部正常路径 + 全部异常分支用例 100% 通过
- [ ] 上线前 P0 缺陷 = 0

---

## 17. 需求变更管理

1. **登记**：任何新增/修改记入本文档第 4 章功能清单，标注提出人、日期、影响评估（范围/工期/已开发部分）
2. **影响评估**：区分"未开发"（直接调优先级）与"已开发/开发中"（评估返工量）
3. **版本归属**：新需求默认进 V1.1；仅当属 P0 级闭环缺失或合规问题才允许插入 V1.0
4. **用户确认**：影响工期或成本（如 R-1 后端默认值同步、R-3 基础库兼容验证）的变更，必须经用户确认后执行
5. **变更通知**：变更生效后同步全栈研发师、质量测试官、增长运营师，保证口径一致

**红线**：禁止口头变更；禁止开发中途静默修改第 7 章验收标准；累计变更导致工期偏差 >30% 时重新评估整体计划。

---

[产品定义方案]
