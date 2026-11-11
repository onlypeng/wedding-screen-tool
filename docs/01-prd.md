# WeddingShow 婚庆项目重构 · 产品需求文档（PRD）

> 文档类型：简单 PRD（功能等价迁移 + 架构升级）
> 版本：v1.0
> 作者：许清楚（产品经理）
> 状态：待评审

| 项目信息 | 内容 |
| --- | --- |
| Language | 中文 |
| Programming Language | 前端：Next.js + React + TypeScript；小程序：原生微信小程序 + TypeScript；后端：Spring Boot 3.1 + Java 17 + MyBatis-Plus + MySQL |
| Project Name | `wedding_show` |
| 重构模式 | 原地重构覆盖旧代码（仓库为干净 git worktree，可回滚） |
| 目标目录 | `web/`（新单体 Next.js，替代 `H5/` + `bigScreen/`）、`miniprogram/`（新原生小程序，替代 `activity-miniProgram/`）、`server/weddingServer/`（原地重构）、`docs/`（文档） |

---

## 1. 背景与重构目标

### 1.1 背景

WeddingShow 是一套已于 2023 年真实婚礼落地使用、稳定无 BUG 的开源婚庆项目，由 4 个模块组成：婚礼邀请函 H5、现场弹幕大屏、微信小程序（抽奖 + 弹幕 + 后台管理）、Spring Boot 后端。原项目以「能用、够用」为目标，技术栈与工程结构停留在 2023 年的状态：

- 邀请函 H5 使用原生 JS + jQuery/Zepto + fullpage，与大屏（Vue3 + Vite）技术栈割裂，无法复用请求层与类型定义；
- 后端存在**明文 `openid` HTTP Header 鉴权**与**明文 `admin-password` 比对**两处安全隐患，身份可被随意伪造；
- 工程结构、目录组织、配置项散落，缺少统一请求封装与错误处理约定。

本次重构的核心诉求是「**按现有功能进行重构**」——**功能等价迁移 + 架构现代化升级**，不新增任何业务功能。

### 1.2 重构范围与非目标

**在范围内**：前端技术栈统一与合并、小程序目录与请求层重组、后端结构化重构 + 鉴权升级为 JWT、统一响应体与配置整理。

**非目标（明确不做）**：不新增电商/支付/贴纸墙/相册云存储/多婚礼多租户等任何新业务功能；不改变现有 DB 表结构与业务语义；不重做视觉设计（保持既有观感等价）。

### 1.3 重构目标（正交、可验收）

1. **功能等价**：现有 4 个模块 5 类实体的全部用户可见功能，在重构后 100% 可用，行为与原有保持一致（详见 §2 映射表「保留」项）。
2. **架构收敛**：前端由 2 套技术栈（原生 JS + Vue3）合并为 1 套 Next.js 单体；后端由明文鉴权升级为 JWT；小程序引入统一 request 封装 + Token 注入。
3. **安全升级**：消除「明文 openid Header」与「明文 admin-password」两处身份伪造风险，全部受保护接口改为 Token 鉴权（详见 P0-3.1~3.3）。

### 1.4 成功标准（可量化）

| 编号 | 成功标准 | 验收方式 |
| --- | --- | --- |
| S1 | as-is→to-be 映射表中所有「保留/优化」项均有对应实现落点，无遗漏 | 逐条比对映射表，逐项通过 |
| S2 | 后端返回 `200` 的业务接口，前端/小程序完成端到端联通（邀请函分享、抽奖、弹幕、管理四链路各跑通一次） | 联调 / QA 用例 |
| S3 | 受保护接口在**无 Token 或伪造 Token** 时返回未授权错误，**携带合法 Token** 时正常返回 | 接口测试 |
| S4 | 大屏在 WebSocket 断开整机 5s 内自动重连，重连后仍可收到弹幕/图片通知 | 现场断网演练 |
| S5 | `web/` 生产构建成功（`next build` 0 error）；小程序在微信开发者工具编译 0 error；后端 `mvn package` 成功 | CI / 本地构建 |
| S6 | 邀请函微信自定义分享卡片（标题/描述/图片/链接）生效 | 真机微信内分享验证 |

---

## 2. 功能基线盘点与 as-is → to-be 映射表

> 本节为 PRD 核心。逐条列出原项目全部功能点，标注新架构落点与处置（保留 / 优化 / 移除）。
> 处置口径：「保留」= 功能与行为不变；「优化」= 行为等价但实现/安全/工程结构升级；「移除」= 明确不再保留（本次仅 1 项，属死代码清理）。

### 2.1 总览

| 原模块 | 现状技术 | 新落点 | 处置策略 |
| --- | --- | --- | --- |
| `H5/` 邀请函 | 原生 JS + Zepto/jQuery + fullpage | `web/`（路由 `/invitation`） | 整体迁移，视觉等价 |
| `bigScreen/` 大屏 | Vue3 + Vite + Swiper | `web/`（路由 `/screen`） | 整体迁移，逻辑等价 |
| `activity-miniProgram/` | 原生小程序 + TS + tdesign | `miniprogram/` | 目录/请求层重构 |
| `server/weddingServer/` | Spring Boot 3.1 分层 | `server/weddingServer/` | 原地结构重构 + JWT |
| `wedding_show.sql` | MySQL 7 表 | 不变 | 保留（表结构不变） |

### 2.2 邀请函 H5（原 `H5/` → 新 `web/` 路由 `/invitation`）

| # | 原功能点 | as-is 落点 | to-be 落点 | 处置 | 理由 |
| --- | --- | --- | --- | --- | --- |
| A1 | 全屏整页翻页（page0~page6 共 7 屏） | `H5/index.html` + `zepto.fullpage.js` | `web/app/invitation`（CSS/React 全屏章节滚动） | 优化 | 翻页库替换为 React 实现，视觉与交互等价 |
| A2 | 背景音乐自动播放（music.mp3） | `H5/public/js/audio.js`(howler) + `music/music.mp3` | `/invitation` 内音频组件 | 保留 | 行为等价，首个用户手势后播放 |
| A3 | 打字机/文字动画 | `H5/public/js/type.js` | `/invitation` 内置打字机组件 | 优化 | React 化重写，动画效果等价 |
| A4 | 入场/元素动画、渐变手势提示 | `animate.css` / `animations.css` | `/invitation` 动画样式 | 保留 | 视觉等价 |
| A5 | 婚礼照片墙（多张 photo/*.jpg） | `H5/public/photo/*` | `/invitation` 静态资源 | 保留 | 资源迁移 |
| A6 | 新娘/新郎/喜庆 SVG-PNG 装饰元素 | `H5/public/meta/*` | `/invitation` 静态资源 | 保留 | 资源迁移 |
| A7 | 邀请函文案（姓名、日期、地址、祝福语、文明婚礼提示） | `H5/index.html` 第 188~660 行 | `/invitation` 文案内容 | 保留 | 内容等价 |
| A8 | 微信 JS-SDK 签名配置 | `H5/public/js/wx.js` 调 `/wxconfig/getH5Config` | `/invitation` 内 `wx` 初始化模块 | 优化 | 保留链路，改用统一请求层调用 |
| A9 | 自定义分享卡片-发送给朋友 | `wx.updateAppMessageShareData` | `/invitation` 分享模块 | 保留 | 标题/描述/图片/链接四要素不变 |
| A10 | 自定义分享卡片-分享到朋友圈 | `wx.updateTimelineShareData` | `/invitation` 分享模块 | 保留 | 同上 |
| A11 | 后端地址配置项 | `H5/public/js/baseInfo.js` | `web/.env` / 配置模块 | 优化 | 改为环境变量 |
| A12 | 字体资源（三极萌娃简体） | `H5/public/font/*` | `/invitation` 静态资源 | 保留 | 资源迁移 |

### 2.3 现场大屏（原 `bigScreen/` → 新 `web/` 路由 `/screen`）

| # | 原功能点 | as-is 落点 | to-be 落点 | 处置 | 理由 |
| --- | --- | --- | --- | --- | --- |
| B1 | 照片轮播（Base64 展示，fade 效果，5s 自动、循环） | `Images.vue` + `/image/list` | `/screen` 轮播组件 | 优化 | React 化重写，轮播参数等价 |
| B2 | 弹幕滚动（随机 7 轨道、向左滚动） | `Bullet.vue` + WebSocket | `/screen` 弹幕组件 | 优化 | React 化重写，滚动行为等价 |
| B3 | 星光/爱心背景动画 | `Background.vue` + `annimationJS/star.ts` | `/screen` 背景组件 | 保留 | 视觉等价 |
| B4 | 大屏背景音乐 | `Music.vue`（已注释未启用） | `/screen` 音乐组件（默认关闭） | 保留 | 开关保留，默认状态等价 |
| B5 | WebSocket 连接 `/ws/weddingShow` | `request/socket.ts` | `web/lib/ws.ts`（共享） | 优化 | 提取为共享 WebSocket 层 |
| B6 | 断线 5s 自动重连 | `socket.ts` `onclose` | `web/lib/ws.ts` | 保留 | 重连间隔等价（5s） |
| B7 | 弹幕消息处理（code=1） | `Bullet.vue` | `/screen` 弹幕组件 | 保留 | 消息协议不变 |
| B8 | 图片刷新通知处理（code=2 → 重拉列表） | `Images.vue` | `/screen` 轮播组件 | 保留 | 消息协议不变 |
| B9 | 大屏请求地址配置（baseUrl / baseWsUrl） | `request/baseInfo.ts` | `web/.env` | 优化 | 改为环境变量 |

### 2.4 微信小程序（原 `activity-miniProgram/` → 新 `miniprogram/`）

| # | 原功能点 | as-is 落点 | to-be 落点 | 处置 | 理由 |
| --- | --- | --- | --- | --- | --- |
| C1 | 静默登录（code2session 换 openid） | `app.ts` → `/wx/silentLogin` | `miniprogram/app.ts` + 统一 request | 优化 | 返回 Token 取代裸 openid |
| C2 | 静默登录后拉取用户信息 | `app.ts` → `/wx/getUserInfo` | 同上 | 优化 | 携带 Token |
| C3 | 用户信息授权登录（昵称/头像） | `utils/common.ts` → `/wx/login` | `miniprogram` 登录链路 | 优化 | 携带 Token |
| C4 | openid 全局态 + 本地缓存 | `app.ts` globalData/storage | Token 全局态 + 缓存 | 优化 | 存 Token 而非 openid |
| C5 | 抽奖首页：活动名称展示 | `pages/activity` ← `/activity/getActivityPrizes` | `miniprogram/pages/activity` | 保留 | 接口等价 |
| C6 | 抽奖首页：开奖倒计时 | `activity.ts` `time` 计算 | 同上 | 保留 | 逻辑等价 |
| C7 | 抽奖首页：奖品列表展示 | 同上（activityInfo） | 同上 | 保留 | 数据不变 |
| C8 | 抽奖首页：活动描述展示 | 同上 | 同上 | 保留 | 数据不变 |
| C9 | 抽奖首页：参与抽奖按钮 + 参与成功提示 | `/activity/joinActivity` | 同上 | 保留 | 行为等价 |
| C10 | 抽奖首页：中奖弹窗（展示奖品名） | `getActivityStatus` code=2 | 同上 | 保留 | 语义不变 |
| C11 | 抽奖首页：活动状态渲染（未参与/待开奖/中奖/未中奖 4 态） | `activity.ts` code 0/1/2/3 | 同上 | 保留 | code 语义不变 |
| C12 | 抽奖首页：标题缩放脉冲动画 | `activity.ts` scaleAnimation | 同上 | 保留 | 视觉等价 |
| C13 | 抽奖首页：连点「开奖倒计时」5 次（1s 内）进管理入口 | `activity.ts` `toManage` | 同上 | 保留 | 隐藏入口保持 |
| C14 | 弹幕页：发送弹幕 | `/bullet/sendBullet` | `miniprogram/pages/bullet` | 保留 | 行为等价 |
| C15 | 弹幕页：默认文案「新婚快乐~」 | `bullet.ts` data.text | 同上 | 保留 | 默认值等价 |
| C16 | 弹幕页：弹幕列表分页（每页 20） | `/bullet/getBulletList`（flag=1） | 同上 | 保留 | 分页参数等价 |
| C17 | 弹幕页：下拉刷新 | `onPullDownRefresh` | 同上 | 保留 | 交互等价 |
| C18 | 弹幕页：上拉加载更多 | `onReachBottom` | 同上 | 保留 | 交互等价 |
| C19 | 弹幕页：顶部轮播图（Base64） | `/image/list` | 同上 | 保留 | 数据不变 |
| C20 | 弹幕页：点击图片放大预览 | `wx.previewImage` | 同上 | 保留 | 交互等价 |
| C21 | 弹幕页：发送开关状态展示（setting） | `/manage/setting` | 同上 | 保留 | 行为等价 |
| C22 | 管理入口页：密码输入登录 | `pages/mine` + `/manage/login` | `miniprogram/pages/mine` | 优化 | 登录后签发管理 Token |
| C23 | 管理后台首页：三子页跳转 | `pages/manage` | `miniprogram/pages/manage` | 保留 | 导航等价 |
| C24 | 中奖人管理：查看中奖人列表 + 搜索 | `/activity/getActivityWinList` | `pages/mine/activityManage` | 保留 | 数据不变 |
| C25 | 中奖人管理：设置是否已领取（isget） | `/manage/isget` | 同上 | 保留 | 行为等价 |
| C26 | 弹幕管理：分页查看全部弹幕（含禁用者） | `/bullet/getBulletList`（flag=0） | `pages/mine/bulletManage` | 保留 | 参数等价 |
| C27 | 弹幕管理：禁用/启用用户 | `/bullet/banUserByBulletId` | 同上 | 保留 | 行为等价 |
| C28 | 轮播图管理：图片列表展示 | `/image/list` | `pages/mine/imageManage` | 保留 | 数据不变 |
| C29 | 轮播图管理：上传图片 | `/image/upload` | 同上 | 保留 | 行为等价 |
| C30 | 轮播图管理：删除图片 | `/image/deleteImage` | 同上 | 保留 | 行为等价 |
| C31 | 轮播图管理：通知大屏刷新 | `/image/sendImgsToDisplay` | 同上 | 保留 | 行为等价 |
| C32 | 底部 TabBar（活动 / 弹幕） | `app.json` tabBar | `miniprogram/app.json` | 保留 | 结构等价 |
| C33 | 统一请求封装（枚举/拦截/错误提示） | `utils/request.ts` | `miniprogram/utils/request.ts` | 优化 | 注入 Authorization Token |
| C34 | 请求前置 openid 就绪回调 | `utils/requestByOpenid.ts` | 统一 request 内 Token 就绪等待 | 优化 | 改为等待 Token 而非 openid |
| C35 | 环境地址配置（develop/trial/release） | `utils/base.ts` | `miniprogram` 配置模块 | 优化 | 保留三环境切换 |
| C36 | tdesign-miniprogram 组件库 | `miniprogram_npm/tdesign-miniprogram` | 保留依赖 | 保留 | UI 组件等价 |
| C37 | dayjs 时间处理 | `miniprogram_npm/dayjs` | 保留依赖 | 保留 | 工具等价 |

### 2.5 后端（原 `server/weddingServer/` → 原地重构）

| # | 原功能点 | as-is 落点 | to-be 落点 | 处置 | 理由 |
| --- | --- | --- | --- | --- | --- |
| D1 | 获取活动详情+奖品列表 | `GET /activity/getActivityPrizes?code` | 同路径（保留） | 保留 | 接口契约不变 |
| D2 | 加入活动（并自动发「新婚快乐~」弹幕） | `GET /activity/joinActivity?code` | 同路径 | 优化 | 身份改从 Token 解析 |
| D3 | 获取活动状态（0/1/2/3 语义） | `GET /activity/getActivityStatus?code` | 同路径 | 优化 | 身份改从 Token 解析 |
| D4 | 中奖人列表 | `GET /activity/getActivityWinList?code` | 同路径 | 保留 | 无身份依赖 |
| D5 | 开奖逻辑（synchronized + 加权随机分配） | `ActivityService` | `service` 层等价实现 | 保留 | 业务算法不变 |
| D6 | 我发送的弹幕分页 | `GET /bullet/getBulletsByOpenid` | 同路径 | 优化 | 身份改从 Token 解析 |
| D7 | 全部弹幕分页（flag 控制是否过滤禁用用户） | `GET /bullet/getBulletList` | 同路径 | 保留 | 参数语义不变 |
| D8 | 通过弹幕 id 反查用户禁用/启用 | `GET /bullet/banUserByBulletId` | 同路径 | 保留 | 行为等价 |
| D9 | 发送弹幕（广播到大屏） | `GET /bullet/sendBullet?text` | 同路径 | 优化 | 身份改从 Token 解析 |
| D10 | 图片上传（存 longblob） | `POST /image/upload` | 同路径 | 保留 | 存储方式不变 |
| D11 | 按 id 取图片 | `GET /image/{id}` | 同路径 | 保留 | 契约不变 |
| D12 | 图片删除 | `GET /image/deleteImage?id` | 同路径 | 保留 | 契约不变 |
| D13 | 图片列表 | `GET /image/list` | 同路径 | 保留 | 契约不变 |
| D14 | 通知大屏刷新图片（WS 广播） | `GET /image/sendImgsToDisplay` | 同路径 | 保留 | 行为等价 |
| D15 | 管理端密码登录 | `POST /manage/login`（body `{pwd}`；2026-10-23 安全改造，原 `GET ?pwd=` 已废弃——查询串口令会落进 access log/浏览器历史/代理日志） | 同路径 | 优化 | **签发管理 Token** 取代明文比对 |
| D16 | 管理端设置查询 | `GET /manage/setting` | 同路径 | 保留 | 返回 isSendBulletAble |
| D17 | 设置中奖人是否已领取 | `GET /manage/isget` | 同路径 | 优化 | 需管理 Token 保护 |
| D18 | 小程序静默登录 | `GET /wx/silentLogin?code` | 同路径 | 优化 | **返回 JWT** |
| D19 | 小程序用户信息登录 | `POST /wx/login` | 同路径 | 优化 | 携带 Token |
| D20 | 获取当前用户信息 | `GET /wx/getUserInfo` | 同路径 | 优化 | 从 Token 解析身份 |
| D21 | 邀请函微信分享签名配置 | `GET /wxconfig/getH5Config?url` | 同路径 | 保留 | 签名/分享四要素不变 |
| D22 | WebSocket 弹幕/图片广播 | `/ws/weddingShow` | 同路径 | 保留 | 协议不变（code=1 弹幕 / code=2 图片） |
| D23 | 统一响应体 ResEntity(code/msg/data) | `response/ResEntity` | 保留并规范 | 优化 | 全局统一 |
| D24 | 全局异常处理 | `error/GlobalErrorHandler` | 保留并规范 | 优化 | 统一错误码 |
| D25 | 参数校验（Jakarta Validation） | Controller `@Validated` | 保留 | 保留 | 等价 |
| D26 | 微信 access_token 定时刷新 | `tasks/WeAccessTokenTask` | 保留 | 保留 | 等价 |
| D27 | 微信 jsapi_ticket 定时刷新 | `tasks/WeTicketTask` | 保留 | 保留 | 等价 |
| D28 | 配置项（小程序/公众号/分享/管理密码） | `application.yaml` + `meta/*Prop` | 保留 + JWT 密钥项 | 优化 | 新增 jwt.secret/expire 配置 |
| D29 | 跨域配置 | `config/CorsConfig` | `config/CorsConfig`（保留） | 优化 | 允许 `Authorization` 头 |
| D30 | 微信内容安全检测 | `service/wx/WeMsgCheck`（sendBullet 中已注释） | 保留代码开关（默认关闭） | 保留 | 现状等价（未启用） |
| D31 | 分层结构 Controller/Service/Mapper/Domain | 包结构 | 重组：+ `security/jwt`、`dto/vo` 分离 | 优化 | 结构升级 |
| D32 | 新增：JWT 鉴权过滤器/拦截器 | 无 | `security` 包 | 优化 | 消除明文身份伪造 |
| D33 | 已有但未使用：H5 静态资源托管 | `resources/static` | 说明：Next.js 独立部署 | 移除 | 前端已迁出后端，静态托管归 Next |

### 2.6 数据库（`wedding_show.sql`）

| # | 表 | 现状 | to-be | 处置 | 理由 |
| --- | --- | --- | --- | --- | --- |
| E1 | `activity` | 活动主表 | 不变 | 保留 | 表结构不动 |
| E2 | `activity_join` | 报名表 | 不变 | 保留 | 同上 |
| E3 | `activity_prize` | 奖品表 | 不变 | 保留 | 同上 |
| E4 | `activity_win` | 中奖表（含 `is_get`） | 不变 | 保留 | 同上 |
| E5 | `bullet` | 弹幕表 | 不变 | 保留 | 同上 |
| E6 | `image` | 图片表（longblob） | 不变 | 保留 | 同上 |
| E7 | `user` | 用户表（openid/ban 等） | 不变（openid 仍为业务主键） | 保留 | 同上 |

### 2.7 映射统计

- 映射条目合计：**A(12) + B(9) + C(37) + D(33) + E(7) = 98 条**
- 处置分布：**保留 66 条 / 优化 31 条 / 移除 1 条 = 98 条**
- 无新增业务功能条目；「优化」全部为架构/安全/工程结构层面升级。

---

## 3. 用户角色与用户故事

### 3.1 角色

| 角色 | 说明 | 使用端 |
| --- | --- | --- |
| 宾客（Guest） | 收到邀请函、扫码进入小程序参与抽奖/发弹幕的亲友 | `/invitation`、小程序 |
| 现场观众（Audience） | 婚礼现场看大屏的宾客（被动） | `/screen` |
| 新人管理员（Admin） | 新郎/新娘或指定协助者，管理抽奖、弹幕、轮播图 | 小程序管理后台 |
| 系统（System） | 后端服务、WebSocket、微信接口 | 后端 / 微信 |

### 3.2 宾客视角用户故事

**US-1（P0）邀请函浏览与分享**
作为宾客，我希望在微信内打开邀请函后能整屏翻页浏览婚礼信息、听到背景音乐，并把邀请函以**自定义卡片**分享给朋友，以便我了解婚礼安排并转达给更多亲友。
- Given 我在微信内打开 `/invitation`
- When 页面加载完成且我点击页面
- Then 背景音乐开始播放、可上下翻页浏览 7 屏内容；点击右上角「···」分享时，卡片显示后端配置的标题/描述/图片/链接。

**US-1c（P0）私密邀请（访问口令）**（2026-10-24 新增）
作为新人，我希望给邀请函加一道访问口令，只把口令私下告诉想请的人，以便链接被顺手转给同事时，对方看到的是口令屏而不是请柬内容。
- Given 管理台「公共设置」里设置了访问口令
- When 未输过口令的宾客打开邀请函（任一模板 / classic）
- Then 全屏口令屏盖住内容；输对（服务端 `POST /invite/unlock` 校验）后进入，同一设备记住解锁；输错提示「口令不正确」。口令一换，旧解锁记录自动失效。
- 诚实边界：请柬的照片与文案本来就在公开配置里，这道门防「顺手转发」、不防 devtools；口令以哈希落库，管理台只能看「有没有锁」、不能查看口令。

**US-1d（P1）一键拨号**（2026-10-24 新增）
作为宾客，我希望联系方式是电话号码时能一点就拨，以便不用抄号码。
- Given 管理台「联系方式」填的是电话号码（如 138-0000-0000）
- When 打开邀请函
- Then 模板结尾 / classic 第 6 屏 / 手写页的联系方式渲染成 `tel:` 可点链接；填的是姓名（如「新郎&新娘」）时只显示文字，不给链接。

**US-1b（P0）一客一链接 / 送呈专属姓名**（2026-10-22 新增，P0-3）
作为新人，我希望为每位宾客生成带称呼参数的专属邀请链接（`?to=姓名`），以便宾客打开时封面显示「谨呈 · 姓名」、回执表单自动带上称呼，营造「这一封是专程给你的」的仪式感。
- Given 管理台「邀请函 → 一客一链接」卡片粘贴一批姓名并点「生成链接」
- When 复制任一链接在微信打开
- Then 封面（8 套静态模板 + classic）显示「谨呈 · 姓名」；回执表单「称呼」预填该姓名（宾客自己改过的以宾客为准）；姓名超长截断、含标签按文本渲染（不执行）。
- Given 宾客链接被二次分享（?to= 跟着链接走）
- When 朋友打开
- Then 同样显示该姓名（与商业请柬产品行为一致，新人发放时知悉即可）。

**US-2（P0）参与抽奖**
作为宾客，我希望在小程序活动页看到活动名称、倒计时与奖品，并点击「参与抽奖」报名，以便参与新人准备的抽奖。
- Given 我已进入小程序且静默登录成功（已获得 Token）
- When 我点击「参与抽奖」按钮
- Then 提示「参与成功」并弹出中奖弹窗组件；再次进入时按钮变为已参与态，倒计时结束后按活动状态展示「已中奖（含奖品名）」或「未中奖」。

**US-3（P0）发送弹幕**
作为宾客，我希望能发送一条祝福弹幕并实时出现在现场大屏上，以便为新人送上祝福。
- Given 我已完成登录且未被禁用
- When 我在弹幕页输入文字并发送
- Then 提示「发送成功」，弹幕列表刷新，且现场大屏 5s 内出现该弹幕并滚动展示。

**US-4（P0）查看弹幕流与照片**
作为宾客，我希望在弹幕页查看所有祝福弹幕（分页/下拉刷新/上拉加载）并浏览顶部婚礼照片（可点击放大），以便感受现场氛围。
- Given 我打开弹幕页
- When 页面加载
- Then 展示最新弹幕列表与轮播照片；下拉刷新、上拉加载更多均正常；点击照片可放大预览。

### 3.3 新人管理视角用户故事

**US-5（P0）进入并登录管理后台**
作为新人管理员，我希望通过隐藏入口进入后台并用密码登录，以便管理抽奖与弹幕而不被宾客误触。
- Given 我在小程序活动页
- When 我在 1 秒内连续点击「开奖倒计时」文字 5 次
- Then 跳转到管理登录页；输入正确密码后跳转管理后台首页；密码错误则提示「密码错误」。

**US-6（P0）中奖人管理**
作为新人管理员，我希望查看中奖人列表并能标记其是否已领取奖品，以便现场发放管理。
- Given 我已登录管理后台
- When 我进入中奖人管理并切换某人的领取开关
- Then 后端记录该中奖人 `is_get` 状态，刷新后保持一致。

**US-7（P0）弹幕管理与用户禁用**
作为新人管理员，我希望分页查看全部弹幕并禁用不文明用户，以便维护现场秩序。
- Given 我已登录管理后台
- When 我在弹幕管理中切换某用户禁用开关
- Then 该用户发送弹幕被拦截（提示「用户已禁用」），且其在宾客端弹幕列表中被过滤（flag=1）。

**US-8（P0）轮播图管理**
作为新人管理员，我希望上传/删除大屏轮播照片并一键通知大屏刷新，以便现场照片随我控制更新。
- Given 我已登录管理后台
- When 我上传或删除图片，并点击「推送」
- Then 图片库更新，`/screen` 在收到 WS 通知（code=2）后 5s 内重新拉取并刷新轮播。

**US-9（P1）现场大屏展示**
作为（旁观的）现场观众，我希望大屏持续轮播婚纱照并实时滚动弹幕，以便感受到婚礼的热闹氛围。
- Given 大屏 `/screen` 已打开并连上 WebSocket
- When 有宾客发送弹幕或管理员更新图片
- Then 弹幕实时滚动；图片更新后自动刷新。

---

## 4. 需求池（P0 / P1 / P2）

> 优先级定义：P0 = 必须（覆盖现有全部功能）；P1 = 重要（体验/健壮性提升，不改变功能语义）；P2 = 可选（锦上添花）。
> 每条需求给出验收标准；**P0 完整覆盖 §2 中所有「保留/优化」功能点**。

### P0（必须）

**P0-1 邀请函应用（`web/app/invitation`）**
- P0-1.1 7 屏整页翻页浏览（含照片墙、装饰元素、文案）。验收：可连续翻页至最后 1 屏，无白屏/错位。
- P0-1.2 背景音乐播放。验收：用户首次交互后音频播放，可静音/暂停。
- P0-1.3 打字机文字动画与入场动画。验收：动画按预期触发，无卡顿。
- P0-1.4 微信 JS-SDK 初始化与自定义分享卡片（发朋友 + 朋友圈）。验收：真机分享卡片显示配置的标题/描述/图片/链接（对应 S6）。

**P0-2 大屏应用（`web/app/screen`）**
- P0-2.1 照片轮播（Base64、fade、5s、循环）。验收：≥2 张图片时自动轮播。
- P0-2.2 弹幕实时滚动（7 轨道随机）。验收：发送弹幕后 ≤5s 出现在大屏并滚动离开。
- P0-2.3 星光背景动画。验收：背景动画持续运行。
- P0-2.4 WebSocket 连接与断线 5s 重连。验收：断开后 5s 内自动重连并可再收消息（对应 S4）。
- P0-2.5 消息协议处理：code=1 弹幕 / code=2 图片刷新。验收：两类消息均正确触发对应行为。

**P0-3 后端鉴权与安全**
- P0-3.1 小程序登录签发 JWT。验收：`/wx/silentLogin`（及 `/wx/login` 成功后）返回 Token；后续受保护请求携带 `Authorization: Bearer <token>`。
- P0-3.2 管理端登录签发 JWT。验收：`/manage/login` 密码正确时返回管理 Token。
- P0-3.3 受保护接口 Token 校验。验收：无/伪造 Token 返回未授权；合法 Token 正常返回（对应 S3）。
- P0-3.4 身份从 Token 解析替代明文 openid Header。验收：`joinActivity`/`getActivityStatus`/`sendBullet`/`getBulletsByOpenid`/`getUserInfo` 均不再依赖 openid Header。

**P0-4 后端接口等价（契约不变）**
- P0-4.1 `/activity/*` 4 个接口行为等价（含 0/1/2/3 状态语义、加权随机开奖、join 自动发弹幕）。
- P0-4.2 `/bullet/*` 4 个接口行为等价（含 flag 过滤、禁用/启用、发送广播）。
- P0-4.3 `/image/*` 5 个接口行为等价（含 longblob 存储、通知大屏）。
- P0-4.4 `/manage/*` 3 个接口行为等价（setting / isget）。
- P0-4.5 `/wxconfig/getH5Config` 签名与分享四要素等价。
- P0-4.6 WebSocket `/ws/weddingShow` 广播协议等价。
- P0-4.7 统一响应体 `ResEntity(code/msg/data)` 与全局异常处理保留。
- P0-4.8 微信 access_token / jsapi_ticket 定时刷新保留。

**P0-5 小程序重构（`miniprogram/`）**
- P0-5.1 静默登录（code2session）→ 获取并缓存 Token → 拉取用户信息。
- P0-5.2 用户信息授权登录（昵称/头像）。
- P0-5.3 统一 request 封装 + Token 注入 + 错误提示（替代 openid Header）。
- P0-5.4 活动页：活动名/倒计时/奖品列表/描述/参与按钮/中奖弹窗/状态 4 态/缩放动画/连点 5 次隐藏入口。
- P0-5.5 弹幕页：发送、列表分页、下拉刷新、上拉加载、顶部轮播、图片预览、setting 展示。
- P0-5.6 管理入口页 + 密码登录（登录后存管理 Token）。
- P0-5.7 管理后台首页 + 三子页跳转。
- P0-5.8 中奖人管理（列表+搜索+isget 设置）。
- P0-5.9 弹幕管理（分页 flag=0 + 禁用/启用用户）。
- P0-5.10 轮播图管理（列表/上传/删除/推送刷新）。
- P0-5.11 TabBar（活动/弹幕）保留。

**P0-6 工程与交付**
- P0-6.1 目标目录结构：`web/`、`miniprogram/`、`server/weddingServer/`、`docs/`。
- P0-6.2 旧目录 `H5/`、`bigScreen/`、`activity-miniProgram/` 移除（内容已迁移）。
- P0-6.3 生产构建通过：`next build` / 小程序编译 / `mvn package`（对应 S5）。
- P0-6.4 配置外置：后端地址、WS 地址、微信 appid/secret、分享配置、JWT 密钥与过期时间。

### P1（重要）

- P1-1 前端共享层抽取：`web/lib/request.ts`、`web/lib/ws.ts`、`web/types/` 供 `/invitation` 与 `/screen` 复用。
- P1-2 后端包结构重组与 DTO/VO 分离，统一错误码枚举。
- P1-3 CORS 放行 `Authorization` 头，兼容 Web 端与小程序。
- P1-4 请求层统一 Token 失效处理（401 → 重新静默登录）。
- P1-5 WebSocket 心跳与连接状态可视化（大屏角标，便于现场排查）。
- P1-6 环境配置样例文件（`.env.example`、`application-dev.yaml`）。

### P2（可选）

- P2-1 弹幕发送内容长度/频率前端预校验。
- P2-2 大屏轮播过渡效果、断网占位提示优化。
- P2-3 管理后台操作二次确认（删除图片/禁用用户）。
- P2-4 README/部署文档更新（`docs/`）。

---

## 5. 页面清单 / UI 设计稿（文字版式描述）

### 5.1 单体 Next.js（`web/`）

**路由 `/invitation`（邀请函，移动端优先）**
```
[背景音乐开关]                         (右上角)
┌────────────────────────────┐
│ 屏0 加载/入场：品牌花字 + 手势上滑提示          │
│ 屏1 主标题：「婚礼 · 邀请函」+ 新人姓名          │
│ 屏2 「参加我们的婚礼」+ 日期/农历/结婚啦 竖排字    │
│ 屏3 邀请你参加我们的婚礼（打字机文案）            │
│ 屏4 照片墙（多图渐入）                          │
│ 屏5 新娘装饰 + 地址/时间信息                    │
│ 屏6 祝福语 + 「文明婚礼，禁止婚闹」提示          │
└────────────────────────────┘
        （整屏翻页，单列纵向滚动）
```

**路由 `/screen`（现场大屏，桌面 16:9 全屏）**
```
┌──────────────────────────────────────────────┐
│  ★ 星光/爱心背景动画（全屏铺底，z-index 最低）          │
│  ┌──────────────────────────────┐            │
│  │        照片轮播区（fade 5s 循环）           │            │
│  └──────────────────────────────┘            │
│  弹幕层：7 条随机轨道，[头像 昵称: 内容] 向左滚动  │
│  (可选) 背景音乐（默认关闭）                      │
└──────────────────────────────────────────────┘
```

### 5.2 小程序（`miniprogram/`）

**TabBar**：`活动` | `弹幕`

```
page: activity（抽奖首页）
┌───────────────────────────┐
│  活动名称（标题）                        │
│  开奖倒计时：00:00:00  ← 1s 内连点 5 次进管理   │
│  活动描述文案                            │
│  奖品列表（名称 / 数量，多行）              │
│  [ 参与抽奖 ]（已参与则置灰/隐藏）           │
│  ── 中奖弹窗（Modal）：恭喜获得 {奖品名} ──    │
└───────────────────────────┘

page: bullet（弹幕页）
┌───────────────────────────┐
│  顶部轮播图（Base64，可点击放大预览）        │
│  [ 输入框：新婚快乐~ ] [ 发送 ]           │
│  弹幕列表（头像/昵称/内容/时间，分页 20/页）  │
│  ↓ 下拉刷新   ↑ 上拉加载更多              │
└───────────────────────────┘

page: mine（管理入口·登录）
┌───────────────────────────┐
│  用户信息（可选授权展示）                  │
│  [ 管理员密码输入框 ]                     │
│  [ 登录 ]                               │
└───────────────────────────┘

page: manage（管理后台首页）
┌───────────────────────────┐
│  [ 中奖人管理 ]                          │
│  [ 弹幕管理 ]                            │
│  [ 轮播图管理 ]                          │
└───────────────────────────┘

page: mine/activityManage（中奖人管理）
┌───────────────────────────┐
│  搜索框（按用户标识过滤）                  │
│  中奖人列表：昵称 / 奖品 / [是否已领取 开关]  │
└───────────────────────────┘

page: mine/bulletManage（弹幕管理）
┌───────────────────────────┐
│  弹幕列表：头像/昵称/内容 / [禁用·启用 开关]  │
│  ↓ 下拉刷新   ↑ 上拉加载更多              │
└───────────────────────────┘

page: mine/imageManage（轮播图管理）
┌───────────────────────────┐
│  图片九宫格（3 列，可删）                  │
│  [ + 上传 ]                             │
│  [ 推送刷新大屏 ]                         │
└───────────────────────────┘
```

---

## 6. 待确认问题

> 均为不影响推进的可选项，已给出默认取值建议；若无人提出异议，按默认执行。

| # | 问题 | 默认取值建议 |
| --- | --- | --- |
| Q1 | JWT 过期时长与刷新策略？ | 小程序 Token 7 天、管理端 Token 2 小时；**不做 refresh token**（保持简单），过期后小程序自动重新静默登录。 |
| Q2 | 邀请函翻页/打字机动画实现方式？ | 基于 CSS + React 组件自实现，**不引入 fullpage/jquery**，保证视觉与交互等价。 |
| Q3 | 大屏背景音乐是否启用？ | 沿用现状：**默认关闭**，保留组件与开关。 |
| Q4 | 图片仍以 `longblob` 存库还是升级对象存储？ | **沿用 longblob**（功能等价，不引入新基础设施）。 |
| Q5 | 管理后台隐藏入口（连点 5 次）是否保留？ | **保留**，交互不变。 |
| Q6 | 大屏 WebSocket 是否加鉴权？ | **不加**（大屏为只读展示，保持现状等价）。 |
| Q7 | 邀请函微信 JS-SDK 的 appid/域名？ | 由部署方提供，**保留为配置项**（`application.yaml` 公众号配置 + 微信后台 JS 安全域名）。 |
| Q8 | 小程序是否继续使用 tdesign-miniprogram？ | **保留**，避免 UI 重做。 |
| Q9 | Next.js 与 Spring Boot 部署形态？ | **前后端分别部署**；Next.js 可静态导出或 Node 运行，后端仅提供 API 与 WebSocket（移除原 `resources/static` H5 托管，对应 D33）。 |
| Q10 | 是否保留后端 Dockerfile？ | **保留**并可正常构建镜像。 |
| Q11 | 后端接口路径是否需要统一加 `/api` 前缀？ | **不加前缀**，保持与原项目完全一致的路径契约，降低迁移与联调成本。 |
| Q12 | 微信内容安全检测（WeMsgCheck）是否启用？ | **保留代码与开关，默认关闭**（原项目即已注释未启用）。 |

---

## 附录 A：接口契约基线（重构必须保持一致）

| 模块 | 方法 | 路径 | 说明 |
| --- | --- | --- | --- |
| 活动 | GET | `/activity/getActivityPrizes?code` | 活动详情 + 奖品列表（code 默认 `timePrize`） |
| 活动 | GET | `/activity/joinActivity?code` | 加入活动（成功自动发弹幕） |
| 活动 | GET | `/activity/getActivityStatus?code` | 状态 0/1/2/3（未加入/待开奖/已中奖/未中奖） |
| 活动 | GET | `/activity/getActivityWinList?code` | 中奖人列表 |
| 弹幕 | GET | `/bullet/getBulletsByOpenid?pageNum&pageSize` | 我的弹幕分页 |
| 弹幕 | GET | `/bullet/getBulletList?pageNum&pageSize&flag` | 全部弹幕分页（flag=1 过滤禁用） |
| 弹幕 | GET | `/bullet/banUserByBulletId?bulletId&isBan` | 禁用/启用用户 |
| 弹幕 | GET | `/bullet/sendBullet?text` | 发送弹幕（广播大屏） |
| 图片 | POST | `/image/upload` | 上传（longblob） |
| 图片 | GET | `/image/{id}` | 取图片 |
| 图片 | GET | `/image/list` | 图片列表 |
| 图片 | GET | `/image/deleteImage?id` | 删除图片 |
| 图片 | GET | `/image/sendImgsToDisplay` | 通知大屏刷新 |
| 管理 | POST | `/manage/login`（body `{pwd}`） | 管理登录（→ 签发 Token） |
| 管理 | GET | `/manage/setting` | 发送开关查询 |
| 管理 | GET | `/manage/isget?openid&state` | 设置中奖人已领取 |
| 微信 | GET | `/wx/silentLogin?code` | 静默登录（→ 签发 Token） |
| 微信 | POST | `/wx/login` | 昵称头像登录 |
| 微信 | GET | `/wx/getUserInfo` | 当前用户信息 |
| 微信 | GET | `/wxconfig/getH5Config?url` | H5 分享签名 + 四要素 |
| WS | WS | `/ws/weddingShow` | 广播：code=1 弹幕 / code=2 图片刷新 |

## 附录 B：消息协议（WebSocket 不变）

- 弹幕消息：`{ code: 1, data: "<BulletDto JSON 字符串: {url, nickName, text}>", msg: "发送弹幕" }`
- 图片刷新：`{ code: 2, data: null, msg: "更新图片" }`

---

*（本文档为简单 PRD，未包含竞品分析/市场规模等完整 PRD 内容。）*
