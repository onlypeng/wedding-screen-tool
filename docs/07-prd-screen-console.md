# WeddingShow 增量 PRD · 大屏控制台对齐《大屏控制操作逻辑》

> 文档类型：增量 PRD（只描述 `/admin` 大屏控制台相对参考实现与设计文档的**缺口**）
> 版本：v1.0
> 作者：许清楚（产品经理）
> 唯一功能口径：`D:/MyDatas/Projects/WeddingShow/docs/大屏控制操作逻辑.md`（171 行，11 节 + 附表）
> 参考实现（只读）：主仓库 `frontend/admin/`（index.html / js/admin.js / css/admin.css）、后端 `ScreenController`/`CueController`/`MediaController`/`ConfigController` 及 service、`docs/大屏控制器服务架构梳理.md`
> 参考站点：`http://localhost:8080/admin/`（密码 admin123）；本工程后端 8899 / 前端 3000（勿杀）
> 状态：待评审 → 下游：架构师

| 项目信息 | 内容 |
| --- | --- |
| Language | 中文 |
| 落点 | `web/src/components/admin/ScreenControlTab.tsx`（当前 631 行）+ 新增子组件；`server/weddingServer` ScreenController/CueController/ConfigController/MediaController |
| 鉴权口径 | 全部管理接口 `Authorization: Bearer <adminToken>`（JWT/ADMIN）；统一响应体 `{code,msg,data}` 成功码 200；未授权 401 / 越权 403（**不用** `X-Admin-Token`，不用「200+业务码403」） |
| 大屏端差异 | 大屏为本工程 `web/` 的 Next.js `/screen`（参考实现是 Vue3）；WS 端点沿用 `/ws/weddingShow` |
| 既有基线 | WS code 1~6、`/admin/api/screen` 6 端点、`/media` 7 端点、`/config` 4 端点、`PublicScreen` 10 字段 |

---

## 0. 范围反转声明（重要）

此前 `docs/05-prd-port.md`（移植 PRD）将以下能力列为**非目标（N1~N4 + 控制器生命周期）**，本次按用户指示**全部纳入范围**，本 PRD 覆盖旧结论：

| 旧编号 | 旧结论 | 本次口径 |
| --- | --- | --- |
| N1 视频库与视频推送 | 非目标 | **纳入**（文档 §5 视频控制台） |
| N2 环节台 / 环节编排 / 仪式模式 | 非目标 | **纳入**（文档 §6、§10） |
| N3 照片墙指挥 / 媒体走带（photo-jump/media-seek/music-ctrl/live-state/WS 9/10/12/14） | 非目标 | **纳入**（文档 §4、§7 走带） |
| N4 资源缓存同步（Cache Storage / WS 15/16） | 非目标 | **纳入候选**（文档 §2；本 PRD 建议分期或裁剪，见 §6/§7） |
| 控制器生命周期（ACTIVE/IDLE/FROZEN） | 非目标 | **纳入候选**（文档 §3 状态带；建议三期，见 §6/§7） |

> 上一轮移植已完成 WS code 1~6、screen 6 端点、media/setting 端点、大屏侧公告/名单/密码门/音乐/模板动画填充 —— 本轮在此之上**补全控制台**。

---

## 1. 背景与目标

### 1.1 背景

本工程 `/admin` 的「大屏控制」Tab 目前是一个**纵向堆叠的简化版**：状态药丸 + 快捷控制 + 展示配置三块，无网格布局、无实时预览、无音乐/视频/图片控制台走带、无环节编排、无背景样式、无缓存操作、无大屏密码弹窗。而参考实现的控制台是一块 **3 列方块网格（`.blk-grid`）**，含 6 张卡片与多个弹窗，是现场操作的主界面。

用户要求：**严格对齐《大屏控制操作逻辑》文档，把控制台与相关功能补全。**

### 1.2 目标（正交）

1. **界面对齐**：3 列网格布局与 6 张卡片视觉顺序、状态带 2×2、各弹窗字段/按钮与文档一致。
2. **直控对齐**：音乐/视频/图片控制台的走带（进度跳转、传输按钮、循环、静音、音量）点击即实时下发大屏。
3. **推送对齐**：环节编排、仪式模式按「写入状态 + WS 广播」语义执行。
4. **数据同步对齐**：`/screen/status` 实时刷新（WS 推送为主、轮询降级），`patchScreenCfg` 改动即时生效，配置持久化到 `setting/public`。

### 1.3 成功标准（可验收）

| 编号 | 成功标准 | 验收方式 |
| --- | --- | --- |
| SC-1 | 控制台呈现 3 列网格，6 张卡片视觉顺序严格为：预览→现场快捷→环节编排→图片控制台→音乐控制台→视频控制台；≤1024px 收 2 列、≤760px 收 1 列 | 目视 + 响应式缩放 |
| SC-2 | 页头 5 个快捷（刷新状态/复制大屏地址/缓存大屏资源/清理缓存/大屏密码）均可用；状态带 2×2 四项（大屏连接/观众弹幕/控制器生命周期/活动）实时刷新 | 手工 + 参考站点对照 |
| SC-3 | 音乐控制台：进度条可点击/拖动跳转、⏮⏸⏭⏹ 生效、循环四态轮换、静音还原音量、音量防抖直发；从媒体库导入并形成播放列表 | 双端（控制台↔`/screen`）联调 |
| SC-4 | 视频控制台：选片网格单击选中/双击播放、播放选项 5 开关即时生效；大屏视频层按整屏/窗口两种方式播放并受静音/循环控制 | 双端联调 |
| SC-5 | 环节编排：点环节按钮即 `start`、仪式模式三态切换、仪式设置弹窗保存后切入生效、编辑环节增删改绑定保存即下发且重启不丢 | 双端联调 + 重启后端验证 |
| SC-6 | 图片控制台：三联缩略走带（上一张/当前/下一张）+ 跳转；样式弹窗模板/动画/节奏（自定义 2–60s）/填充/高级过渡毫秒「✓生效」统一下发 | 双端联调 |
| SC-7 | 现场快捷：弹幕开关（关闭二次确认）/清空/恢复默认（已默认时禁用）；公告推送+位置；中奖展示切换；背景 6 种 + 纯色取色器 + 应用 | 双端联调 |
| SC-8 | 大屏密码弹窗：设置/关闭/二次确认/会话记忆；明文永不下发 | 真机 + 抓包 |
| SC-9 | 任何控制台操作后，`/screen` 在 3s 内出现对应效果；无大屏在线时给出「当前没有大屏在线」类明确提示 | 双端联调 + 断连演练 |

---

## 2. 逐节映射与缺口表（核心）

> 现状口径：**已实现**＝功能与文档一致；**部分**＝有部分能力但缺关键交互或字段；**缺失**＝无。
> 优先级：P0 必须（对齐文档核心）/ P1 重要 / P2 可裁剪或推迟。

### §1 控制台总览（3 列网格）

| # | 文档操作项 | 参考实现位置 | 本工程现状 | 缺口说明 | 需新增后端能力 | 优先级 | 验收标准（GWT） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G1-1 | 3 列方块网格 `.blk-grid`，卡片视觉顺序 6 张 | `index.html#pane-screen`、`admin.css` | **部分**（纵向堆叠，3 块） | 无网格、无 6 卡片编排 | — | P0 | Given 打开控制台；When 渲染；Then 6 卡片按文档顺序呈现；窗口 ≤1024/≤760px 分别收 2/1 列。 |
| G1-2 | 两类操控语义（直控大屏 / 环节推送） | `admin.js` `patchScreenCfg` / `request('/cue/*')` | **缺失** | 无区分，无即时/广播语义分层 | 见 §3 | P0 | Given 拖动音乐音量；When 松手；Then 经即时下发（非等待保存）生效；Given 点环节；Then 经 WS 广播。 |
| G1-3 | 状态基底 `/screen/status` 经 WS 推送 → `renderScreenStatus()` | `admin.js` AdminWatch 订阅 | **部分**（仅进页 HTTP 拉一次） | 无 WS 实时推送、无轮询降级 | WS 状态推送 code | P1 | Given 另开一个大屏；When 大屏上线；Then ≤3s 状态带「在线台数」自动 +1，无需手动刷新。 |

### §2 页头快捷操作

| # | 文档操作项 | 参考实现位置 | 本工程现状 | 缺口说明 | 需新增后端能力 | 优先级 | 验收标准（GWT） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G2-1 | ⟳ 刷新状态 | `#refreshScreen` | **已实现**（状态区「刷新状态」） | 位置需移到页头，行为一致 | 复用 `/admin/api/screen/status` | P0 | Given 点刷新；When 完成；Then toast 且状态带刷新。 |
| G2-2 | 📋 复制大屏地址 | `#copyScreenUrlBtn` | **缺失** | 无复制按钮 | — | P0 | Given 点复制；When 成功；Then 剪贴板为大屏现场地址（`/screen`）。 |
| G2-3 | 📦 缓存大屏资源 | `#cacheSyncBtn` | **缺失** | 无缓存同步指令 | WS code 15 + `POST /admin/api/screen/cache-sync` | P2（建议裁剪/三期） | Given 点缓存；When 大屏在线；Then 大屏预取音乐/视频/照片，进度回报；无在线则明确提示。 |
| G2-4 | 🧹 清理缓存 | `#cacheClearBtn` | **缺失** | 同上 | WS code 16 + `POST /admin/api/screen/cache-clear` | P2（建议裁剪/三期） | Given 点清理；When 完成；Then 大屏缓存清空。 |
| G2-5 | 🔒 大屏密码 | `#openScreenPasswordModal` | **缺失**（大屏侧密码门已有） | 管理台侧无密码弹窗 | 复用 `POST /admin/api/setting/public`（`screen.password`） | P0 | Given 点「大屏密码」；When 弹窗打开；Then 可设置/关闭密码（见 §9）。 |

### §3 大屏实时预览卡

| # | 文档操作项 | 参考实现位置 | 本工程现状 | 缺口说明 | 需新增后端能力 | 优先级 | 验收标准（GWT） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G3-1 | 预览窗 iframe（登录后且停在控制页才装载） | `#screenPreviewFrame` | **缺失** | 无预览窗 | — | P0 | Given 已登录并停在控制台；When 打开；Then 预览窗加载 `/screen`；离开页/未登录不加载（无音乐漏出）。 |
| G3-2 | 🔊 预览声音（仅本机，记忆 localStorage） | `#pvSoundBtn` | **缺失** | 无预览静音 | — | P0 | Given 点预览声音；When 静音；Then 仅预览静音、现场不受影响；刷新后记忆保持。 |
| G3-3 | ⧉ 浮动画中画 + 尺寸（小280/中340/大430） | `#pvFloatBtn` + `#pvSizeSeg` | **缺失** | 无浮动预览 | — | P1 | Given 点浮动；When 拖动；Then 预览悬浮置顶可拖动；尺寸切换生效。 |
| G3-4 | 大屏音乐总开关（`patchScreenCfg({masterMute})`，不打断播放） | `#screenMasterMuteToggle` | **缺失**（`PublicScreen` 无 `masterMute`） | 无总静默开关，配置无字段 | `PublicScreen.masterMute` + 保存广播 code 2 | P0 | Given 开总静默；When 保存；Then 大屏立即全静默（音量多大都不响），正在播放不中断。 |
| G3-5 | 现场状态带 2×2：大屏连接 / 观众弹幕 / 控制器生命周期 / 活动 | `#screenStatus` `renderScreenStatus` | **部分**（药丸列出连接/弹幕/活动/中奖/密码，缺生命周期语义、非 2×2） | 需 2×2 网格；连接项含「预览窗数」悬浮提示；活动显示名称、code 降级悬浮 | `ScreenStatusDto` 补 `photoIndex`/`cacheState`（生命周期字段已有 `lifecycle`） | P0 | Given 状态带；When 渲染；Then 2×2 四项；IDLE 时显示「停在照片墙第 N 张·人来即续」。 |

### §4 音乐控制台

| # | 文档操作项 | 参考实现位置 | 本工程现状 | 缺口说明 | 需新增后端能力 | 优先级 | 验收标准（GWT） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G4-1 | 实时进度条（WS 上报，6s 无更新隐藏）+ 点击/拖动跳转 | `#muLiveBar` | **缺失**（仅「曲目下拉 + 音量」，无进度） | 无进度条与跳转 | WS code 9/10（`MEDIA_SEEK`）+ `POST /admin/api/screen/media-seek?type=music&current=` | P0 | Given 大屏在播；When 拖动进度条到 60s；Then 大屏跳到 60s；6s 无上报进度条隐藏。 |
| G4-2 | 传输按钮 ⏮ ⏸ ⏭ ⏹ | 音乐走带组 | **缺失** | 无传输控制 | WS code 12（`MUSIC_CTRL`）+ `POST /admin/api/screen/music-ctrl?action=prev\|next\|pause\|resume\|stop` | P0 | Given 点⏸；Then 大屏暂停；点⏹；Then 暂停并归零不再续播。 |
| G4-3 | 循环四态轮换（单曲→顺序→随机→播放一次） | `#muLoopBtn` | **缺失** | 无循环控制 | `PublicScreen.musicMode` 扩展（+single/once 语义）经 setting/public 下发 | P0 | Given 连点循环；Then 四态依次轮换且即时下发。 |
| G4-4 | 静音（记住静音前音量，取消还原） | `#muMuteBtn` | **缺失** | 无静音按钮（有音量） | 复用 setting/public（`masterMute` 或局部静音字段） | P0 | Given 音量 60 时静音再取消；Then 恢复 60。 |
| G4-5 | 音量滑杆（改动防抖直发） | `#muVolRange` | **部分**（有滑杆但需点保存） | 需防抖即时下发 | 复用 setting/public（`screen.musicVolume`） | P0 | Given 拖动音量；When 停止拖动 300ms；Then 自动下发一次（防抖）并即时生效。 |
| G4-6 | ＋从媒体库导入音乐（按分组/标签挑歌） | 列表组 | **部分**（有曲目下拉，无导入/分组标签） | 无媒体库挑选弹窗 | 复用 `/media/list?kind=audio` | P0 | Given 点导入；Then 弹媒体库（分组/标签筛选）可多选导入歌单。 |
| G4-7 | 播放列表实时展示 | `#screenPlaylistRows` | **缺失** | 无歌单（仅单曲） | `PublicScreen.musicPlaylist: Track[]` | P0 | Given 导入 3 首；Then 歌单按序展示并驱动大屏按 `musicMode` 播放。 |

### §5 视频控制台

| # | 文档操作项 | 参考实现位置 | 本工程现状 | 缺口说明 | 需新增后端能力 | 优先级 | 验收标准（GWT） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G5-1 | 走带组（进度/传输/循环/静音/音量，与音乐同构） | 视频走带组 | **缺失** | 无视频控制台 | WS code 7/13 + `POST /admin/api/screen/video`、`video-ctrl` | P1 | Given 大屏在播视频；When 操作走带；Then 大屏视频同步响应。 |
| G5-2 | 选片网格（单击选中/双击立即播放） | `#screenVideoGrid` | **缺失** | 无视频库 | `/media/list?kind=video` | P1 | Given 双击选片；Then 按当前「方式」推到大屏播放。 |
| G5-3 | ⚙ 播放选项弹窗：方式（整屏/窗口） | `#videoCfgModal` | **缺失** | 无弹窗 | `PublicScreen.videoLoop/videoMuted/videoPauseMusic` + 方式参数随 `video` 指令 | P1 | Given 选「居中窗口」；Then 双击推片以窗口方式播放、四周留照片墙。 |
| G5-4 | 五个联动开关：音乐让位/图片让位/暂停恢复/图片暂停恢复/全屏静效 | `#videoCfgModal` | **缺失** | 无联动开关 | `PublicScreen` 扩展 `videoPhotoYield`/`videoPhotoPauseRestore` 等 + `pauseMusic`；全屏静效对应背景粒子暂停 | P1 | Given 开「图片让位」；When 播视频；Then 照片轮播暂停，收起后恢复。 |
| G5-5 | 大屏视频层（整屏 z30 / 窗口 z20，带声音被拦自动转静音 + 「点击开启声音」） | `VideoOverlay.vue` | **缺失** | 大屏无视频层 | 复用 code 7 | P1 | Given 整屏推视频；When 自动播被浏览器拦；Then 转静音并提示「点击开启声音」。 |

### §6 环节编排

| # | 文档操作项 | 参考实现位置 | 本工程现状 | 缺口说明 | 需新增后端能力 | 优先级 | 验收标准（GWT） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G6-1 | 顶部固定说明行（高度恒定） | `#cueActiveLabel` | **缺失** | 无环节区 | — | P1 | Given 切换环节；Then 说明行动态更新但高度恒定不挤动按钮区。 |
| G6-2 | 环节按钮（点即 `/cue/start?id=`，本地先切再回读） | `#cueBtns` `renderCueDeck` | **缺失** | 无环节 | `CueController` + `GET /admin/api/cue/list`、`POST /admin/api/cue/start?id=` | P1 | Given 点「交换戒指」；Then 大屏执行该环节动作，说明行更新。 |
| G6-3 | 🕯 仪式模式三态（空闲/进行中/普通环节进行中） | `#ceremonyBtn` | **缺失** | 无仪式模式 | `POST /admin/api/cue/start?id=ceremony`、`/cue/stop` + WS code 8 | P1 | Given 空闲点仪式模式；Then 切入并切文案为「结束仪式模式」；再点则 `/cue/stop` 收场。 |
| G6-4 | ⚙ 仪式设置弹窗（公告/弹幕/音乐/背景四通道） | `#ceremonyCfgModal` | **缺失** | 无弹窗 | `setting/public` 的 `cue.ceremony` 覆盖值 | P1 | Given 设「弹幕=silence」「背景=stars」保存；When 进入仪式；Then 服务端拒收弹幕、背景切 stars；结束回落。 |
| G6-5 | ✎ 编辑环节（增删改环节 + 绑定四通道，保存即下发，重启不丢） | `#cueEditorOpenBtn` | **缺失** | 无编辑器 | `POST /admin/api/cue/save`（body JSON）+ 持久化 | P1 | Given 新增环节并绑定音乐；When 保存后重启后端；Then 环节仍在且可直接 start。 |

### §7 图片控制台

| # | 文档操作项 | 参考实现位置 | 本工程现状 | 缺口说明 | 需新增后端能力 | 优先级 | 验收标准（GWT） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G7-1 | ＋从媒体库导入照片（= 勾选进/出大屏照片墙轮播） | `#imageConsoleCard` | **部分**（图片墙 Tab 有上传/删除，无「进大屏轮播」选择） | 无照片墙集合选择 | `/admin/api/image/list` + 照片墙标记（见 §8-Q3） | P0 | Given 勾选 3 张；Then 大屏照片墙只轮播这 3 张；取消勾选即移出。 |
| G7-2 | 三联缩略走带（上一张/当前/下一张）+ ⏮⏸⏭ + 缩略列表点哪跳哪 | `admin.js` 图片现场进度 | **缺失** | 无图片走带 | WS code 14（`PHOTO_CTRL`）+ `POST /admin/api/screen/photo-ctrl?action=pause\|resume`、`photo-jump?index=` | P0 | Given 点下一张；Then 大屏立即切下一张且当前张高亮同步。 |
| G7-3 | ⚙ 样式设置弹窗：模板/动画/节奏（含自定义 2–60s）/填充/高级过渡毫秒，✓生效统一下发 | `#imageCfgModal` | **部分**（展示配置有 template/effect/fit/间隔，非弹窗、无 transitionMs、间隔为数字框） | 需弹窗化；新增 `transitionMs`；节奏改「预设+自定义 2–60s」下拉+内联输入 | `PublicScreen.transitionMs`（大屏端夹 200–5000） | P0 | Given 节奏选「自定义」并填 8s；Then 内联输入框浮出，✓生效后大屏停留 8s。 |

### §8 现场快捷

| # | 文档操作项 | 参考实现位置 | 本工程现状 | 缺口说明 | 需新增后端能力 | 优先级 | 验收标准（GWT） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G8-1 | 弹幕开关（关闭二次确认） | `#bulletToggle` | **部分**（有开关，无二次确认） | 关闭需二次确认 | 复用 `/screen/bullet-switch` | P0 | Given 点关闭弹幕；Then 弹二次确认，确认后才静默。 |
| G8-2 | 清空弹幕（只清大屏，DB 保留） | `#quickClearBullet` | **已实现** | 复用 | 复用 `/screen/clear-bullet` | P0 | Given 点清空；Then 大屏弹幕消失、DB 记录仍在（可在弹幕管理看到）。 |
| G8-3 | 恢复默认（弹幕开关回默认；已为默认时禁用） | `#bulletReset` | **缺失** | 无恢复按钮 | WS code 6 + `POST /admin/api/screen/bullet-reset` | P0 | Given 弹幕被改过；When 点恢复默认；Then 回到 `bulletEnabledDefault`；已默认时按钮禁用。 |
| G8-4 | 公告推送 / 关闭 | `#announceSend` / `#announceClose` | **已实现** | 复用 | 复用 `/screen/announce` | P0 | Given 发布空内容；Then 关闭公告。 |
| G8-5 | 公告位置（底/顶/中，change 即下发，无需重推） | `#announcePos` | **缺失**（`PublicScreen.announcePosition` 字段已存在但无处可改） | 无位置选择器 | 复用 setting/public（`screen.announcePosition`） | P0 | Given 位置改「顶」；Then 大屏公告移到顶部，无需重发公告。 |
| G8-6 | 中奖展示切换（同按钮换字） | `#quickWinnersBtn` | **部分**（展示/关闭为两个按钮，无活动下拉联动换字） | 合并为同按钮随 `winnersShowing` 换字 | 复用 `/screen/show-winners` | P0 | Given 未展示；Then 按钮为「展示中奖名单」；展示后变「关闭中奖名单」。 |
| G8-7 | 背景：6 种动态（星星/爱心/花瓣/光斑/雪/纯色）+ 纯色取色器 + 应用 | `#screenBackgroundSelect`/`#screenBgColor`/`#saveScreenBgBtn`/`#bgCurrentHint` | **缺失**（大屏仅 StarBackground 一种） | 需 6 种背景 + 取色器 + 应用 | `PublicScreen.background`/`backgroundColor` + 大屏背景组件扩展 | P0 | Given 选「纯色」；Then 出现取色器；点应用后大屏即时换背景并显示当前背景提示。 |

### §9 大屏密码弹窗

| # | 文档操作项 | 参考实现位置 | 本工程现状 | 缺口说明 | 需新增后端能力 | 优先级 | 验收标准（GWT） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G9-1 | 打开弹窗 + 状态徽标（已开启/未开启） | `#screenPasswordModal` / `#screenPasswordBadge` | **部分**（大屏侧 `PasswordGate` + `/config/screen-verify` 已有；状态 `screenPasswordSet` 已在 status） | 管理台侧无弹窗与徽标 | 复用 `setting/public`（`screen.password`） | P0 | Given 打开弹窗；Then 徽标反映当前是否已启用。 |
| G9-2 | 新密码 + 确认；不一致报错；至少 4 位 | `#screenPasswordInput`/`Confirm` | **缺失** | 无输入校验 | 复用 | P0 | Given 两次不一致；Then 报错不提交；少 4 位拒绝。 |
| G9-3 | 留空保存=关闭（二次确认）；「关闭密码保护」二次确认清空 | `#saveScreenPasswordBtn`/`#clearScreenPasswordBtn` | **缺失** | 无关闭流程 | 复用 | P0 | Given 留空保存；Then 二次确认后关闭密码；大屏不再要求输密码。 |
| G9-4 | 会话内记忆（刷新免输，新开地址需输） | sessionStorage | **已实现**（大屏侧） | 复用 | 复用 | P0 | Given 解锁后刷新；Then 免输；新开地址需输。 |

### §10 仪式模式设置弹窗

| # | 文档操作项 | 参考实现位置 | 本工程现状 | 缺口说明 | 需新增后端能力 | 优先级 | 验收标准（GWT） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G10-1 | 四字段：公告（留空=不动）/弹幕（silence/keep）/音乐（pause/空）/背景（none..snow） | `#ceremonyCfgModal` `fillCeremonyCfg` | **缺失** | 无弹窗 | `setting/public.cue.ceremony` | P1 | Given 保存；Then 写入 `cue.ceremony` 覆盖值，与 `cue.list` 深合并互不覆盖。 |
| G10-2 | 结束环节按切入前快照回落 | 服务端快照逻辑 | **缺失** | 无快照回落 | 服务端仪式快照（内存/运行态） | P1 | Given 切入仪式把音乐 pause；When 结束；Then 若切入前在放则自动续播。 |

### §11 数据流与同步要点

| # | 文档操作项 | 参考实现位置 | 本工程现状 | 缺口说明 | 需新增后端能力 | 优先级 | 验收标准（GWT） |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G11-1 | `/screen/status` 由 WS 推送，`renderScreenStatus()` 统一刷新状态带 + 按钮文案/开关态 + 公告回填 | AdminWatch | **部分**（进页 HTTP 一次；各组件各自 setState） | 需统一状态渲染 + WS/轮询 | WS 状态推送 | P1 | Given WS 已订阅；Then 停掉轮询；WS 断时降级轮询，恢复后回 WS。 |
| G11-2 | `patchScreenCfg(patch, immediate)` 即时下发 | `admin.js` | **缺失** | 无统一即时下发函数 | 复用 `setting/public`（含静默字段判定） | P0 | Given 改音量/位置/联动开关；Then 立即下发（无需点「保存」）。 |
| G11-3 | 持久化：环节绑定/仪式设置/背景/展示样式落 `setting/public` 或库，重启不丢，广播让在线大屏即时拉取 | `SiteSettingService` | **部分**（screen 展示配置已持久化并可广播 code 2） | 需扩展 cue/背景/歌单/视频参数 | `site_setting` 覆盖值扩展 | P0 | Given 保存背景与环节；When 重启后端；Then 配置仍在；在线大屏重连后拉齐。 |
| G11-4 | 接口前缀：调用写全路径会拼成 `/admin/api/admin/api/...` 404 | `request()` 自动补前缀 | **不适用**（本工程 `request()` 不自动补前缀，均写全路径） | 差异说明：本工程反之，**必须写全路径** `/admin/api/...` | — | P0 | Given 调用 `/admin/api/screen/status`；Then 命中；写 `/screen/status` 则 404（文档约定需反向记录）。 |

---

## 3. 双方交互协议清单

> 鉴权：除标注外均需 `Authorization: Bearer <adminToken>`（ADMIN）。响应体 `{code,msg,data}`，成功码 200。

### 3.1 新增/变更 HTTP 端点

| 端点 | 方法 | 参数 | 说明 | 优先级 |
| --- | --- | --- | --- | --- |
| `/admin/api/screen/status` | GET | — | **扩展**返回：`photoIndex`、`cacheState`、`previews`（已有）、`lifecycle`（已有） | P0 |
| `/admin/api/screen/media-seek` | POST | `type=music\|video`、`current`（秒） | 媒体播放跳转 | P0 |
| `/admin/api/screen/music-ctrl` | POST | `action=prev\|next\|pause\|resume\|stop` | 音乐走带 | P0 |
| `/admin/api/screen/music` | POST | `url`、`name` | 推送指定音乐（歌单让位）；url 空=停止推送 | P0 |
| `/admin/api/screen/photo-ctrl` | POST | `action=pause\|resume` | 照片墙自动轮播暂停/恢复 | P0 |
| `/admin/api/screen/photo-jump` | POST | `index` | 跳到第 N 张 | P0 |
| `/admin/api/screen/bullet-reset` | POST | — | 弹幕开关恢复默认（返回当前值） | P0 |
| `/admin/api/screen/video` | POST | `url`、`mode=full\|window`、`name`、`loop`、`muted`、`pauseMusic` | 推送/停止视频（瞬时指令） | P1 |
| `/admin/api/screen/video-ctrl` | POST | `action=prev\|next\|pause\|resume` | 视频走带 | P1 |
| `/admin/api/screen/cache-sync` | POST | — | 通知大屏预取资源 | P2（建议裁剪/三期） |
| `/admin/api/screen/cache-clear` | POST | — | 通知大屏清缓存 | P2（建议裁剪/三期） |
| `/admin/api/cue/list` | GET | — | 环节清单 + 当前活动环节 + 仪式设置 | P1 |
| `/admin/api/cue/save` | POST | body JSON（环节增删改 + 四通道绑定） | 保存环节编排 | P1 |
| `/admin/api/cue/start` | POST | `id`（环节 id，含 `ceremony`） | 切入环节/仪式 | P1 |
| `/admin/api/cue/stop` | POST | — | 结束环节/仪式（按快照回落） | P1 |
| `/admin/api/setting/public` | GET/POST | patch JSON | **扩展** `screen.{transitionMs,background,backgroundColor,musicMode,masterMute,musicPlaylist,video*}` 与 `cue.{list,ceremony}` | P0 |
| `/media/list` | GET | `kind=audio\|video`、`screenOnly` | 已有；视频库复用 `kind=video` | P0 |
| `/media/duration`、`/media/duration/pending` | GET/POST | — | 视频/音乐时长回填（进度条需要） | P1 |

### 3.2 WS 消息（`/ws/weddingShow`，沿用主仓库 data 形状）

**已有（本轮不改）**：code 1 弹幕 / 2 图片与配置刷新 / 3 清空弹幕 / 4 公告 / 5 中奖名单 / 6 弹幕开关。

**本轮新增**：

| code | 含义 | data 形状 | 方向 | 优先级 |
| --- | --- | --- | --- | --- |
| 7 | 播放/停止视频（瞬时指令） | `{url, mode, name, loop, muted}` JSON；`url` 空=收起 | 管理台 → 大屏 | P1 |
| 8 | 环节切换（瞬时指令） | `{cueId, action}` JSON；action=start/stop | 管理台 → 大屏 | P1 |
| 9 | 照片墙翻页进度实时广播 | `{hash, index, fx, ts}` JSON | 大屏 → 管理台 | P2（照片走带需要） |
| 10 | 媒体播放跳转 | `{type, current}` JSON；type=music/video | 管理台 → 大屏 | P0 |
| 11 | 推送指定音乐 | `{url, name}` JSON；url 空=停止推送 | 管理台 → 大屏 | P0 |
| 12 | 背景音乐远程控制 | `{action}` JSON；action=prev/next/pause/resume | 管理台 → 大屏 | P0 |
| 13 | 视频远程控制 | `{action}` JSON；action=prev/next/pause/resume | 管理台 → 大屏 | P1 |
| 14 | 照片墙自动轮播暂停/继续 | `{action}` JSON；action=pause/resume | 管理台 → 大屏 | P0 |
| 15 | 资源缓存同步 | — | 管理台 → 大屏 | P2（建议裁剪/三期） |
| 16 | 清理资源缓存 | — | 管理台 → 大屏 | P2（建议裁剪/三期） |
| 20* | **管理台状态推送**（新增，编号待架构师定） | `ScreenStatusDto` JSON | 后端 → 管理台 | P1 |

> *code 20 为本工程设计所需（参考实现用独立 AdminWatchHandler）；`data` 形状对齐 `ScreenStatusDto`。**大屏端须对未知 code 静默忽略**（向后兼容）。

### 3.3 存储字段扩展（`site_setting` 覆盖值 / `PublicScreen`）

| 字段 | 归属 | 说明 | 优先级 |
| --- | --- | --- | --- |
| `screen.transitionMs` | PublicScreen | 切换动画时长毫秒（大屏夹 200–5000，默认 1000） | P0 |
| `screen.background` / `screen.backgroundColor` | PublicScreen | 背景样式（stars/hearts/petals/bokeh/snow/none）与纯色底色 | P0 |
| `screen.musicMode` | PublicScreen | 播放模式（loop/random + 单曲/播放一次 语义扩展） | P0 |
| `screen.masterMute` | PublicScreen | 大屏音乐总开关 | P0 |
| `screen.musicPlaylist[]` | PublicScreen | 大屏歌单（Track：id/url/name） | P0 |
| `screen.videoLoop` / `videoMuted` / `videoPauseMusic` / `videoPhotoYield` / `videoPhotoPauseRestore` / `videoFullFxPause` | PublicScreen | 视频播放选项 5 联动开关 + 默认方式 | P1 |
| `cue.list[]` / `cue.ceremony` | PublicConfig.Cue | 环节清单与仪式设置（深合并互不覆盖） | P1 |
| `screen.photos`（或 image 表标记） | 见 Q3 | 「进大屏照片墙」集合的存储口径 | P0 |

---

## 4. 用户故事（新人管理员视角）

**US-SC-1（P0）一屏掌控现场**
作为新人管理员，我希望控制台用 3 列网格把预览、快捷、环节、图片、音乐、视频排在一起，并在页头放好刷新/复制地址/密码等快捷，以便我在现场一台电脑上一屏完成所有操作。
- Given 我在 `/admin` 大屏控制台
- When 页面渲染
- Then 6 卡片按文档顺序就位、页头 5 快捷可用、状态带 2×2 实时刷新。

**US-SC-2（P0）音乐随仪式走**
作为新人管理员，我希望在音乐控制台从曲库挑歌组歌单，用进度条/传输键/循环/静音/音量直接控制大屏音乐，以便换场、致辞时即时调整。
- Given 大屏在放背景音乐
- When 我拖动进度条或点「下一曲/静音」
- Then 大屏 3s 内同步响应，无需刷新页面。

**US-SC-3（P0）照片墙随节奏推进**
作为新人管理员，我希望在图片控制台看「上一张/当前/下一张」并用样式弹窗调节模板/动画/节奏/填充/过渡，以便照片墙的节奏贴合现场。
- Given 我在图片控制台
- When 我点「下一张」或改「节奏=自定义 8s」并 ✓ 生效
- Then 大屏立即跳转/按新节奏轮播。

**US-SC-4（P1）按环节推进婚礼流程**
作为新人管理员，我希望用环节编排一键切换「入场/宣誓/交换戒指/敬酒」，并在仪式模式下一篇静默弹幕、切背景、暂停音乐，以便流程切换干净利落。
- Given 我已配置环节与仪式设置
- When 我点某环节 / 进入仪式模式
- Then 大屏执行对应环境动作；结束环节时按切入前快照回落。

**US-SC-5（P1）播一段视频**
作为新人管理员，我希望从视频库选片并双击推到大屏（整屏或窗口），并控制循环/静音/让位，以便播放成长视频或花絮。
- Given 我在视频控制台
- When 我双击一段片子
- Then 按当前方式推送到所有在线大屏；窗口模式默认循环。

**US-SC-6（P0）现场异常可控**
作为新人管理员，我希望在弹幕失控时一键清屏/恢复默认、在有外人乱投屏时启用大屏密码，以便现场秩序可控。
- Given 现场弹幕刷屏
- When 我点清空/恢复默认
- Then 大屏立即清屏/回到默认开关；启用密码后新开大屏需输密码。

---

## 5. UI 设计稿（文字版式）

### 5.1 页头快捷 + 控制台 3 列网格

```
┌───────────────────────────────────────────────────────────────────────┐
│ 大屏控制   [⟳刷新状态] [📋复制大屏地址] [📦缓存大屏资源] [🧹清理缓存] [🔒大屏密码] │ ← head-actions
├───────────────────────────────┬───────────────────────┬───────────────┤
│ ① 大屏实时预览 (#previewCard)   │ ② 现场快捷 (#quickDeck) │ ③ 环节编排     │
│ ┌───────────────────────────┐ │ ┌───────────────────┐ │ (#cueDeckCard)│
│ │   iframe 预览 (/screen)    │ │ │ 弹幕  [开关][清空] │ │ 说明行(定高)   │
│ │                           │ │ │       [恢复默认]   │ │ [入场][宣誓]…  │
│ │                           │ │ │ 公告 [____][推送] │ │ [🕯仪式模式]   │
│ └───────────────────────────┘ │ │      [关闭][位置▾] │ │ [⚙仪式设置]   │
│ 🔊预览声音  ⧉浮动  尺寸[小中大] │ │ 中奖 [展示/关闭]   │ │ [✎编辑环节]   │
│ 大屏音乐总开关 [○●]            │ │ 背景 [样式▾][取色] │ │               │
│ 状态带 2×2：                   │ │      [应用背景]    │ │               │
│  ┌─────────────┬───────────┐  │ └───────────────────┘ │               │
│  │大屏连接 3台在线│观众弹幕 开放│  │                       │               │
│  ├─────────────┼───────────┤  │                       │               │
│  │控制器 ACTIVE │活动 秋日婚礼│  │                       │               │
│  └─────────────┴───────────┘  │                       │               │
├───────────────────────────────┼───────────────────────┼───────────────┤
│ ④ 图片控制台 (#imageConsoleCard)│ ⑤ 音乐控制台 (.blk-music)│ ⑥ 视频控制台  │
│ [＋从媒体库导入照片] [⚙样式]    │ [＋从媒体库导入音乐]     │ (#videoConsole│
│ 进度: [«缩略»] [◀ ⏸ ▶]         │ 进度 ▮▮▮▮▯▯ 00:42/03:10↵│ Card)         │
│ 三联缩略 [上一张][当前][下一张] │ ⏮ ⏸ ⏭ ⏹  ↻循环  🔇 音量▬ │ [＋导入视频]   │
│ 缩略列表 ▢▣▢▢▢ (点哪跳哪)      │ 播放列表:               │ 选片网格 ▢▢▢  │
│                               │  1. 婚礼进行曲 ★使用中   │ ▢▢▢ (双击播)  │
│                               │  2. Canon in D          │ [⚙播放选项]   │
└───────────────────────────────┴───────────────────────┴───────────────┘
                      响应式：≤1024px→2 列，≤760px→1 列
```

### 5.2 弹窗字段清单（文字版式）

**大屏密码弹窗**：状态徽标（已开启/未开启）｜新密码 [____]（≥4 位）｜确认密码 [____]｜[保存密码] [关闭密码保护]｜留空保存=关闭（二次确认）。

**视频播放选项弹窗**：方式 ◉整屏铺满 ○居中窗口｜☑音乐让位 ☑图片让位 ☑暂停恢复 ☑图片暂停恢复 ☑全屏静效｜[保存]。

**图片样式设置弹窗**：模板[全屏/相框/拍立得/缓慢推近]｜动画[淡入/滑动/立方体/翻转/封面流/随机]｜节奏[3s/5s/8s/10s/自定义 →（选自定义浮出内联秒数 2–60）]｜填充[自动/铺满/完整/模糊铺底]｜高级·过渡(毫秒)[____]｜[✓ 生效]。

**仪式模式设置弹窗**：公告[______]（留空=不动）｜弹幕 ○静默 ○不干预｜音乐 ○暂停(结束恢复) ○不干预｜背景[无/星星/爱心/花瓣/光斑/飘雪]（切入样式，结束回落）｜[保存]。

**环节编辑弹窗**：环节列表（增/删/改：id、名称）+ 四通道绑定（音乐/媒体/公告/背景）｜[保存]。

### 5.3 三态要求

各控制台与列表需齐备：**空态**（如「暂无媒体资源，点上方导入」）、**加载态**（骨架/Spinner）、**错误态**（错误信息 + 重试）；无大屏在线时按钮操作给出明确提示。

---

## 6. 分期建议（3 期）

| 期 | 范围 | 新增后端 | 前置依赖 |
| --- | --- | --- | --- |
| **一期（P0，控制台对齐核心）** | 3 列网格布局与 6 卡片编排；页头快捷（刷新/复制地址/大屏密码）；实时预览卡（iframe + 预览声音 + 浮动 + **音乐总开关** + 状态带 2×2）；现场快捷（弹幕开关加二次确认/清空/**恢复默认**；公告推送/**位置**；中奖切换；**背景 6 种 + 取色器 + 应用**）；图片控制台（导入照片 + 三联走带 + 样式弹窗含 **transitionMs**）；音乐控制台（走带 + 循环四态 + 静音 + 音量防抖 + **歌单**）；大屏密码弹窗 | `screen/status` 扩展、`media-seek`、`music-ctrl`、`music`、`photo-ctrl`、`photo-jump`、`bullet-reset`；WS code 10/11/12/14；`PublicScreen` 扩展（transitionMs/background/backgroundColor/musicMode/masterMute/musicPlaylist）；`setting/public` 扩展 | 既有 WS 1~6、setting/media/screen 端点 |
| **二期（P1，视频与环节）** | 视频控制台（走带 + 选片网格 + 播放选项 5 联动开关）+ 大屏视频层；环节编排（环节按钮 + 仪式模式三态 + 仪式设置弹窗 + 编辑环节）；状态实时化（WS 状态推送 + 轮询降级） | `screen/video`、`video-ctrl`；`CueController`（list/save/start/stop）+ WS code 8；WS code 7/13；`PublicConfig.Cue`；仪式快照；media duration 回填 | 一期完成；视频库 UI 依赖 `media kind=video` |
| **三期（P2，可选/可裁剪）** | 控制器生命周期细粒度（ACTIVE/IDLE/FROZEN + 「停在照片墙第 N 张·人来即续」）；照片墙进度广播（WS 9 + `photoIndex`/`live-state`）；资源缓存同步（WS 15/16 + Cache Storage） | `ScreenClockService`、`ScreenPhotoConductor`、`live-state`、`cache-sync/cache-clear`；`status` 补 `photoIndex`/`cacheState` | 一/二期完成 |

> 裁剪建议：**缓存同步（15/16）** 成本高、收益仅限现场网络优化，建议**最优先裁剪或放到三期最后**；**控制器生命周期**若不做，状态带「控制器」项用 `ACTIVE` 静态展示即可（不影响其余功能）。

---

## 7. 非目标（本轮明确不做/推迟，及理由）

| # | 项 | 处置 | 理由 |
| --- | --- | --- | --- |
| NG-1 | 资源缓存同步（WS 15/16、Cache Storage、进度回报） | **推迟（三期或裁剪）** | 成本高（Service Worker/Cache API + 上下行回报），收益仅限弱网现场；不影响控制台操作语义 |
| NG-2 | 控制器生命周期细粒度（IDLE 停摆/FROZEN 冻结 + 「停在第 N 张」） | **推迟（三期）** | 需新增 `ScreenClockService` 子系统与心跳/消费者判定，工程量大；一期可静态显示 ACTIVE |
| NG-3 | 照片墙进度广播（WS 9）与 `live-state` 轮询 | **跟随三期**（`photo-jump`/`photo-ctrl` 走带一期已含） | 进度条平滑跟随属体验增强，非操作必需 |
| NG-4 | 大屏侧「预览窗」与真机大屏的二级同步、`cacheState` 展示 | 随缓存同步推迟 | 同上 |
| NG-5 | 模板包 / 创建模板 / 邀请函实例体系（旧 N5） | 不做（沿用旧结论） | 与本控制台无关 |
| NG-6 | RSVP 留言板（旧 N6）、小程序头像体系（旧 N7） | 不做（沿用旧结论） | 与本控制台无关 |
| NG-7 | 部署物与工程脚本移植（旧 N8）、RuntimeMigration（旧 N9）、mock openid（旧 N10） | 不做（沿用旧结论） | 与本控制台无关 |
| NG-8 | 大屏「其他选项」中参考实现存在但文档未列举的隐藏项 | 不做 | 以文档为唯一口径 |

---

## 8. 待确认问题

| # | 问题 | 默认取值建议 |
| --- | --- | --- |
| Q1 | 缓存同步（WS 15/16）与控制器生命周期（ACTIVE/IDLE/FROZEN）是否本轮做？ | **不做**（推迟三期或裁剪）：缓存同步建议直接裁剪；生命周期一期静态显示 `ACTIVE`，三期再补动态。 |
| Q2 | 管理台状态实时刷新：新增 WS 推送 code（本 PRD 暂用 code 20）还是轮询？ | **WS 推送为主 + 5s 轮询降级**；code 编号由架构师定（避免与主仓库 7~16 冲突，建议 ≥20 或独立子协议）。 |
| Q3 | 「从媒体库导入照片」的存储口径：`image` 表加 `screen_enabled` 标记，还是 `PublicScreen.photos[]`？ | **沿用主仓库语义**（勾选=进大屏照片墙轮播）；实现口径由架构师定，建议 `image` 表标记（与 media 的 `screen_enabled` 对称）。 |
| Q4 | `patchScreenCfg` 即时下发（音量防抖等）走哪个端点？ | **复用 `POST /admin/api/setting/public`**（后端已有静默/非静默判定：静默字段不广播）；音量拖动在前端 300ms 防抖。若写库压力大再评估轻量端点。 |
| Q5 | 大屏端（Next.js）与参考实现（Vue3）的组件差异如何处理？ | 按**行为等价**移植：新增视频层、背景 6 种、走带监听（WS 10/12/14）、进度上报等；实现用 React，不追求 DOM 结构一致。 |
| Q6 | 音乐「循环四态」（单曲/顺序/随机/播放一次）与后端 `musicMode`（loop/random 两态）如何对齐？ | **扩展 `musicMode` 为四态枚举**（single/sequence/random/once），默认 sequence；由架构师确认迁移兼容（旧值 loop→sequence）。 |
| Q7 | 视频库复用 `media` 表（`kind=video`）是否有额外成本（大文件落盘、播放 Range）？ | **复用现有 media 表与 `/media/raw/{id}`（支持 Range）**；上传沿用 `/media/upload`。参考实现「大文件只落盘」口径由架构师确认。 |
| Q8 | 环节绑定「四通道」（音乐/媒体/公告/背景）的数据形状是否照抄参考实现？ | **照抄主仓库 `cue.list[].{musicId,musicAction,announce,background,...}` 形状**，存 `setting/public.cue` 覆盖值，深合并。 |
| Q9 | 「恢复默认」按钮的默认值来源？ | `screen.bulletEnabledDefault`（= yaml `site.features.send-bullet`），状态带与按钮禁用态据此判断。 |
| Q10 | 一期是否必须先落「歌单 + 播放列表」（现有为单曲）？ | **是**（音乐控制台走带依赖歌单与 `musicMode`）；若工期紧，可一期先「单曲走带」，歌单二期补。 |

---

## 附录 A：缺口统计与工作量速览

| 维度 | 数量 |
| --- | --- |
| 映射条目（G 项） | 50 |
| — 已实现 | 4 |
| — 部分 | 12 |
| — 缺失 | 33 |
| — 不适用（约定差异说明项） | 1 |
| 需新增/变更后端端点 | 17（screen +11、cue +4、media +2） |
| 需新增 WS 消息 | 11（code 7~16 + 管理台状态推送） |
| 需扩展配置字段 | 8 组（PublicScreen 7 组 + PublicConfig.Cue 1 组） |
| 用户故事 | 6 |
| 待确认问题 | 10 |

---

*（本文档为增量 PRD；功能口径以《大屏控制操作逻辑.md》为准，鉴权与 HTTP 语义以本工程 JWT Bearer 口径为准。范围反转清单见 §0。）*
