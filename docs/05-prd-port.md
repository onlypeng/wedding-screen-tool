# WeddingShow 移植增量 PRD · 主仓库缺失能力 → Next.js + Spring Boot + JWT 架构

> 文档类型：移植增量 PRD（只描述主仓库相对 worktree 基线的**缺失能力**，不重复旧 PRD）
> 版本：v1.0
> 作者：许清楚（产品经理）
> 参考源（只读）：`D:/MyDatas/Projects/WeddingShow/`（README + backend + frontend/admin|invite|screen + wedding_show.sql）
> 移植目标（基线）：本 worktree 的 `web/`（Next.js + Tailwind）与 `server/weddingServer/`（Spring Boot 3.1 + JWT）
> 状态：待评审 → 下游：架构师（任务 #14）

| 项目信息 | 内容 |
| --- | --- |
| Language | 中文 |
| 基线现状 | worktree 已有：`/invitation`、`/screen`、`/admin`（5 Tab：登录/中奖人/弹幕/轮播图/设置）、后端 6 个 Controller、WS code 1/2、JWT 双角色、DB 7 表 |
| 主仓库增量 | 管理台 10 模块、大屏控制协议 code 1~16、曲库 `media`、站点配置 `site_setting`、`/config/public` 配置下发、8 套邀请函模板与编辑器、大屏展示模板/填充/背景音乐 |
| 架构口径 | **以 worktree 为准**：`Authorization: Bearer <adminToken>`（JWT/ADMIN）、成功码 200、未授权 HTTP 401、越权 HTTP 403、WS `/ws/weddingShow`、统一响应体 `{code,msg,data}`。**不引入**主仓库的 `X-Admin-Token` 与「HTTP 200 + 业务码 403」 |

---

## 1. 背景与移植原则

### 1.1 背景

主仓库（未提交的工作区代码）在本项目最初开源版之上演化出成熟能力：Web 管理台 10 模块、大屏远程控制、曲库/配置三层体系、8 套邀请函模板与可视化编辑器。当前 worktree 的重构基线（Next.js + Spring Boot + JWT）已完成「旧功能等价迁移 + 安全升级」，但只覆盖了主仓库能力的子集。

本轮目标：**以 worktree 架构为基线，把主仓库的全部缺失能力移植过来，功能等价**——兑现「按最新代码的功能重构」。

### 1.2 移植原则

| # | 原则 | 说明 |
| --- | --- | --- |
| R1 | **架构以 worktree 为准** | 鉴权用 JWT Bearer（不用 `X-Admin-Token`）；HTTP 语义用 401/403（不用「200+业务码403」）；统一响应体 `{code,msg,data}` 成功码 200；WS 端点 `/ws/weddingShow` 不变 |
| R2 | **交互语义等价** | 管理台/大屏/邀请函以主仓库的**用户可见行为**为等价基准：同一操作产生同样的界面反馈与广播效果；内部实现（前端框架、包结构）不要求一致 |
| R3 | **接口契约新 goes to `/admin/api/*`** | 主仓库管理台 API 族（`/admin/api/**`）**原样移植路径与参数**，仅鉴权方式换成 JWT Bearer；旧 C 端契约（`/activity/*` 等 21 项）保持不变 |
| R4 | **数据库增量最小化** | 本轮只新增 `site_setting`、`media` 两表（DDL 见 §2 阶段 P1）；既有 7 表结构不动 |
| R5 | **范围以主理人下发的模块清单为准** | README L211 管理台模块表 + 阶段 P1~P4 清单是核对基准；清单外的主仓库能力（视频库、环节台、模板包体系等）进入非目标/待确认，不擅自扩大范围 |
| R6 | **只读参考** | 主仓库目录只读不写；移植在 worktree 内完成 |

### 1.3 「等价」的判定方式

1. **逐模块对照**：以 §2 映射表为清单，每条给出 Given-When-Then 验收标准，QA 按主仓库同类操作的**交互语义**逐条走查（例：主仓库「保存大屏模板后大屏立刻切换」，移植后也必须立刻切换而非刷新生效）。
2. **接口行为对照**：新移植接口以主仓库同路径接口的**请求参数、响应 `data` 形状、边界行为**（如空参数、不存在 id、无大屏在线时 `/image/display` 的报错文案）为准；鉴权头与 HTTP 状态码按 R1 换算。
3. **广播协议对照**：WS 消息按 §3.2 完整语义表核对 `code`、`msg`、`data` 形状；大屏端处理行为按主仓库组件（Announce/Cue/Images/Music 等）的展示语义对照。
4. **回归基线**：移植不得破坏既有 21 项契约与已交付 `/admin` 5 Tab（QA 全量回归）。

---

## 2. 能力盘点与移植映射表

> 落点缩写：`BE` = `server/weddingServer`，`/admin` = `web/src/app/admin`，`/screen` = `web/src/app/screen`，`/invitation` = `web/src/app/invitation`。
> 优先级：P0 必须 / P1 重要 / P2 可选。GWT 均为单行验收标准。

### 阶段 P1：后端能力补齐

| # | 主仓库能力（as-is） | 移植落点（to-be） | 优先级 | 验收标准（Given-When-Then） |
| --- | --- | --- | --- | --- |
| P1-01 | 新增 `site_setting` 表（key/longtext JSON/update_date）与 `media` 表（name/filename/file_type/file_size/media_kind/file_data/group_name/tags/screen_enabled） | `wedding_show.sql` 增补两表 DDL（用 `CREATE TABLE IF NOT EXISTS`，保证脚本重复执行安全）+ Domain/Mapper | P0 | Given 全新空库；When 执行 `wedding_show.sql` 两次；Then 建表成功无报错、既有 7 表数据不被清除。 |
| P1-02 | 管理台 API 族 `/admin/api/**`：`overview`、`activity/list\|save\|delete`、`prize/list\|save\|delete`、`activity/draw`（手动开奖）、`activity/reset`（重置，可清参与记录）、`join/list`、`win/list\|got\|revoke`、`bullet/list\|delete\|clear`、`user/list\|ban`、`image/list\|upload\|delete\|display` | `BE` 新增 `AdminController`（路径/参数/响应形状照主仓库），除复用登录外全部要求 ADMIN JWT Bearer | P0 | Given 携带 ADMIN Token；When 调用上述各接口；Then 请求参数与响应 `data` 形状与主仓库一致，行为（增删改、开奖、撤销）等价。Given 无 Token/过期；When 调用；Then HTTP 401。 |
| P1-03 | 登录签发管理 Token | 复用 worktree 既有 `/manage/login`（JWT `{token,role:"ADMIN",expiresIn:7200}`；2026-10-23 起改 `POST` body `{pwd}`，原 `GET ?pwd=` 已废弃），**不新增** `/admin/api/login` 端点 | P0 | Given 正确密码；When 登录；Then 返回的 Token 可访问全部 `/admin/api/**`。 |
| P1-04 | 概览统计 8 项（活动数/参与人次/中奖记录/已核销/弹幕数/图片数/用户数/封禁数） | `BE` `GET /admin/api/overview` → `AdminOverviewDto`（8 字段） | P0 | Given 有各表样例数据；When 查询概览；Then 8 项计数与 DB 实际一致。 |
| P1-05 | 中奖名单 CSV 导出（按活动筛选、附件下载、中文文件名 RFC 5987） | `BE` `GET /admin/api/win/export?activityId=`（ADMIN），`Content-Disposition` 带 `filename*` | P0 | Given 有中奖记录；When 导出；Then 浏览器下载 CSV，文件名中文正常，内容列与主仓库一致（姓名/奖品/时间/领取状态）。 |
| P1-06 | 站点设置管理：`GET/POST /admin/api/setting/public`（JSON patch 深合并、只传改动字段）、`POST /admin/api/setting/reset` | `BE` 新增 `AdminSettingController` + `SiteSettingService`（覆盖值存 `site_setting` key=public；敏感字段回读脱敏） | P0 | Given 管理台只提交 `{"screen":{"template":"polaroid"}}`；When 保存；Then 其余字段保持原值、响应返回合并后生效配置。When 调 reset；Then 覆盖值清空回到 yaml 默认。 |
| P1-07 | 公开配置下发：`GET /config/public`、`GET /config/public.js`（JS 形式供解析期同步加载）、`GET /config/screen-state` | `BE` 新增 `ConfigController` + `SitePublicConfigService`（`PublicConfigDto`：brand/map/share/features/invite/screen/mini/wechatEnabled 等，形状照主仓库） | P0 | Given 管理台改了婚礼文案与大屏模板；When 无需重启请求 `/config/public`；Then 返回合并后的最新配置；`/config/public.js` 内容为同一份配置的 JS 赋值形式。 |
| P1-08 | 运行时状态 `SiteRuntimeState`（弹幕开关/公告/中奖名单为「意图」持久化到 `site_setting` key=runtime，重启恢复；实时进度类字段只在内存） | `BE` 新增运行时状态组件 + 迁移初始化；`GET /manage/setting` 改为**读运行态**（响应形状不变：`data:boolean`） | P0 | Given 管理台关闭弹幕开关；When 重启后端；Then 弹幕开关仍为关。When 小程序调 `/manage/setting`；Then 返回形状不变、值为运行态。 |
| P1-09 | WS 广播扩展 code 3/4/5/6（清空弹幕/主持人公告/中奖名单/弹幕开关） | `BE` `DefinedCode` 增加 `CLEAR_BULLET(3)`、`ANNOUNCE(4)`、`SHOW_WINNERS(5)`、`BULLET_SWITCH(6)`；广播经 `/ws/weddingShow` | P0 | Given 大屏在线；When 管理端触发对应操作；Then 大屏收到 `{code,data}`，`data` 形状见 §3.2。 |
| P1-10 | 弹幕开关**服务端生效**（不只是前端隐藏） | `BE` `/bullet/sendBullet` 检查运行态，关闭时返回业务负码，文案「弹幕已关闭」 | P0 | Given 弹幕开关已关；When 宾客调 `sendBullet`；Then 被拒收且提示文案明确。 |
| P1-11 | 大屏控制 API：`GET /admin/api/screen/status`（在线台数/previews/弹幕开关/公告/中奖名单展示中）、`POST /bullet-switch`、`/announce`、`/clear-bullet`、`/refresh-image`、`/show-winners` | `BE` 新增 `ScreenController`（范围仅本表 6 项；主仓库其余 screen 子接口见非目标） | P0 | Given 无大屏在线；When 点「清屏」；Then 接口如实返回「当前没有大屏在线」类提示（照主仓库文案语义），不笼统报成功。 |
| P1-12 | 曲库 API：`GET /media/list?kind=&screenOnly=`、`GET /media/raw/{id}`（支持 HTTP Range，可拖进度）、`POST /media/upload\|delete\|rename`、`/media/meta`、`/media/screen-batch` | `BE` 新增 `MediaController` + `MediaService`（本轮只消费 `kind=audio`；表结构保留 video 字段） | P0 | Given 上传 mp3；When 列表查询 `kind=audio`；Then 返回 `MediaMetaDto`（id/name/fileSize/url=`/media/raw/{id}`/durationMs 等）。When `<audio>` 引用 raw 地址拖动进度；Then Range 请求生效。 |
| P1-13 | 图片原始字节直链 `GET /image/raw/{id}` | `BE` `ImageController` 新增（公开读，`Content-Type` 按 file_type），供大屏/管理台 `<img>` 直接引用 | P1 | Given 已上传图片；When `<img src="/image/raw/{id}">`；Then 正常显示，页面不再整块接收 Base64 JSON。 |
| P1-14 | JWT 白名单与角色边界调整 | `BE` `application.yaml` 白名单增加 `/config/**`、`/media/list`、`/media/raw/**`、`/image/raw/**`、`/admin/api/login`（如保留别名）；`/admin/api/**` 其余路径标记 ADMIN | P0 | Given 未携带 Token；When 访问 `/config/public`；Then 200。When 访问 `/admin/api/overview`；Then 401。Given USER Token；When 访问 ADMIN 接口；Then HTTP 403。 |

### 阶段 P2：管理台扩容（`/admin` 新增/增强 Tab）

> 现有 5 Tab（中奖人/弹幕/轮播图/设置 + 登录）保留骨架，按下表扩容；导航改为与主仓库模块一致的分组。

| # | 主仓库模块能力（as-is） | 移植落点（to-be） | 优先级 | 验收标准（Given-When-Then） |
| --- | --- | --- | --- | --- |
| P2-01 | **概览**：8 项统计卡片 | `/admin` 新增「概览」Tab，调 `GET /admin/api/overview` | P0 | Given 有数据；When 打开概览；Then 8 项数字与后端一致，刷新即更新。 |
| P2-02 | **活动与奖品**：活动增删改（名称/code/开奖时间/描述）、奖品增删改（名称/数量/排序） | `/admin` 新增「活动与奖品」Tab，调 `activity/list\|save\|delete`、`prize/list\|save\|delete` | P0 | Given 新建活动并加 2 个奖品；When 保存后重新打开；Then 字段与排序一致。When 删除有奖品的活动；Then 按主仓库语义处理（提示或级联，以主仓库行为为准）。 |
| P2-03 | **开奖**：手动开奖、重新开奖（清空重抽）、重置（可一并清空参与记录） | `/admin` 新增「开奖」Tab，调 `activity/draw`、`activity/reset`，高危操作二次确认 | P0 | Given 已开奖活动；When 点「重新开奖」并确认；Then 旧中奖记录清除、按奖品重新随机分配，小程序状态随之变化。 |
| P2-04 | **中奖名单**：按活动筛选、标记已领取/取消、撤销单条中奖记录、CSV 导出 | `/admin` 升级现有「中奖人」Tab（WinnersTab）：筛选/撤销/导出为新增；调 `win/list`、`win/got`、`win/revoke`、`win/export` | P0 | Given 撤销某条中奖；When 确认后；Then 该用户恢复「已加入未开奖」语义可再次抽奖（与主仓库一致），名单即时减一行。When 点导出；Then 下载 CSV。 |
| P2-05 | **弹幕管理增强**：分页（含总数）、关键词搜索、删除单条、批量清理（all/banned/keyword）、封禁/解禁、只看未封禁 | `/admin` 升级「弹幕」Tab（BulletsTab），调 `bullet/list`（keyword/flag/PageResultDto）、`bullet/delete`、`bullet/clear`、`bullet/banUserByBulletId` | P0 | Given 输入关键词；When 搜索；Then 后端按内容/昵称匹配分页返回。When 批量清理 scope=banned 并二次确认；Then 被封禁用户的弹幕从 DB 删除，数量反馈准确。 |
| P2-06 | **图片墙增强**：多选上传、缩略图预览、删除、一键推送 | `/admin` 升级「轮播图」Tab（ImagesTab）：多选串行上传与结果反馈；改用 `/image/raw/{id}` 展示缩略图 | P0 | Given 一次选 5 张图；When 上传；Then 逐张成功/失败结果可见，成功者入列；推送后 `/screen` 5s 内刷新。 |
| P2-07 | **曲库**：多选上传、试听（可拖进度）、改名、删除、一键设为邀请函/大屏背景音乐、列表标注「正在被谁使用」 | `/admin` 新增「曲库」Tab，调 `/media/*` + `/admin/api/setting/public`（写 `invite.musicUrl` / `screen.musicUrl`） | P0 | Given 曲库有 2 首歌且大屏正用第 1 首；When 列表渲染；Then 第 1 首标「大屏使用中」。When 把第 2 首设为大屏音乐；Then `/screen` 立即换歌（经 `UPDATE_IMG` 广播重拉配置）。 |
| P2-08 | **用户**：分页列表、按昵称/openid 搜索、封禁/解禁 | `/admin` 新增「用户」Tab，调 `user/list`（keyword/onlyBanned）、`user/ban` | P0 | Given 搜索某 openid 前缀；When 搜索；Then 精确命中该用户。When 封禁；Then 其在弹幕管理中显示禁言态、无法再发弹幕。 |
| P2-09 | **大屏控制**：在线台数、弹幕开关、主持人公告、清屏、刷新图片墙、推送中奖名单、展示模板（full/frame/polaroid/kenburns）、切换动画（fade/slide/cube/flip/coverflow/random）、照片填充方式（auto/cover/blur/contain）、大屏背景音乐（曲目/音量/开关） | `/admin` 新增「大屏控制」Tab；模板/动画/填充/音乐经 `setting/public` 保存（触发 `UPDATE_IMG` 广播），开关/公告/清屏/推名单经 `/admin/api/screen/*` | P0 | Given 大屏在线；When 切换展示模板为 polaroid 并保存；Then 大屏 3s 内切换为新模板，无需刷新。When 设置公告文本；Then 大屏顶部出现横幅；清空公告则消失。When 关弹幕开关；Then 大屏停止滚动新弹幕且小程序发送被拒。 |
| P2-10 | **邀请函配置**：配色模板、照片（从图片库挑选并排序）、背景音乐（曲库或外链）、婚礼文案、微信分享卡片、地图选点（详见阶段 P4 编辑器） | `/admin` 新增「邀请函」Tab（编辑器容器），调 `setting/public`（`invite.*`）+ 地图选点组件 | P0 | Given 从图片库选 3 张并拖动排序；When 保存；Then `/invitation` 按新顺序渲染。当改标题/文案；Then 分享卡片与页面标题同步生效。 |
| P2-11 | 现有「设置」Tab（只读发弹幕开关） | **合并进「大屏控制」**（弹幕开关升级为可写、且服务端生效），移除独立设置 Tab | 优化/P1 | Given 旧设置 Tab 移除；When 打开 `/admin`；Then 弹幕开关在大屏控制内可读写；小程序 `/manage/setting` 语义不变。 |
| P2-12 | 管理台导航分组与登录态沿用 | `/admin` `AdminShell` Tab 扩为：概览/活动与奖品/开奖/中奖名单/弹幕/图片墙/曲库/用户/邀请函/大屏控制（单页 Tab，沿用 docs/03 的路由决策）；全部请求经 `useAdminAuth` + Bearer | P0 | Given 已登录；When 切换 10 个 Tab；Then 无整页刷新、无 401；Given Token 过期；When 任一请求 401；Then 回登录页并提示「登录已过期，请重新登录」。 |

### 阶段 P3：大屏增强（`/screen`）

| # | 主仓库能力（as-is） | 移植落点（to-be） | 优先级 | 验收标准（Given-When-Then） |
| --- | --- | --- | --- | --- |
| P3-01 | WS code 3/4/5/6 处理（清屏/公告/中奖名单/弹幕开关） | `/screen` WebSocket 层新增 4 类消息分发 | P0 | Given 大屏在线；When 收到 code=3；Then 当前弹幕全部清空。code=4 显示/关闭公告横幅；code=5 显示/关闭中奖名单层；code=6 停止/恢复弹幕滚动。 |
| P3-02 | 主持人公告条（常挂展示，层级压过照片与弹幕） | `/screen` 新增 `Announce` 组件 | P0 | Given 公告已设置；When 大屏刷新或断线重连；Then 公告仍在（经 `/config/screen-state` 拉齐）。 |
| P3-03 | 中奖名单展示（`[{userName,prizeName}]`，空数组关闭） | `/screen` 新增中奖名单层 | P0 | Given 推送 3 名中奖人；When 广播到达；Then 名单按主仓库版式展示；推空数组即关闭。 |
| P3-04 | 状态拉齐：每次连上 WS（首开/重连/刷新）都调 `GET /config/screen-state` | `/screen` 连接建立钩子中拉取运行态 | P0 | Given 公告挂起时大屏浏览器刷新；When 页面重载完成；Then 公告/中奖名单/弹幕开关状态与后台一致（双保险语义）。 |
| P3-05 | 大屏背景音乐：曲目来自 `screen.musicUrl`（曲库）、音量、开关、首次交互开启提示、右下角静音小图标（M 键） | `/screen` 升级现有 `MusicPlayer` 为配置驱动 | P0 | Given 曲库选曲并开开关；When 首次打开大屏；Then 显示「点击屏幕任意位置开启背景音乐」，点击后播放；音量与开关改后经广播即时生效。 |
| P3-06 | 展示模板：full 全屏 / frame 相框卡片 / polaroid 拍立得 / kenburns 缓慢推近 | `/screen` 轮播组件按 `screen.template` 渲染四种版式 | P0 | Given 依次切换 4 种模板；When 保存后大屏重拉配置；Then 版式立即变化且无布局错乱（1080p 与 4K 各验一次）。 |
| P3-07 | 切换动画：fade/slide/cube/flip/coverflow + random（随机入场 CSS 动画） | `/screen` 轮播按 `screen.effect` 切换；random 以 fade 打底随机入场动画（数据驱动绑定，规避克隆节点丢类问题） | P0 | Given effect=random；When 连续切换 5 次；Then 每次入场动画可辨且不相同，无「动画偶发丢失」。 |
| P3-08 | 照片填充方式：auto 智能（阈值 0.8）/ cover / blur / contain，视口自适应 | `/screen` 图片渲染按 `screen.fit` 计算 | P0 | Given 混合横竖图；When fit=auto 在 16:9 屏；Then 横拍 3:2 铺满裁切、竖图完整显示两侧模糊补底；窗口尺寸变化后重算。 |
| P3-09 | 图片源改直链 `/image/raw/{id}`（替代 Base64 JSON 整包） | `/screen` 轮播数据源切换（列表契约不变，仅展示 URL 化） | 优化/P1 | Given 20 张高清图；When 打开大屏；Then 首屏出图时间明显优于 Base64 整包加载，无卡顿。 |
| P3-10 | 断线提示与在线台数：断线超 5s 左下角「与后台的连接已断开」；管理台显示在线台数 | `/screen` 断线提示组件；在线台数在 `/admin` 大屏控制 Tab（来自 `screen/status`） | P1 | Given 掐断大屏网络；When 超过 5s；Then 大屏出现断线提示，恢复后自动重连并拉齐状态、提示消失。 |
| P3-11 | 大屏访问密码（服务端比对、`passwordRequired` 下发、sessionStorage 记忆、不进公开配置明文） | `/screen` 新增密码门 + `BE` `POST /config/screen-verify` | P1 | Given 已设置大屏密码；When 打开 `/screen`；Then 先出密码门，校验通过后记入 sessionStorage 刷新免输；密码明文永不下发。 |

### 阶段 P4：邀请函体系（`/invitation` + 编辑器）

| # | 主仓库能力（as-is） | 移植落点（to-be） | 优先级 | 验收标准（Given-When-Then） |
| --- | --- | --- | --- | --- |
| P4-01 | 配置驱动：邀请函不再硬编码文案/照片/音乐/坐标/AK，全部来自 `/config/public`（含 `/config/public.js` 解析期同步加载 + `document.write` 注入百度地图主脚本的时序约束） | `/invitation` 改造为配置驱动渲染；加载时序方案由架构师定（见 §6-Q7），**必须保留「解析期同步加载」约束** | P0 | Given 管理台改新郎新娘姓名与婚期；When 邀请函刷新；Then 无需重新构建即展示新文案。When 部署在无外网环境；Then 除地图外功能完整（地图区显示说明文案而非白屏）。 |
| P4-02 | 8 套静态模板：chinese/cream/film/forest/garden/ins/modern/night（`frontend/invite/<模板>/index.html`） | `/invitation` 按 `invite.template` 渲染对应模板（Next.js 实现或等价移植方案由架构师定） | P0 | Given 8 个模板值；When 逐一切换保存并打开邀请函；Then 8 套视觉与主仓库对应模板一致、翻页/动画/打字机行为正常。 |
| P4-03 | 婚礼文案字段：新郎/新娘/结婚日期/日期短文案/地点/详细地址/联系方式/标题/农历自动换算 | `/invitation` 文案区读 `brand.*` + `invite.copy.*`；农历由前端 `lunar.js` 换算（只填阳历） | P0 | Given 只填阳历婚期；When 打开邀请函；Then 农历行自动换算显示，与主仓库一致。 |
| P4-04 | 邀请函照片：`invite.photos[]`（从图片库挑选 + 排序 + `photoFocal` 焦点），兜底本地素材 | `/invitation` 照片墙按配置渲染；无配置时用本地兜底图 | P0 | Given 配置 0 张照片；When 打开；Then 显示兜底素材不空白。 |
| P4-05 | 邀请函背景音乐：`invite.musicUrl`（曲库地址或外链）+ 开关，兜底本地 mp3 | `/invitation` 音乐组件配置驱动 | P0 | Given 曲库设歌 A；When 打开邀请函；Then 播放歌 A；设为外链时同样生效。 |
| P4-06 | 百度地图页：BD-09 坐标/缩放/标注名/地点详址 + AK 未配置时显示说明 | `/invitation` 地图屏按 `map.*` 渲染（BMap） | P0 | Given 管理台地图选点保存；When 打开邀请函；Then 地图中心/缩放/标注与后台一致；AK 缺失时显示说明行。 |
| P4-07 | 微信分享卡片配置化：`share.title/desc/link/imageUrl` 覆盖 yaml 默认 | `/invitation` 分享模块读配置（`/wxconfig/getH5Config` 保留，配置合并） | P0 | Given 管理台改分享标题；When 真机分享；Then 卡片显示新标题。 |
| P4-08 | 编辑器：照片/文字/音乐/地图标签页 + 真机比例（390×844）实时预览（同源 iframe `?__edit=1`、槽位高亮双向呼应、命中测试 `elementsFromPoint`、编辑态动画跳终态） | `/admin`「邀请函」Tab 内嵌编辑器（预览指向 `/invitation`） | P0 | Given 编辑器改照片顺序；When 预览未刷新；Then 对应槽位立即变化；点击预览中照片可反向选中左侧行。 |
| P4-09 | 地图选点组件：点选/拖动/搜索/反查地点名/坐标回填（iframe `map-picker` 等价方案，AK 经 URL 参数进 iframe） | `/admin` 邀请函编辑器内地图选点 | P0 | Given 点击地图某点；When 保存；Then `map.longitude/latitude/placeName` 更新且邀请函地图跟过去（BD-09，无需换算）。 |
| P4-10 | 视频邀约：`invite.videoUrl`（仅支持视频板块的布局显示该标签页） | 编辑器「视频」页 + `/invitation` 视频板块 | P1 | Given 选 classic 模板；When 打开编辑器；Then 无视频标签页（与主仓库一致）；选支持的模板时出现。 |
| P4-11 | 模板库：8 套内置静态模板可预览、可选用（即 P4-02 的模板在管理台以库形式呈现） | `/admin` 邀请函 Tab 内「模板选择器」（缩略图 + 名称） | P0 | Given 打开模板选择器；When 选 night；Then 邀请函切换为 night 且预览同步。 |
| P4-13 | ★ **私密邀请（访问口令）**（2026-10-24 新增） | 管理台「公共设置 → 访问口令」设口令 ⇒ 服务端哈希落库（`AccessCodeCrypto`，pepper 抗彩虹表）、公开配置只带 `accessCodeHash`；宾客端门由 `invite-common.js`（静态 8 模板）/ `AccessGate.tsx`（classic）渲染，校验走 `POST /invite/unlock`（服务端比较 + 同 IP 60s≤6 次限流）；解锁记忆按哈希做 localStorage key（换口令即失效） | P0 | Given 设了口令；When 未解锁访客打开；Then 全屏口令屏；输对进、输错拦；管理台只能看「有没有锁」。验收：`verify-invite-lock.mjs`。 |
| P4-14 | ★ **一键拨号**（2026-10-24 新增） | `brand.contact` 像电话号码（7~15 位）时，模板结尾 / classic 第 6 屏 / 手写页 `data-site="contact"` 渲染 `tel:` 链接（`site-config.js` 的 `applyContact` + `invite-tpl.js` closing + `Section6.tsx` 三处同一判定）；姓名形态只显示文字 | P1 | Given 填电话号码；When 打开；Then 三处布局都是可点 `tel:`；填姓名时无链接。验收：`verify-invite-dial.mjs`。 |
| P4-12 | ★ **一客一链接 / 送呈专属姓名**（2026-10-22 新增能力，非主仓库移植项） | URL `?to=姓名` ⇒ 封面「谨呈 · 姓名」（`invite-common.js` 轮询锚点注入，8 套静态模板通用；classic 走 `GuestSalute.tsx`）；回执表单「称呼」预填（`invite-forms.js`，mine 优先）；管理台「一客一链接」卡片批量生成链接（`GuestLinkCard.tsx`） | P0 | Given 管理台生成 `?to=张三` 链接；When 微信打开；Then 封面显示「谨呈 张三」、回执称呼预填张三；无参数时页面与此前完全一致；布局跳转/壳页分流均透传查询串。验收：`verify-invite-guest-link.mjs`。 |

---

## 3. 鉴权与协议对齐说明

### 3.1 X-Admin-Token → JWT Bearer 映射口径

| 维度 | 主仓库（as-is） | worktree 移植后（to-be） | 对交互的影响 |
| --- | --- | --- | --- |
| 凭证携带 | `X-Admin-Token` 请求头（兼容 `?token=` 查询参数） | `Authorization: Bearer <adminToken>` | 前端 `request.ts` 已支持注入，**无交互差异**；`?token=` 兼容不移植（无小程序管理场景需求，见 §6-Q8） |
| 登录端点 | `GET /admin/api/login` | 沿用 `/manage/login`（已实现；2026-10-23 起 `POST` body `{pwd}`），不新增端点 | 无影响 |
| Token 形态 | `base64url(过期时间).HMAC(管理密码派生)` | JWT（HS256，`jwt.secret`，role=ADMIN） | 无交互差异；改密码使旧 Token 失效的语义在 JWT 下由「secret 不变、密码在登录时校验」近似等价——**注意**：主仓库「改密码即全端失效」在 JWT 方案下不成立，Token 到期（2h）或后端重启前仍有效，属可接受差异（见 §6-Q9） |
| 失效响应 | HTTP 200 + 业务码 403 | HTTP 401（未登录/过期）、HTTP 403（已登录但角色不足） | 前端 401 处理已就绪（`useAdminAuth`/`setUnauthorizedHandler`）；管理台交互不变 |
| TTL | `site.admin.token-ttl-seconds`（默认 7200） | `jwt.admin-expire`（已为 7200） | 无差异 |
| 保护范围 | `/admin/api/**`（除 login）+ 旧管理写接口 | 同左（旧 5 个管理写接口已在 JWT 体系内） | 无差异 |
| 公开读接口 | `/bullet/getBulletList`、`/manage/setting`、`/image/list`、`/image/raw/{id}`、`/config/public` 等不保护 | 同左白名单 | 保证宾客端不受影响 |

### 3.2 WebSocket `/ws/weddingShow` 消息语义表（沿用主仓库 data 形状）

**本轮移植范围（code 1~6）**：

| code | 含义 | data 形状 | 主仓库 as-is | 本轮处置 |
| --- | --- | --- | --- | --- |
| 1 | 新弹幕 | `{text, nickName, url}` 的 JSON 字符串 | 已有 | 保留（不变） |
| 2 | 图片墙有变动（大屏重拉配置与图片） | — | 已有 | 保留；并承载「大屏模板/动画/填充/音乐」变更后的重拉（复用主仓库 `setting/public` 保存触发逻辑） |
| 3 | 清空弹幕 | — | 新增 | P0 移植；大屏清空当前飘动弹幕 |
| 4 | 主持人公告 | 公告文本字符串；空串=关闭 | 新增 | P0 移植；同时写入运行态（`/config/screen-state` 可拉齐） |
| 5 | 展示中奖名单 | `[{userName, prizeName}]` JSON；空数组=关闭 | 新增 | P0 移植；同时写入运行态 |
| 6 | 弹幕开关 | `"true"` / `"false"` | 新增 | P0 移植；同时写运行态并使 `/bullet/sendBullet` 服务端拒收 |

**主仓库已有但本轮范围外（仅登记，供后续增量裁剪；data 形状以主仓库 `DefinedCode` 为准）**：

| code | 含义 | 本轮处置 |
| --- | --- | --- |
| 7 | 播放/停止视频（瞬时指令） | 不移植（视频库在非目标，见 §5-N1） |
| 8 | 环节台切换 | 不移植（环节台在非目标，§5-N2） |
| 9 | 照片墙翻页进度广播 | 不移植（照片墙指挥在非目标，§5-N3） |
| 10 | 媒体播放跳转 | 不移植（§5-N3） |
| 11 | 推送指定音乐 | 不移植（大屏换歌走「设为背景音乐 + code 2 重拉」路径，等价满足模块清单） |
| 12 | 背景音乐远程走带 | 不移植（§5-N3） |
| 13 | 视频远程走带 | 不移植（§5-N1） |
| 14 | 照片墙暂停/继续 | 不移植（§5-N3） |
| 15/16 | 资源缓存同步/清理 | 不移植（§5-N4） |

> 大屏端对未知 code 应**忽略不报错**（向后兼容惯例），移植时保留该容错。

---

## 4. 配置三层口径（移植后如何落地）

主仓库「婚礼内容 / 部署环境 / 结构默认值」三层在本 worktree 的落地：

| 层 | 主仓库 | worktree 落地 |
| --- | --- | --- |
| **婚礼内容**（换一场婚礼要改的） | 管理台 → `site_setting` 表（覆盖值，深合并 yaml，即改即生效不重启） | 同口径移植：`site_setting` key=`public` 存 JSON patch；`GET/POST /admin/api/setting/public` + `/reset`；最终下发配置 = `application.yaml` 默认值 深合并 覆盖值。前端经 `/config/public` 获取，**改完不重启不重构建** |
| **部署与环境**（这台机器相关的） | 根目录 `.env`（`SITE_ADMIN_PASSWORD`、微信凭据、`MYSQL_*`、CORS 白名单等，不进仓库） | worktree 无 Node 启动器：环境变量直接注入 JVM（`application.yaml` 中 `${SITE_ADMIN_PASSWORD:}` 占位形式，与主仓库同构）；`web/` 继续用 `NEXT_PUBLIC_API_BASE_URL` / `NEXT_PUBLIC_WS_URL`。敏感项（管理密码、微信 secret、地图 AK）**不设默认值**：未配置时管理台明确拒绝登录、地图区显示说明（沿用主仓库语义） |
| **结构与默认值** | `application.yaml` 的 `site:` 段（只声明有哪些项，不含真实值） | worktree `application.yaml` 新增 `site:` 段：`activity-code`、`brand.*`、`map.*`、`share.*`、`admin.password/token-ttl-seconds`、`features.send-bullet`、`screen.*`；既有 `jwt:`、`token.wechat.*`、`admin-password` 等旧键**保留兼容或并入 `site:` 段**（口径由架构师定，见 §6-Q10） |

配套约束（照主仓库语义移植）：

1. **音乐不进配置**：配置只存曲目地址 `invite.musicUrl` / `screen.musicUrl`（形如 `/media/raw/{id}`），同一首歌可同时被大屏与邀请函引用；
2. **大屏密码绝不进公开配置**：`PublicConfigDto` 无密码字段，仅下发派生布尔 `passwordRequired`；管理台回读覆盖值时抹掉明文；
3. **保存副作用**：`setting/public` 保存含 `screen` 展示类字段时广播 code=2 让在线大屏重拉；仅改「静默字段」（密码、视频循环/静音类）不广播；
4. **配置自检**：后端启动时把未配置的关键项（管理密码、AK、坐标、微信凭据）列在日志里。

---

## 5. 非目标（本轮明确不移植，均给默认建议）

| # | 主仓库能力 | 默认建议 | 理由 |
| --- | --- | --- | --- |
| N1 | **视频库与视频推送**（`media_kind=video` 的 UI、`POST /admin/api/screen/video`、WS code 7/13、`VideoOverlay.vue`） | 不移植；`media` 表保留 `media_kind` 字段为未来留位 | 不在主理人模块清单内；独立大块能力，宜单独立项 |
| N2 | **环节台**（`CueController`、cue 配置、WS code 8、`SiteRuntimeState.cueActive`） | 不移植 | 不在模块清单内 |
| N3 | **照片墙指挥/实时进度/媒体走带**（`ScreenPhotoConductor`、`ScreenClockService`、`/photo-jump`、`/photo-ctrl`、`/media-seek`、`/music-ctrl`、`live-state` 轮询、WS code 9/10/12/14） | 不移植；P3 的模板/动画/填充/音乐已满足模块清单的「展示模板/切换动画/填充方式/背景音乐（曲目/音量/开关）」 | 属「远程遥控器」级增强，非清单要求；`/admin/api/screen/status`（在线台数）仍在 P0 范围 |
| N4 | **资源缓存同步**（Cache Storage、WS code 15/16、`cache-sync.ts`/`offline.ts`） | 不移植 | 现场网络优化项，非清单要求 |
| N5 | **模板包/创建模板/邀请函实例/快照短链**（`TemplateController`、`TemplateComposer`、`Invitation/TemplateVersion/TemplateField/InvitationSnapshot` 域、`SnapshotController /s/**`、ZIP 上传与版本发布） | 不移植（「模板库」本轮取「8 套内置静态模板 + 选择器」口径，见 §6-Q1） | 体系庞大（含运行时建表与渲染服务），与「8 套静态模板」是两代方案；主理人清单中的编辑器五标签页不依赖模板包体系 |
| N6 | **出席回执 RSVP 与留言板**（`InviteGuestController`、`AdminInviteController`、`InviteRsvp/InviteComment`） | **RSVP 已于 2026-10-21 补全**（推翻原「不移植」结论：`invite-forms.js` 的表单 UI 一直在，服务端却是零实现，宾客点提交只会 401）；**留言板（comments）仍不移植**，`commentsEnabled` 默认已改 false，等端点落地再翻回 | RSVP 是邀请函的核心交互（新人要名单、宾客要回执）；留言板缺后端，开关默认关住不承诺 |
| N7 | **小程序头像体系**（`AvatarController`、`POST /wx/avatar`、`chooseAvatar`/`type=nickname`、`ensureProfile` 引导） | 不移植（小程序本轮零改动） | 不在模块清单内 |
| N8 | **部署物与工程脚本**（`deploy/nginx.conf`、`docker-compose.yml`、`scripts/serve-web.mjs`、`npm run dev/e2e/smoke` 体系、H2 本地库） | 不移植；worktree 保持自身 Next dev / mvn 工作流；「新增后端路径同步改 4 处代理」的坑以文档形式提醒架构师（若同域反代需覆盖 `/config/**`、`/media/**`、`/image/raw/**`、`/admin/api/**`、`/ws/**`） | worktree 部署形态独立（PRD Q9 旧口径：前后端分别部署，Next.js 静态导出或 Node 运行） |
| N9 | **RuntimeMigration v1→v2 历史数据迁移**（`site_setting` runtime key 格式升级） | 不移植（worktree 无历史数据；`SiteRuntimeState` 直接按 v2 形状落地；建表用 `CREATE TABLE IF NOT EXISTS` 保证幂等） | 无存量可迁 |
| N10 | **mock openid 本地调试**（`site.debug.mock-wx-openid`） | 不移植（worktree 已有本地联调方式） | 避免引入「万能身份」面 |

---

## 6. 待确认问题

| # | 问题 | 默认取值建议 |
| --- | --- | --- |
| Q1 | 「模板库」口径：仅 **8 套内置静态模板 + 管理台选择器**，还是包含主仓库的**模板包/创建模板/版本发布/邀请函实例/快照**全体系（`TemplateController` 等 6 个域对象 + 运行时建表）？ | **仅 8 套静态模板 + 选择器（P0）**；模板包全体系列为非目标 N5，待主理人裁决是否另立项。理由：清单中编辑器五标签页不依赖模板包体系，全量移植工作量约为本轮其余部分之和。 |
| Q2 | RSVP 出席回执与留言板是否本轮移植？ | **RSVP：已移植**（2026-10-21，见 N6 行）；`commentsEnabled` 随结构下发且被 `invite-forms.js` 消费，留言板不移植、默认关。 |
| Q3 | 视频库与视频推送是否本轮移植？ | **不移植**（非目标 N1）。 |
| Q4 | 图片展示形态：新增 `/image/raw/{id}` 直链（P1-13/P3-09）后，`/image/list` 的 Base64 `fileData` 字段是否保留？ | **保留**（契约不变，宾客端小程序仍依赖）；Web 大屏与管理台渐切直链。 |
| Q5 | 大屏访问密码（`/config/screen-verify` + 密码门）是否本轮移植？下发清单未列，但属主仓库大屏现役能力。 | **移植（P3-11，P1）**：成本低、现场防误触价值高；若主理人裁剪则一并去掉。 |
| Q6 | worktree 现有 `/invitation`（视觉等价旧 classic 的 Next 实现）与 8 套模板的关系？ | **保留现有实现作为其中一套模板的 Next 渲染分支**，另 7 套按主仓库视觉移植；避免推倒重做动画时间轴。模板渲染的组织方式（每模板一个路由段 vs 单路由条件渲染）由架构师定。 |
| Q7 | Next.js 下 `/config/public.js` **解析期同步加载**与百度地图主脚本 `document.write` 注入的时序约束如何落地（主仓库靠静态页 + `<script>` 同步；Next.js 的 SSR/head 注入行为需验证）？管理台地图选点是否沿用 iframe `map-picker` 等价方案？ | **交架构师在任务 #14 定**：倾向「`/invitation` head 内同步 `<script src={API_BASE}/config/public.js>` + 解析期 `document.write` BMap」+「管理台地图选点用 iframe」。本 PRD 只锁定行为约束：地图必须在解析阶段拿到 AK 与主脚本，异步 fetch 后插 script 的写法**禁止**（主仓库已验证必空白）。同域部署建议（同一域名反代 Next 与 Boot）作为推荐项一并评估。 |
| Q8 | 主仓库管理 Token 的 `?token=` 查询参数兼容是否移植？ | **不移植**（worktree 无该消费场景），仅保留 Header 方式。 |
| Q9 | 主仓库「改管理密码 → 所有旧 Token 立即失效」语义，JWT 方案下不成立（Token 到期/重启前仍有效）。是否接受？ | **接受**（差异窗口 ≤ 2h）；若不接受，需在登录校验处加「密码版本号入 Token Claims」，属后端小改，由架构师评估（本轮按接受口径）。 |
| Q10 | worktree 既有配置键（`token.wechat.*`、`share.*`、`admin-password`）与新 `site:` 段的关系？ | **并入 `site:` 段统一口径**（`site.share.*`、`site.admin.password` 等），旧键保留一个版本期的兼容读取；具体由架构师定，PRD 只要求「三层口径成立 + 敏感项无默认值」。 |
| Q11 | `media` 文件存储介质：主仓库 `media.file_data` 注释为「大文件只落盘，这里是空数组」。worktree `image` 表是 longblob 存库。曲库按哪种口径？ | **沿用主仓库口径：音频落盘 + DB 存元数据**（避免 longblob 受 `max_allowed_packet` 限制、音频体积大）；`file_data` 字段保留但存空值以维持表结构同构。最终由架构师确认实现成本。 |
| Q12 | 弹幕关闭时 `/bullet/sendBullet` 的提示文案？ | 「弹幕已关闭」（服务端拒收，负码 -1 族）；小程序端展示该 `msg` 即可，无需发版。 |

---

## 附录 A：移植范围速览（供排期）

| 阶段 | 条目 | P0 | P1/优化 | 新增后端端点数（约） |
| --- | --- | --- | --- | --- |
| P1 后端能力补齐 | 14 | 13 | 1 | ~30 |
| P2 管理台扩容 | 12 | 11 | 1 | 0（纯前端） |
| P3 大屏增强 | 11 | 8 | 3 | 1（screen-verify） |
| P4 邀请函体系 | 11 | 10 | 1 | 0（复用 config/media） |

> 新增表：`site_setting`、`media`（2 张）。既有 21 项 C 端契约与已交付 `/admin` 能力**回归不破坏**（QA 全量回归基线）。

---

*（本文档为移植增量 PRD；旧 PRD `docs/01-prd.md`、`docs/03-prd-admin.md` 与架构文档中不冲突的约定继续有效。接口形状以主仓库代码为准、鉴权与 HTTP 语义以 worktree 口径为准。）*
