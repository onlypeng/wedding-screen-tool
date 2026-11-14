# WeddingShow 移植架构设计 · 主仓库缺失能力 → Next.js + Spring Boot + JWT

> 文档类型：移植架构设计与任务分解（任务 #14 交付物）
> 版本：v1.0
> 作者：高见远（架构师）
> 输入：`docs/05-prd-port.md`（237 行，48 条映射，P1~P4）、`docs/02-architecture.md`（基线架构）、`docs/04-architecture-admin.md`（/admin 增量架构）、主仓库只读源码 `D:/MyDatas/Projects/WeddingShow/`
> 口径：**架构以 worktree 为准**（JWT Bearer / HTTP 401·403 / `{code,msg,data}` 成功码 200 / WS `/ws/weddingShow`），**交互语义以主仓库为准**（R2）；主仓库目录只读（R6）
> 下游：工程师任务 #15（分阶段实现移植）、QA 任务 #16（移植验收与回归）

> ⚠️ **【已被取代 / 请以最新文档为准】** 本文件为**移植阶段（一期 / 二期）**的契约，仅作历史与基线参考。
> 以下**三期新增 / 变更内容已取代本文对应部分**，请以括注的最新文档为准：
>
> - **cue 环节编排端点**（`/admin/api/cue/list|save|start|stop`，本文 §4/§9/§10 未含）→ 见 [`docs/08-architecture-screen-console.md`](08-architecture-screen-console.md)
> - **`GET /admin/api/screen/live-state`（大屏实时态快照）** → 见 [`docs/08`](08-architecture-screen-console.md)
> - **`POST /admin/api/screen/cache-sync` / `cache-clear`（缓存同步 / 清理）** → 见 [`docs/08`](08-architecture-screen-console.md)
> - **`ScreenStatusDto` 的 `photoIndex` / `cacheState` / `previews` 字段语义**（三期为真实值上报，非一期占位）→ 见 [`docs/08`](08-architecture-screen-console.md)
> - **统一媒体库三个 meta 接口**（`/admin/api/image/meta`、`/admin/api/image/rename`、`/admin/api/media/meta`）→ 见 [`docs/11-architecture-media-library.md`](11-architecture-media-library.md)
>
> 本文其余内容（移植策略、`/admin` 与 `/screen` 一期/二期基线、§13.1「新增路径必修 4 处代理」）**仍然有效**。

---

## 目录

1. [移植策略总览（逐能力移植策略表）](#1-移植策略总览)
2. [现状核实（worktree 基线关键事实）](#2-现状核实)
3. [系统架构与组件设计](#3-系统架构与组件设计)
4. [新增 API 契约（44 个端点）](#4-新增-api-契约)
5. [数据库变更](#5-数据库变更)
6. [WebSocket 协议扩展（code 1~6）](#6-websocket-协议扩展)
7. [配置三层落地](#7-配置三层落地)
8. [邀请函方案（Q7 定案：路线 B）](#8-邀请函方案)
9. [/admin 扩容设计](#9-admin-扩容设计)
10. [/screen 增强设计](#10-screen-增强设计)
11. [分阶段任务列表（PORT-BE / AD / SC / IN，共 13 项）](#11-分阶段任务列表)
12. [依赖与配置清单](#12-依赖与配置清单)
13. [代理坑、回归红线与共享知识](#13-代理坑回归红线与共享知识)
14. [风险与验证手段](#14-风险与验证手段)
15. [待明确事项（8 项）](#15-待明确事项)

---

## 1. 移植策略总览

### 1.1 逐能力移植策略表

> 「移植方式」说明：**移植** = 后端照主仓库形状重写、前端按 Next.js 重新实现；**改造** = 现有 worktree 代码增强；**复用** = 已有能力不动。data 形状以主仓库 DTO 为准，鉴权/HTTP 语义按 PRD §3.1 换算。

#### 阶段 P1：后端能力补齐

| # | 能力 | 移植方式 | 策略要点 |
| --- | --- | --- | --- |
| P1-01 | `site_setting` + `media` 两表 | 移植 | MySQL 版进 `wedding_show.sql`（`CREATE TABLE IF NOT EXISTS` 幂等），H2 版进 `db/h2-schema.sql`；Domain/Mapper 用 MyBatis-Plus 照现有惯例 |
| P1-02 | 管理台 API 族 `/admin/api/**`（23 端点） | 移植 | 单一 `AdminController` + `AdminQueryService`（聚合查询）；路径/参数/data 形状照主仓库；鉴权统一 JWT `Authorization: Bearer`（ADMIN） |
| P1-03 | 登录签发管理 Token | 复用 | 沿用 `/manage/login`（JWT `{token,role:"ADMIN",expiresIn:7200}`；2026-10-23 起 `POST` body `{pwd}`，原 GET 查询串已废弃），**不新增** `/admin/api/login`；`web` adminApi 登录函数已存在 |
| P1-04 | 概览统计 8 项 | 移植 | `AdminOverviewDto` 8 字段；一条聚合 SQL（或 8 条 count）在 `AdminQueryService`，与主仓库计数口径逐一核对 |
| P1-05 | 中奖名单 CSV 导出 | 移植 | `GET /admin/api/win/export`；`Content-Disposition: attachment; filename*=UTF-8''{URLEncoder.encode}`；BOM 头 `\uFEFF` 保证 Excel 中文；列：姓名/奖品/时间/领取状态 |
| P1-06 | 站点设置管理 | 移植 | `AdminSettingController` + `SiteSettingService`；覆盖值存 `site_setting` key=`public`（JSON patch 深合并 yaml 默认）；回读 `maskSecrets`（password→""）；reset 清覆盖值 |
| P1-07 | 公开配置下发 | 移植 | `ConfigController`：`/config/public`（JSON）、`/config/public.js`（`window.__SITE__=...`，`</`→`<\/` 防截断，no-cache）、`/config/screen-state`、`/config/screen-verify`；`PublicConfigDto` 形状照主仓库（brand/map/share/features/invite/screen/mini/wechatEnabled） |
| P1-08 | 运行时状态 `SiteRuntimeState` | 移植 | Intent（落库 `site_setting` key=`runtime`，v2 格式）与 Live（纯内存）拆分；`/manage/setting` 改读运行态（响应形状 `data:boolean` 不变）；worktree 无历史数据，直接按 v2 落地（非目标 N9） |
| P1-09 | WS code 3/4/5/6 | 移植 | `DefinedCode` 增 `CLEAR_BULLET(3)`/`ANNOUNCE(4)`/`SHOW_WINNERS(5)`/`BULLET_SWITCH(6)`；广播入口统一（先 wake 再发）；data 形状见 §6 |
| P1-10 | 弹幕开关服务端生效 | 移植 | `/bullet/sendBullet` 检查运行态 `bulletEnabled`，关闭时返回业务负码、`msg="弹幕已关闭"`（Q12）；小程序展示 msg 即可，无需发版 |
| P1-11 | 大屏控制 API（6 端点） | 移植 | `ScreenController`：`status`/`bullet-switch`/`announce`/`clear-bullet`/`refresh-image`/`show-winners`；范围仅此 6 项（N3 其余不移植）；broadcast 统一入口；无大屏在线时如实返回提示文案（照主仓库语义），不笼统报成功 |
| P1-12 | 曲库 API | 移植 | `MediaController` + `MediaService`：上传**音频落盘**（`${site.media.storage-path}` 目录，DB 只存元数据，`file_data` 保留空值——Q11 定案）；`raw/{id}` 支持 HTTP Range（磁盘文件 Spring `ResourceRegion` 手工切片返回 206）；`durationMs` 由前端上传时用 `Audio` 元数据计算后作为参数传入（**不新增** `/media/duration` 端点，行为等价、契约更小） |
| P1-13 | 图片直链 `/image/raw/{id}` | 移植 | `ImageController` 新增；公开读（白名单 `^/image/raw/\d+$`，注意与既有 `^/image/\d+$` 并存不冲突）；`Content-Type` 按 `file_type`；BLOB 直出 |
| P1-14 | JWT 白名单与角色边界 | 改造 | `application.yaml` 白名单追加 `/config/**`、`/media/list`、`/media/raw/**`、`/image/raw/**`；新增 ADMIN 前缀规则 `/admin/api/**`（login 不存在故无需豁免）；USER Token 访问 → HTTP 403 |

#### 阶段 P2：管理台扩容

| # | 能力 | 移植方式 | 策略要点 |
| --- | --- | --- | --- |
| P2-01 | 概览 Tab | 新增 | `OverviewTab`：8 张统计卡片，`GET overview`，刷新按钮 + 进 Tab 自动加载 |
| P2-02 | 活动与奖品 Tab | 新增 | `ActivityPrizeTab`：活动 CRUD（名称/code/开奖时间/描述）+ 选中活动后奖品 CRUD（名称/数量/排序）；删除语义照主仓库（奖品被占用拒绝删除并提示） |
| P2-03 | 开奖 Tab | 新增 | `DrawTab`：手动开奖、重新开奖（清空重抽）、重置（可选清参与记录）；高危操作全部走既有 `ConfirmDialog` 二次确认 |
| P2-04 | 中奖名单增强 | 改造 | `WinnersTab` 增：活动筛选、标记已领取/取消、撤销单条、CSV 导出（`window.open` 或 a 标签带 Bearer——**导出经 fetch blob 下载**，因需 Authorization 头） |
| P2-05 | 弹幕管理增强 | 改造 | `BulletsTab` 增：分页（`PageResultDto` 总数驱动）、关键词搜索、删除单条、批量清理（all/banned/keyword，清理需二次确认）、只看未封禁 |
| P2-06 | 图片墙增强 | 改造 | `ImagesTab`：多选串行上传（逐张结果反馈）、缩略图改 `/image/raw/{id}`、删除、一键推送（`image/display`） |
| P2-07 | 曲库 Tab | 新增 | `MediaTab`：多选上传、试听（`<audio controls>` 指 `/media/raw/{id}` 可拖进度）、改名、删除、一键设为邀请函/大屏背景音乐（写 `setting/public` 的 `invite.musicUrl`/`screen.musicUrl`）、「正在被谁使用」标注（读当前配置比对） |
| P2-08 | 用户 Tab | 新增 | `UsersTab`：分页、按昵称/openid 搜索、封禁/解禁（解禁不二次确认、封禁二次确认——按 docs/04 线框口径） |
| P2-09 | 大屏控制 Tab | 新增 | `ScreenControlTab`：在线台数、弹幕开关（可写，服务端生效）、公告、清屏、刷新图片墙、推送中奖名单；模板/动画/填充/音乐四组展示配置经 `setting/public` 保存（触发 code 2）；取代并移除现有「设置」Tab（P2-11） |
| P2-10 | 邀请函 Tab | 新增 | `InviteTab` = 编辑器容器（见 §9.3）：照片/文字/音乐/地图/模板五组 + 真机比例预览 iframe（390×844） |
| P2-11 | 旧设置 Tab 移除 | 改造 | `SettingsTab.tsx` 删除；弹幕开关并入大屏控制；`AdminShell` Tab 组重排为 10 项 |
| P2-12 | 导航分组与登录态 | 改造 | `AdminShell` 沿用 docs/03 单页 Tab 决策；全部请求经 `request()` + Bearer；401 分流已有（docs/04 已交付），无新改造 |

#### 阶段 P3：大屏增强

| # | 能力 | 移植方式 | 策略要点 |
| --- | --- | --- | --- |
| P3-01 | WS code 3/4/5/6 处理 | 改造 | `ws.ts` 订阅模型不变，`screen/page.tsx` 分发器增 4 分支；未知 code 忽略不报错（保留容错惯例） |
| P3-02 | 公告横幅 | 新增 | `AnnounceBanner.tsx`：常挂展示、层级压过照片与弹幕（z-index 最高、弹幕层让位） |
| P3-03 | 中奖名单层 | 新增 | `WinnersOverlay.tsx`：`[{userName,prizeName}]` 全屏名单层，空数组关闭 |
| P3-04 | 状态拉齐 | 改造 | `ws.ts` `onStatusChange` open 态回调中拉 `GET /config/screen-state`（主仓库 socket open 回调拉 state 模式的等价实现），刷新/重连/首开三场景全覆盖 |
| P3-05 | 背景音乐配置驱动 | 改造 | `screen/MusicPlayer.tsx` 升级：曲目=`screen.musicUrl`、音量/开关来自配置、首次交互开启提示层、右下角静音小图标（M 键切换）；配置变更经 code 2 重拉生效 |
| P3-06 | 展示模板 4 种 | 改造 | `ImagesCarousel.tsx` 按 `screen.template`（full/frame/polaroid/kenburns）渲染；1080p 与 4K 各验一次 |
| P3-07 | 切换动画 | 改造 | `screen.effect`（fade/slide/cube/flip/coverflow/random）；random 以 fade 打底 + 随机入场动画类（**数据驱动绑定**，规避克隆节点丢类问题） |
| P3-08 | 照片填充方式 | 改造 | `screen.fit`（auto 阈值 0.8/cover/blur/contain）；resize 监听重算 |
| P3-09 | 图片源直链化 | 改造 | 轮播数据源改 `/image/raw/{id}`；`/image/list` 契约不变（Q4：Base64 字段保留给小程序） |
| P3-10 | 断线提示 | 改造 | `ConnectionBadge.tsx` 扩展：closed 超 5s 左下角「与后台的连接已断开」，重连成功自动消失并触发状态拉齐 |
| P3-11 | 大屏密码门 | 新增 | `PasswordGate.tsx` + `POST /config/screen-verify`；`passwordRequired` 随 `screen-state` 下发；通过后 sessionStorage 记忆；密码明文永不下发 |

#### 阶段 P4：邀请函体系

| # | 能力 | 移植方式 | 策略要点 |
| --- | --- | --- | --- |
| P4-01 | 配置驱动 | 改造 | 全部文案/照片/音乐/坐标/AK 来自 `/config/public`；**解析期同步加载方案见 §8（路线 B，Q7 定案）** |
| P4-02 | 8 套静态模板 | 移植 | 静态资产路线：`web/public/invite/**`（8 模板目录 + 公共 JS 四件套从主仓库原样拷贝）；`/invitation` 按 `invite.layout` 分流（见 §8.3） |
| P4-03 | 婚礼文案字段 | 移植 | `brand.*` + `invite.copy.*`；农历由 `lunar.js` 前端换算（静态模板直接用主仓库 JS；Next classic 分支用 npm 包 `lunar-typescript` 或拷贝同款脚本） |
| P4-04 | 邀请函照片 | 移植 | `invite.photos[]` + `photoFocal`；无配置时本地兜底素材（`/invite/assets/`） |
| P4-05 | 邀请函背景音乐 | 移植 | `invite.musicUrl`（曲库或外链）+ 开关；兜底本地 mp3 |
| P4-06 | 百度地图页 | 移植 | BMap + `map.*`（BD-09 坐标/缩放/标注名/详址）；AK 未配置显示说明行（静态模板沿用主仓库 `showMapFailure` 降级） |
| P4-07 | 微信分享卡片配置化 | 改造 | `/wxconfig/getH5Config` 保留；后端将 `site_setting` 覆盖值中的 `share.*` 合并进返回（服务端合并，前端无感） |
| P4-08 | 编辑器 | 新增 | `InviteTab` 内嵌：照片/文字/音乐/地图标签页 + 390×844 iframe 预览（指向静态入口 `?__edit=1`）+ 槽位高亮双向呼应 + `elementsFromPoint` 命中测试；P1 级交互（反向选中）若工期紧可降级为「保存后预览刷新」，P0 主链路（保存→预览即时变化）必须达成 |
| P4-09 | 地图选点组件 | 移植 | iframe `map-picker.html` 等价方案：静态资产 `web/public/invite/map-picker.html`（从主仓库拷贝改造），AK 经 URL 参数进 iframe；postMessage 回填坐标 |
| P4-10 | 视频邀约 | 不移植 | P1 级可选（PRD P4-10）；编辑器不出现视频标签页（classic 无视频板块，与主仓库一致）；本轮按非目标处理，仅留 `invite.videoUrl` 配置位 |
| P4-11 | 模板库选择器 | 新增 | `TemplatePicker`：8 套缩略图 + 名称，选用即写 `invite.layout`（保存触发预览刷新）；缩略图为静态资产截图 |

### 1.2 移植总量

| 维度 | 数量 |
| --- | --- |
| 新增后端端点 | **44 个**（AdminController 23 + AdminSetting 3 + Config 4 + Media 7 + Screen 6 + Image raw 1） |
| 新增数据表 | 2 张（`site_setting`、`media`） |
| WS 新增指令码 | 4 个（code 3/4/5/6） |
| `/admin` Tab | 5 → 10（移除旧设置 Tab，新增 6 个、升级 3 个） |
| 邀请函模板 | 8 套（classic 由现有 Next 实现承接 + 7 套静态模板新增） |
| 工程任务 | 13 项（BE×5 / AD×4 / SC×2 / IN×2），四阶段串行、阶段内并行 |

---

## 2. 现状核实

工程师开工前必读。以下为 worktree 基线已核实的关键事实（决定移植策略）：

1. **`DefinedCode.java` 当前仅 `BULLET(1)`、`UPDATE_IMG(2)` 两个指令码**，另有 HTTP 语义码 SUCCESS/ERROR/NOUSER/UNAUTHORIZED/FORBIDDEN 等共用枚举——新增 4 个 WS 指令码时**只加枚举项，不动 HTTP 码**。
2. **`web/src/lib/ws.ts` 为订阅模型**（`subscribe`/`onStatusChange`/单例重连 5s），`/screen` 页面按消息分发——扩展 code 3~6 无需改封装层，只改页面分发器；`onStatusChange` 的 open 回调是 P3-04 状态拉齐的天然挂点。
3. **`request.ts` 已支持 Bearer 双 Token 分流**（docs/04 交付：TokenKind 推断 + 401 按类型清理 + `formData` 选项）——/admin 扩容直接复用，**401 分流逻辑本轮零改动**。
4. **现有 `/admin` 5 Tab**（LoginForm/AdminShell/WinnersTab/BulletsTab/ImagesTab/SettingsTab + ConfirmDialog/Toast/ListStates）——`SettingsTab.tsx` 将被删除（P2-11），其余 Tab 为增量升级。
5. **`web/src/app/invitation/page.tsx` 已是配置可扩展的 classic 渲染实现**（InvitationPager + Section0~6 + Anim/Typewriter/MusicPlayer/WxShare）——P4 保留其为 classic 分支，**不推倒重做动画时间轴**（PRD Q6）。
6. **`ImageController` 现有白名单正则 `^/image/\d+$`**——新增 `/image/raw/{id}` 需另加 `^/image/raw/\d+$`，两者不冲突但**注意顺序**（先 raw 后纯数字均可，互斥无歧义）。
7. **`ManageController` 的 `GET /manage/setting`** 现读 DB 配置表——P1-08 改读运行态后响应形状 `data:boolean` 不变，小程序零改动。
8. **H2 建表脚本规则**（首轮交付）：幂等 `CREATE TABLE IF NOT EXISTS`、`"order"`/`"user"` 保留字引号转义——新表 `site_setting`/`media` 无保留字冲突，照惯例即可。
9. **`wedding_show.sql` 的 `activity_win` 表缺 `is_get` 列**（首轮 §16 已记录）——本轮 P2-04 的「标记已领取」依赖该列，生产部署仍需 `ALTER TABLE activity_win ADD COLUMN is_get tinyint(1) NULL;`，随移植一起在部署文档重申。
10. **multipart 无上限**（`max-file-size: -1` 已配置）——音频上传直接可用，但 P1-12 落盘方案绕开 `max_allowed_packet`（longblob 只存空值）。

---

## 3. 系统架构与组件设计

### 3.1 分层总览

沿用 worktree 基线架构（Next.js 单体 + Spring Boot 3.1 单体 + H2/MySQL），本轮为**增量扩展**，不引入新框架、零新增前端依赖（docs/04 决策延续）：

```
┌─ 小程序（零改动）────────────────────────────────────────────┐
│   /activity/*  /bullet/*  /manage/*  /image/*  /wxconfig/*   │  ← 21 项契约不变
└──────────────────────────────────────────────────────────────┘
┌─ web（Next.js 14 App Router）────────────────────────────────┐
│  /admin（10 Tab）      /screen（增强）      /invitation+静态   │
│  adminApi.ts 扩容      ws.ts+分发器        /invite/** 静态资产 │
└───────────────┬──────────────────────────────────────────────┘
                │ HTTPS / WSS（JWT Bearer）
┌─ server（Spring Boot 3.1）───────────────────────────────────┐
│ Controller: Manage · Activity · Bullet · Image · WX*          │
│           + AdminController · AdminSettingController          │
│           + ConfigController · MediaController · ScreenCtrl   │
│ Service:   现有 7 个 + SiteSetting · SitePublicConfig ·       │
│            MediaService · ScreenControlService · AdminQuery   │
│ meta:      SiteConfigProp · SiteRuntimeState（新）             │
│ WS:        WeddingShowBulletHandler（广播统一入口）            │
└───────────────┬──────────────────────────────────────────────┘
                │ MyBatis-Plus
┌─ DB（H2 验证 / MySQL 生产）──────────────────────────────────┐
│  既有 7 表 + site_setting（配置覆盖值/运行态） + media（曲库） │
└──────────────────────────────────────────────────────────────┘
```

### 3.2 类图（新增/改动部分）

```mermaid
classDiagram
    direction TB

    class DefinedCode {
        <<enum>>
        BULLET = 1
        UPDATE_IMG = 2
        CLEAR_BULLET = 3
        ANNOUNCE = 4
        SHOW_WINNERS = 5
        BULLET_SWITCH = 6
    }

    class SiteConfigProp {
        <<meta @ConfigurationProperties site:>>
        +String activityCode
        +Brand brand
        +MapConfig map
        +Share share
        +Admin admin
        +Features features
        +Screen screen
        +Media media
    }

    class SiteRuntimeState {
        <<meta>>
        -boolean bulletEnabled
        -String announce
        -List~WinnerShow~ winners
        -boolean winnersShowing
        -LiveState live
        +persist() void
        +loadFromDb() void
        +toScreenDto() ScreenStateDto
    }

    class SiteSettingService {
        +getMerged() JsonNode
        +savePatch(patch JsonNode) JsonNode
        +reset() void
        +getOverride() String
        -deepMerge(base, patch) JsonNode
        -maskSecrets(config) JsonNode
    }

    class SitePublicConfigService {
        +buildPublicConfig() PublicConfigDto
        +buildPublicJs() String
        +buildScreenState() ScreenStateDto
    }

    class AdminController {
        +overview() ResEntity
        +activityList() ResEntity
        +activitySave(a Activity) ResEntity
        +activityDelete(id Long) ResEntity
        +activityDraw(activityId Long) ResEntity
        +activityReset(activityId, clearJoin) ResEntity
        +prizeList(activityId) ResEntity
        +prizeSave(p ActivityPrize) ResEntity
        +prizeDelete(id Long) ResEntity
        +winList(q PageQuery) ResEntity
        +winGot(id, got) ResEntity
        +winRevoke(id Long) ResEntity
        +winExport(activityId) ResponseEntity~byte[]~
        +joinList(q PageQuery) ResEntity
        +bulletList(q BulletQuery) ResEntity
        +bulletDelete(id Long) ResEntity
        +bulletClear(scope, keyword) ResEntity
        +userList(q PageQuery) ResEntity
        +userBan(uid, bulletId, banned) ResEntity
        +imageList(q PageQuery) ResEntity
        +imageUpload(file) ResEntity
        +imageDelete(id Long) ResEntity
        +imageDisplay(id Long) ResEntity
    }

    class AdminQueryService {
        +overview() AdminOverviewDto
        +winPage(q) PageResultDto~WinnerAdminDto~
        +joinPage(q) PageResultDto~JoinAdminDto~
        +userPage(q) PageResultDto~UserAdminDto~
        +csvExport(activityId) byte[]
    }

    class AdminSettingController {
        +getPublic() ResEntity
        +savePublic(patch JsonNode) ResEntity
        +reset() ResEntity
    }

    class ConfigController {
        +publicConfig() ResEntity
        +publicJs() ResponseEntity~String~
        +screenState() ResEntity
        +screenVerify(password) ResEntity
    }

    class MediaController {
        +list(kind, screenOnly) ResEntity
        +upload(file, name, durationMs) ResEntity
        +raw(id Long) ResponseEntity~Resource~
        +rename(id, name) ResEntity
        +delete(id Long) ResEntity
        +meta(id Long) ResEntity
        +screenBatch(ids, enabled) ResEntity
    }

    class MediaService {
        -Path storagePath
        +upload(file, name, durationMs) MediaMetaDto
        +readResource(id, range) ResourceRegion
        +delete(id) void
        +isInUse(id) String
    }

    class ScreenController {
        +status() ResEntity
        +bulletSwitch(enabled) ResEntity
        +announce(text) ResEntity
        +clearBullet() ResEntity
        +refreshImage() ResEntity
        +showWinners(winners) ResEntity
    }

    class ScreenControlService {
        -SiteRuntimeState runtime
        +broadcast(DefinedCode, data) int
        +onlineCount() int
    }

    class WeddingShowBulletHandler {
        <<existing>>
        +sendToAll(DefinedCode, data) void
    }

    class SiteSetting {
        <<domain 新表>>
        +String settingKey
        +String settingValue
        +Date updateDate
    }

    class Media {
        <<domain 新表>>
        +Long id
        +String name
        +String filename
        +String fileType
        +Long fileSize
        +String mediaKind
        +byte[] fileData
        +String groupName
        +String tags
        +Boolean screenEnabled
    }

    DefinedCode --> WeddingShowBulletHandler : 指令码
    AdminController --> AdminQueryService
    AdminController --> ScreenControlService : image/display→code 2
    AdminSettingController --> SiteSettingService
    SiteSettingService --> SiteSetting : 持久化覆盖值/运行态
    ConfigController --> SitePublicConfigService
    SitePublicConfigService --> SiteRuntimeState : screen-state
    SitePublicConfigService --> SiteConfigProp : yaml 默认值
    SiteSettingService --> SiteConfigProp : 深合并基线
    MediaController --> MediaService
    ScreenController --> ScreenControlService
    ScreenControlService --> SiteRuntimeState : 写 Intent
    ScreenControlService --> WeddingShowBulletHandler : code 3~6 广播
    SiteRuntimeState --> SiteSetting : key=runtime
```

### 3.3 关键时序：保存大屏模板 → 大屏即时切换（P2-09 / P3-06 主链路）

```mermaid
sequenceDiagram
    participant A as AdminScreenControlTab
    participant API as AdminSettingController
    participant SS as SiteSettingService
    participant SC as ScreenControlService
    participant WS as WeddingShowBulletHandler
    participant S as /screen 页面
    participant C as ConfigController

    A->>API: POST /admin/api/setting/public<br/>{screen:{template:"polaroid"}}
    API->>SS: savePatch(patch)
    SS->>SS: deepMerge(yaml默认, 覆盖值)
    SS->>SS: site_setting[key=public] 持久化
    SS->>SC: 含 screen 展示字段 → 广播
    SC->>WS: sendToAll(UPDATE_IMG=2)
    WS-->>S: {code:2}
    S->>C: GET /config/public
    C-->>S: PublicConfigDto(新 template)
    S->>S: ImagesCarousel 按 polaroid 重渲染
    Note over A,S: 全程无需刷新页面，3s 内生效
```

### 3.4 关键时序：弹幕开关 → 服务端拒收（P1-10）

```mermaid
sequenceDiagram
    participant Ad as AdminScreenControlTab
    participant SC as ScreenControlService
    participant WS as WS Handler
    participant MP as 小程序
    participant BC as BulletController

    Ad->>SC: POST /admin/api/screen/bullet-switch?enabled=false
    SC->>SC: runtime.bulletEnabled=false<br/>persist→site_setting[key=runtime]
    SC->>WS: sendToAll(BULLET_SWITCH=6,"false")
    WS-->>MP: {code:6,data:"false"}
    MP->>BC: POST /bullet/sendBullet
    BC->>BC: 检查 runtime.bulletEnabled
    BC-->>MP: {code:-1, msg:"弹幕已关闭"}
    Note over BC,MP: 重启后运行态从 site_setting 恢复
```

### 3.5 关键时序：邀请函解析期同步加载（P4-01，§8 详述）

```mermaid
sequenceDiagram
    participant B as 浏览器
    participant N as Next/静态服务
    participant S as Boot /config/public.js
    participant M as 百度地图 CDN

    B->>N: GET /invite/film/（或 /invitation classic）
    N-->>B: HTML（head 内含同步 script 标签）
    Note over B: 解析期（parse-time）逐个执行：
    B->>S: ① script src=/config/public.js 同步加载
    S-->>B: window.__SITE__={...}（含 map.ak）
    B->>S: ② lunar.js / site-config.js 同步加载
    B->>M: ③ 有 AK 时 document.write BMap 主脚本
    M-->>B: BMap 就绪（解析完成前）
    Note over B,M: 任何一步改异步 fetch 均破坏时序<br/>（BMap 内部 document.write 在解析期外执行会白屏）
```

---

## 4. 新增 API 契约

> 通用约定：统一响应体 `ResEntity{code,msg,data}`，成功 code=200；未授权 HTTP 401、角色不足 HTTP 403；鉴权头 `Authorization: Bearer <adminToken>`（下表「鉴权」列 ADMIN 均指此）；分页入参 `page/size`（默认 1/10）、出参 `PageResultDto{records,total,pageNum,pageSize,pages}`。路径与参数**照主仓库原样**，仅鉴权方式换算（R1/R3）。

### 4.1 管理台 API 族（AdminController，23 端点）

| # | 端点 | 鉴权 | 参数 / 请求体 | 响应 data（形状照主仓库） |
| --- | --- | --- | --- | --- |
| 1 | `GET /admin/api/overview` | ADMIN | — | `AdminOverviewDto{activityCount, joinCount, winCount, winGotCount, bulletCount, imageCount, userCount, bannedUserCount}` |
| 2 | `GET /admin/api/activity/list` | ADMIN | — | `List<ActivityAdminDto>`（含 id/name/code/drawTime/desc/参与数/中奖数） |
| 3 | `POST /admin/api/activity/save` | ADMIN | body: `Activity`（新增无 id / 修改带 id） | 保存后的 `Activity` |
| 4 | `POST /admin/api/activity/delete?id=` | ADMIN | id | void（被引用时按主仓库语义拒绝） |
| 5 | `POST /admin/api/activity/draw?activityId=` | ADMIN | activityId | `List<WinnerAdminDto>` 本次开奖结果；重复开奖按主仓库语义拒绝 |
| 6 | `POST /admin/api/activity/reset?activityId=&clearJoin=` | ADMIN | activityId, clearJoin(boolean) | void（清中奖记录，可选清参与记录） |
| 7 | `GET /admin/api/prize/list?activityId=` | ADMIN | activityId | `List<PrizeAdminDto>`（按 sort 排序） |
| 8 | `POST /admin/api/prize/save` | ADMIN | body: `ActivityPrize`（name/count/sort/activityId） | 保存后的 `ActivityPrize` |
| 9 | `POST /admin/api/prize/delete?id=` | ADMIN | id | void（已有中奖记录占用的奖品拒绝删除，文案照主仓库） |
| 10 | `GET /admin/api/win/list` | ADMIN | activityId?, page, size | `PageResultDto<WinnerAdminDto>`（userName/avatarUrl/prizeName/isGet/createDate） |
| 11 | `POST /admin/api/win/got?id=&got=` | ADMIN | id, got(boolean) | void（标记领取/取消） |
| 12 | `POST /admin/api/win/revoke?id=` | ADMIN | id | void（撤销后用户恢复「已加入未开奖」可再抽） |
| 13 | `GET /admin/api/win/export?activityId=` | ADMIN | activityId | **CSV 文件流**（非 JSON）；`Content-Type: text/csv; charset=UTF-8`、`Content-Disposition: attachment; filename*=UTF-8''...`、BOM 头；列：姓名/奖品/时间/领取状态 |
| 14 | `GET /admin/api/join/list` | ADMIN | activityId?, page, size | `PageResultDto<JoinAdminDto>` |
| 15 | `GET /admin/api/bullet/list` | ADMIN | page, size, keyword?, flag?(banned/unbanned) | `PageResultDto<BulletManageItem>`（内容/昵称头像/时间/封禁态；keyword 匹配内容与昵称） |
| 16 | `POST /admin/api/bullet/delete?id=` | ADMIN | id | void |
| 17 | `POST /admin/api/bullet/clear?scope=&keyword=` | ADMIN | scope=`all`\|`banned`\|`keyword`, keyword? | `{deleted: n}`（scope=banned 删被封禁用户全部弹幕；keyword 需带 keyword 参数） |
| 18 | `GET /admin/api/user/list` | ADMIN | page, size, keyword?(昵称/openid 前缀), onlyBanned? | `PageResultDto<UserAdminDto>` |
| 19 | `POST /admin/api/user/ban` | ADMIN | uid? 或 bulletId?（二选一，bulletId 用于从弹幕行直接禁言）、banned(boolean) | void |
| 20 | `GET /admin/api/image/list` | ADMIN | page, size | `PageResultDto<ImageMetaDto>`（含 `/image/raw/{id}` 拼好的 url） |
| 21 | `POST /admin/api/image/upload` | ADMIN | multipart `file` | `ImageMetaDto`（复用现有 ImageService 存储链路） |
| 22 | `POST /admin/api/image/delete?id=` | ADMIN | id | void（删 BLOB + 缓存失效） |
| 23 | `POST /admin/api/image/display?id=` | ADMIN | id | void（设为展示图 + 广播 code 2）；无大屏在线时返回如实提示（照主仓库文案语义，非笼统成功） |

### 4.2 站点设置（AdminSettingController，3 端点）

| # | 端点 | 鉴权 | 参数 / 请求体 | 响应 data |
| --- | --- | --- | --- | --- |
| 24 | `GET /admin/api/setting/public` | ADMIN | — | `AdminSiteSettingDto{config(脱敏后合并配置), override(原始覆盖值 JSON 串), customized(哪些段被覆盖)}`；`admin.password`/`screen.password` 回读为 `""` |
| 25 | `POST /admin/api/setting/public` | ADMIN | body: JSON patch（只传改动字段，深合并） | 合并后的完整 `config`；**副作用**：patch 含 `screen` 展示类字段（template/effect/fit/musicUrl 等非静默字段）时广播 code 2（wake + 重拉），仅改静默字段（密码类）不广播 |
| 26 | `POST /admin/api/setting/reset` | ADMIN | — | void（覆盖值清空回 yaml 默认） |

### 4.3 公开配置（ConfigController，4 端点）

| # | 端点 | 鉴权 | 参数 / 请求体 | 响应 |
| --- | --- | --- | --- | --- |
| 27 | `GET /config/public` | 公开 | — | `PublicConfigDto{brand{groom,bride,weddingDate,dateShort,place,address,contact,title}, map{ak,longitude,latitude,zoom,placeName}, share{title,desc,link,imageUrl}, features{sendBullet}, invite{layout,photos[],musicUrl,copy{},photoFocal,rsvpEnabled,commentsEnabled,videoUrl}, screen{template,effect,intervalSeconds,fit,musicUrl,musicVolume?,announcePosition,passwordRequired...}, mini{...}, wechatEnabled}`；**无任何密码字段** |
| 28 | `GET /config/public.js` | 公开 | — | `Content-Type: text/javascript; charset=UTF-8` + `Cache-Control: no-cache`；内容 `window.__SITE__={...};`（JSON 内 `</` → `<\/` 防止 script 标签截断） |
| 29 | `GET /config/screen-state` | 公开 | — | `ScreenStateDto{bulletEnabled, announce, winnersShowing, winners[], screenPasswordSet, template, effect, fit, musicUrl, musicVolume...}`（大屏拉齐运行态用） |
| 30 | `POST /config/screen-verify` | 公开 | body: `{password}` | 双侧 trim 比对；成功 `{ok:true}`；失败业务负码；「没配密码」与「密码错误」不区分提示文案（照主仓库） |

### 4.4 曲库（MediaController，7 端点）

| # | 端点 | 鉴权 | 参数 / 请求体 | 响应 data |
| --- | --- | --- | --- | --- |
| 31 | `GET /media/list` | 公开（白名单） | kind?(audio), screenOnly?(boolean) | `List<MediaMetaDto>{id,name,fileType,fileSize,mediaKind,url:"/media/raw/{id}",groupName,tags,screenEnabled,durationMs}` |
| 32 | `POST /media/upload` | 公开→**收窄为 ADMIN**（主仓库公开，worktree 按 R1 收紧，见 §15-3） | multipart `file`，可选 `name`、`durationMs`（前端经 Audio 元数据计算） | `MediaMetaDto`；音频落盘 `${site.media.storage-path}`，`file_data` 存空值 |
| 33 | `GET /media/raw/{id}` | 公开（白名单） | 可选 `Range` 头 | 音频字节流：无 Range 200 全量；有 Range 206 Partial（`ResourceRegion` 切片）；`Content-Type` 按 file_type；`Accept-Ranges: bytes`；防目录穿越 |
| 34 | `POST /media/rename?id=&name=` | ADMIN | id, name | `MediaMetaDto` |
| 35 | `POST /media/delete?id=` | ADMIN | id | void（删盘上文件 + 记录；被 `invite.musicUrl`/`screen.musicUrl` 引用时按主仓库语义提示） |
| 36 | `GET /media/meta?id=` | 公开 | id | `MediaMetaDto` |
| 37 | `POST /media/screen-batch?ids=&enabled=` | ADMIN | ids(逗号分隔), enabled(boolean) | void（批量标记大屏可用） |

> 主仓库另有 `/media/duration`、`/media/duration/pending`——**不移植**（P1-12 已定：durationMs 前端上传时计算传入），见 §15-4。

### 4.5 大屏控制（ScreenController，6 端点）

| # | 端点 | 鉴权 | 参数 / 请求体 | 行为与响应 |
| --- | --- | --- | --- | --- |
| 38 | `GET /admin/api/screen/status` | ADMIN | — | `ScreenStatusDto{online(在线台数), previews, bulletEnabled, announce, winnersShowing, screenPasswordSet, wsPath, lifecycle}` |
| 39 | `POST /admin/api/screen/bullet-switch?enabled=` | ADMIN | enabled(boolean) | 写运行态 + 广播 code 6（data=`"true"`/`"false"`） |
| 40 | `POST /admin/api/screen/announce` | ADMIN | body: `{text}`（空串=关闭） | 写运行态 + 广播 code 4（data=公告文本或空串） |
| 41 | `POST /admin/api/screen/clear-bullet` | ADMIN | — | 广播 code 3；无大屏在线时如实返回「当前没有大屏在线」类提示 |
| 42 | `POST /admin/api/screen/refresh-image` | ADMIN | — | 广播 code 2（大屏重拉配置与图片） |
| 43 | `POST /admin/api/screen/show-winners` | ADMIN | body: `[{userName,prizeName}]`（空数组=关闭） | 写运行态 + 广播 code 5 |

### 4.6 图片直链（ImageController，1 端点）

| # | 端点 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| 44 | `GET /image/raw/{id}` | 公开（白名单 `^/image/raw/\d+$`） | 图片原始字节；`Content-Type` 按 `file_type`；`Cache-Control: public, max-age=86400`（图片不可变，可激进缓存）；供大屏/管理台 `<img>` 直连，替代 Base64 整包 |

### 4.7 行为变化的既有端点（非新增，登记）

| 端点 | 变化 |
| --- | --- |
| `GET /manage/setting` | 数据源改读运行态（`SiteRuntimeState.bulletEnabled`）；响应形状 `data:boolean` 不变 |
| `POST /bullet/sendBullet` | 运行态开关关闭时拒收：业务负码 + `msg="弹幕已关闭"`（Q12） |
| `GET /wxconfig/getH5Config` | 返回前合并 `site_setting` 覆盖值中的 `share.*`（P4-07） |
| `POST /manage/login`（body `{pwd}`；2026-10-23 起，原 GET 查询串传口令已废弃） | 不变；其签发的 ADMIN Token 可访问全部 `/admin/api/**`（P1-03） |

---

## 5. 数据库变更

### 5.1 MySQL 版（追加进 `wedding_show.sql`，`IF NOT EXISTS` 幂等）

```sql
-- 站点设置：key-value 存储（覆盖值 key=public / 运行态 key=runtime）
CREATE TABLE IF NOT EXISTS site_setting (
    setting_key   varchar(64)  NOT NULL COMMENT '设置键：public=配置覆盖值, runtime=运行时状态',
    setting_value longtext     NULL COMMENT 'JSON 值（public 为 JSON patch，runtime 为 v2 运行态）',
    update_date   datetime     NULL COMMENT '更新时间',
    PRIMARY KEY (setting_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='站点设置表';

-- 曲库：音频文件落盘，DB 只存元数据（file_data 保留同构、存空值）
CREATE TABLE IF NOT EXISTS media (
    id             bigint       NOT NULL AUTO_INCREMENT COMMENT '主键',
    name           varchar(255) NULL COMMENT '展示名（可改名）',
    filename       varchar(255) NULL COMMENT '盘上文件名（uuid.ext）',
    file_type      varchar(64)  NULL COMMENT 'MIME 类型',
    file_size      bigint       NULL COMMENT '字节数',
    media_kind     varchar(16)  NULL COMMENT 'audio / video（本轮只消费 audio）',
    file_data      longblob     NULL COMMENT '保留字段，音频落盘后为空',
    group_name     varchar(64)  NULL COMMENT '分组',
    tags           varchar(255) NULL COMMENT '标签',
    screen_enabled tinyint(1)   NULL DEFAULT 0 COMMENT '是否大屏可用',
    create_date    datetime     NULL COMMENT '上传时间',
    PRIMARY KEY (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='曲库媒体表';
```

### 5.2 H2 版（追加进 `server/.../resources/db/h2-schema.sql`）

```sql
CREATE TABLE IF NOT EXISTS site_setting (
    setting_key   VARCHAR(64)  NOT NULL PRIMARY KEY,
    setting_value CLOB,
    update_date   TIMESTAMP
);

CREATE TABLE IF NOT EXISTS media (
    id             BIGINT       NOT NULL AUTO_INCREMENT PRIMARY KEY,
    name           VARCHAR(255),
    filename       VARCHAR(255),
    file_type      VARCHAR(64),
    file_size      BIGINT,
    media_kind     VARCHAR(16),
    file_data      BLOB,
    group_name     VARCHAR(64),
    tags           VARCHAR(255),
    screen_enabled TINYINT      DEFAULT 0,
    create_date    TIMESTAMP
);
```

> H2 种子数据 `h2-data.sql` 追加两条 `site_setting` 示例（`public` 为最小 patch `{}`、`runtime` 为 v2 默认态），保证 MockMvc 测试与本地联调开箱即用；无保留字冲突，沿用首轮引号转义惯例即可。

### 5.3 Domain / Mapper 新增

| 类 | 说明 |
| --- | --- |
| `domain/SiteSetting.java` | `@TableName("site_setting")`，主键 `settingKey`（`@TableId(type = INPUT)`） |
| `domain/Media.java` | `@TableName("media")`，`fileData` 标注 `@TableField(select = false)`（查询默认不捞 BLOB 列） |
| `mapper/SiteSettingMapper.java` / `mapper/MediaMapper.java` | `BaseMapper<>` 照现有惯例 |

### 5.4 既有表

**零结构变更**。唯一遗留：`activity_win.is_get` 列（首轮 §16 发现），生产库需手工 `ALTER TABLE` 补列，H2 脚本已含。

---

## 6. WebSocket 协议扩展

端点不变：`/ws/weddingShow`。`DefinedCode` 新增 4 个枚举项（只加 WS 指令码，HTTP 语义码不动）。

### 6.1 本轮完整语义表（code 1~6）

| code | 名称 | data 形状 | 发送方 | 大屏端行为 | 运行态 |
| --- | --- | --- | --- | --- | --- |
| 1 | 新弹幕 | JSON 字符串 `{text, nickName, url}` | 小程序经后端 | 追加弹幕 | — |
| 2 | 图片墙/配置有变 | — | 管理台 | 重拉 `/config/public` + 图片列表 | — |
| 3 | 清空弹幕 | — | 管理台 | 清空当前飘动弹幕 | — |
| 4 | 主持人公告 | 公告文本字符串；**空串=关闭** | 管理台 | 显示/关闭公告横幅 | Intent.announce |
| 5 | 展示中奖名单 | JSON 数组 `[{userName, prizeName}]`；**空数组=关闭** | 管理台 | 显示/关闭名单层 | Intent.winners + winnersShowing |
| 6 | 弹幕开关 | 字符串 `"true"` / `"false"` | 管理台 | 停止/恢复弹幕滚动 | Intent.bulletEnabled |

### 6.2 约定

1. **广播统一入口**：`ScreenControlService.broadcast(code, data)` → 先 `wake()`（未来兼容）再 `sendToAll`；code 2 承载「模板/动画/填充/音乐」变更后的重拉（复用 `setting/public` 保存副作用）。
2. **运行态同步写入**：code 4/5/6 触发时同步写 `SiteRuntimeState` Intent 并 `persist()` 到 `site_setting[key=runtime]`（v2 格式 `{"version":2,"intent":{...}}`），保证 `/config/screen-state` 可拉齐、重启可恢复。
3. **未知 code 容错**：大屏端分发器对未知 code 忽略不报错（向后兼容惯例，主仓库行为）；code 7~16 本轮不移植（N1~N4），大屏不会收到。

---

## 7. 配置三层落地

### 7.1 三层结构

| 层 | 载体 | 生效方式 |
| --- | --- | --- |
| 婚礼内容 | `site_setting[key=public]`（JSON patch，管理台写入） | 即时：深合并后随 `/config/public` 下发，**不重启不重构建** |
| 部署与环境 | JVM 环境变量（`application.yaml` 中 `${SITE_ADMIN_PASSWORD:}` 等占位） | 启动时注入；敏感项无默认值 |
| 结构与默认值 | `application.yaml` 新增 `site:` 段 | 编译期声明结构 |

### 7.2 `application.yaml` 新增 `site:` 段（照主仓库 `SiteConfigProp` 结构）

```yaml
site:
  activity-code: ${SITE_ACTIVITY_CODE:}
  brand:
    groom: ""          # 无默认值：未配置时邀请函显示占位文案
    bride: ""
    wedding-date: ""
    date-short: ""
    place: ""
    address: ""
    contact: ""
    title: ""
  map:
    ak: ${SITE_MAP_AK:}
    longitude: 0       # 0 表示未配置（主仓库 FALLBACK 同语义）
    latitude: 0
    zoom: 15
    place-name: ""
  share:
    title: ""
    desc: ""
    link: ""
    image-url: ""
  admin:
    password: ${SITE_ADMIN_PASSWORD:}   # 敏感项无默认值，未配置时登录明确拒绝
    token-ttl-seconds: 7200
  features:
    send-bullet: true
  screen:
    template: full
    effect: fade
    interval-seconds: 5
    fit: auto
    music-url: ""
    music-volume: 0.6
    password: ${SITE_SCREEN_PASSWORD:}  # 绝不进 PublicConfigDto
    announce-position: top
  media:
    storage-path: ${SITE_MEDIA_PATH:./data/media}   # 音频落盘目录
```

### 7.3 既有配置键处置（Q10 定案：并入 `site:` 段统一口径）

| 既有键 | 处置 |
| --- | --- |
| `admin-password`（顶层） | 移入 `site.admin.password`；旧键保留一个版本期兼容读取（启动时检测到旧键且新键为空则取旧键值并打 WARN 日志） |
| `share.*`（`ShareConfigProp`） | 移入 `site.share.*`；`ShareConfigProp.java` 改为读新路径（或改造为 `SiteConfigProp` 的内嵌类） |
| `token.wechat.*` | **不动**（微信凭据独立域，与 `site:` 内容域职责不同，避免单文件过大；主仓库 `.env` 口径同样是独立环境变量） |
| `jwt.*` | **不动**（安全域独立） |

### 7.4 配套约束（照主仓库语义）

1. 音乐不进配置——配置只存曲目地址（`/media/raw/{id}` 或外链），同一首歌可同时被大屏与邀请函引用；
2. 大屏密码绝不进公开配置——`PublicConfigDto` 无密码字段，仅派生布尔 `passwordRequired`；管理台回读覆盖值时 `maskSecrets` 抹明文；
3. 保存副作用——`setting/public` 保存含 screen 非静默展示字段时广播 code 2；静默字段（密码、视频循环/静音类）不广播；
4. 配置自检——启动时把未配置关键项（管理密码、AK、坐标、微信凭据）列 WARN 日志（主仓库等价行为）。

---

## 8. 邀请函方案（Q7 定案）

### 8.1 结论：路线 B（静态资产 + Next 分流），一句话——

> **`/invitation` 采用「Next 重定向 + `web/public/invite/**` 静态托管」：8 套模板（含 classic 的 Next 渲染分支）全部保留「解析期 `<script src>` 同步加载 `/config/public.js` → 同步 `document.write` 注入 BMap」的主仓库机制原样，静态模板零改动拷贝即可工作；Next classic 分支在 Server Component 中渲染原生 `<script>` 标签（React 不提升无 async 的 script，落点即解析期），以 `curl` 验证脚本标签存在于服务端渲染 HTML 中。**

### 8.2 为什么必须同步加载（主仓库已验证的硬约束）

1. `/config/public.js` 必须在**解析期**（parse-time）同步执行——它同步设置 `window.__SITE__`，后续模板脚本与 BMap 注入都依赖它已就绪；
2. BMap 主脚本（`api.map.baidu.com/api?v=2.0&ak=...`）**内部调用 `document.write`** 注入真实地图脚本——若主脚本异步加载（fetch 后插 script），`document.write` 在解析期外执行会 `document.open()` 清空页面 → **白屏**。故「异步 fetch 配置再插 script」的写法**禁止**（PRD Q7 锁定）。
   ★ 2026-11-08：`PublicConfigScripts` 的解析期注入**必须再判一次 `map.provider`**。此前不看服务商一律注入，选了高德的站也照样下载执行百度那套 JS —— 而它内部那次 `document.write` 一旦落在解析期之后，就会把整页清空（实测：管理台右列预览 iframe 白屏 + 控制台 `Cannot read properties of null (reading '_rd')`；直接打开 `/invitation` 时网络快慢不同、偶尔不复现，所以一直没被记账）。

### 8.3 路线 B 落地细节

**资产布局**（`web/public/invite/`，从主仓库 `frontend/invite/` 原样拷贝 + 少量改造）：

```
web/public/invite/
├── index.html                  # 入口壳：inject() → installRoute() 按 layout 跳转
├── map-picker.html             # 地图选点（iframe，AK 经 URL 参数）
├── assets/                     # 兜底照片 / 兜底 mp3
├── js/
│   ├── invite-common.js        # inject()/installRoute()/boot() —— 原样保留
│   ├── invite-tpl.js           # 5 套壳模板的数据驱动渲染 —— 原样保留
│   ├── lunar.js                # 农历换算 —— 原样保留
│   └── site-config.js          # FALLBACK + __SITE_API_BASE__ + showMapFailure
├── cream/  film/  forest/  garden/  night/   # 5 套 ~2.6KB 壳页（调 invite-tpl）
├── chinese/  modern/  ins/                   # 3 套完整滚动页（10~15KB）
└── (classic 无静态目录 → 由 Next 分支承接)
```

**路由分流**（避免循环重定向的关键规则）：

| 场景 | 行为 |
| --- | --- |
| 用户访问 `/invitation` | Next Server Component 判断（读 `/config/public` 同构服务端调用或渲染后客户端判断）：`invite.layout === 'classic'` → 渲染现有 Next classic 组件；否则客户端 `window.location.replace('/invite/' + layout + '/')` |
| 静态模板页 `installRoute()` 读到 `layout === 'classic'` | `window.location.replace('/invitation')`（回到 Next 分支） |
| 直链访问 `/invite/film/` 而 `layout === 'classic'` | installRoute 回跳 `/invitation`（正确纠偏，两侧互斥、无循环） |
| 直链访问 `/invite/map-picker.html` | 管理台 iframe 使用，不做 layout 判断 |

**Next classic 分支的同步加载**（`web/src/app/invitation/layout.tsx`，Server Component）：

```tsx
// 1. 同步加载配置（React 19 不提升「无 async 的 <script src>」，按 JSX 位置原样输出到 HTML）
<script src={`${process.env.NEXT_PUBLIC_API_BASE_URL}/config/public.js`} />
// 2. 解析期 document.write 注入 BMap（AK 未知，运行时从 window.__SITE__ 读）
<script dangerouslySetInnerHTML={{
  __html: `(function(){var s=window.__SITE__;var ak=s&&s.map&&s.map.ak;
    if(ak){document.write('<script src="https://api.map.baidu.com/api?v=2.0&ak='
    + ak + '&callback=__bmapReady"><\\/script>');}})();` }} />
```

- classic 页面的其他配置消费（文案/照片/音乐）**不受同步约束**，可在组件内 fetch `/config/public`（与现有实现一致），仅地图依赖上面两行；
- 农历：Next 分支引入 `lunar-typescript`（唯一候选新依赖，纯 JS 无原生编译，见 §15-5）或直接引用 `/invite/js/lunar.js`（`<script>` 同步加载，零依赖方案，**推荐**）。

### 8.4 curl 验证手段（P4-01 验收）

```bash
# 1) 静态模板页：确认 head 内同步 script 标签（按出现顺序）
curl -s http://localhost:3000/invite/film/ | grep -n 'config/public.js\|lunar.js\|api.map.baidu.com'
#    期望：三行均命中，且 public.js 在 lunar.js 之前、BMap 行为 document.write 形态

# 2) Next classic 分支：确认脚本标签出现在服务端渲染 HTML（而非仅 hydration 后注入）
curl -s http://localhost:3000/invitation | grep -c 'config/public.js'
#    期望：>=1；且 grep 确认标签在 <body> 引导脚本之前出现

# 3) 配置下发：确认 JS 形态合法（无未转义的 </script>）
curl -s http://localhost:8080/config/public.js | head -c 200
#    期望：window.__SITE__={...}；grep '</script' 应无命中（已转义 <\/script）

# 4) 端到端白屏验证：无外网环境（断网/hosts 屏蔽百度 CDN）打开邀请函
#    期望：除地图区显示说明文案外功能完整（showMapFailure 降级），非白屏
```

### 8.5 同域部署建议（推荐项）

推荐生产采用同域反代（Nginx：`/` → Next、`/api`|`/config`|`/media`|`/image`|`/ws` → Boot），则邀请函静态页与 API 同源，`site-config.js` 的 `__SITE_API_BASE__` 取空串即可，彻底规避 CORS 与 Cookie/Token 跨域问题。开发期沿用现有 next.config.ts rewrites。

---

## 9. /admin 扩容设计

### 9.1 Tab 结构（AdminShell 重排，P2-12）

| # | Tab | 组件文件 | 状态 | 主要接口 |
| --- | --- | --- | --- | --- |
| 1 | 概览 | `OverviewTab.tsx` | 新增 | overview |
| 2 | 活动与奖品 | `ActivityPrizeTab.tsx` | 新增 | activity/*, prize/* |
| 3 | 开奖 | `DrawTab.tsx` | 新增 | activity/draw, activity/reset |
| 4 | 中奖名单 | `WinnersTab.tsx` | 升级 | win/list, win/got, win/revoke, win/export |
| 5 | 弹幕管理 | `BulletsTab.tsx` | 升级 | bullet/list, delete, clear; user/ban |
| 6 | 图片墙 | `ImagesTab.tsx` | 升级 | image/list, upload, delete, display |
| 7 | 曲库 | `MediaTab.tsx` | 新增 | media/*; setting/public |
| 8 | 用户 | `UsersTab.tsx` | 新增 | user/list, user/ban |
| 9 | 邀请函 | `InviteTab.tsx`（+`InviteEditor`/`MapPicker`/`TemplatePicker`） | 新增 | setting/public(invite.*); media/list |
| 10 | 大屏控制 | `ScreenControlTab.tsx` | 新增 | screen/*; setting/public(screen.*); overview(在线台数) |
| — | ~~设置~~ | ~~`SettingsTab.tsx`~~ | **删除** | 弹幕开关并入大屏控制（P2-11） |

### 9.2 公共层

- `adminApi.ts` 扩容：新增约 30 个函数（照 §4 表逐条对应），删除死代码 `adminSendBullet` 的原则延续；上传类函数统一走 `request()` 的 `formData` 选项（docs/04 已交付）；`win/export` 用 `fetch + blob` 下载（需带 Authorization 头，不能用裸链接）。
- `types/models.ts` / `types/api.ts` 增补：`AdminOverviewDto`、`PageResultDto<T>`、`ActivityAdminDto`、`PrizeAdminDto`、`WinnerAdminDto`、`JoinAdminDto`、`UserAdminDto`、`MediaMetaDto`、`AdminSiteSettingDto`、`PublicConfigDto`、`ScreenStatusDto`、`ScreenStateDto`、`ImageMetaDto` 等类型定义。
- 复用既有 `ConfirmDialog`（高危二次确认）、`Toast`、`ListStates`（loading/empty/error）。

### 9.3 邀请函编辑器（P4-08/P4-09/P4-11）

- **一级页签「编辑与预览 / 出席回执」**（2026-11-08）：`data-invite-page="edit|rsvp"`。「回执」原来是左导航独立一项，现在并进邀请函 —— 回执就是请柬收上来的东西，改请柬和看谁来了本是同一件事的两面。左导航因此从 6 项收成 5 项（`AdminShell.TABS`），`verify-admin-sidebar` / `verify-mini-tab` / `verify-rsvp-panel` 同步改点法。
- **页头吸顶**：`sticky top-0` + 半透明背景，长表单里保存按钮不再随页面滚走；窄屏按钮压到 `text-xs`，「刷新预览」在 `sm` 以下隐藏（那时预览在表单下方看不见，留着只会把页头挤成三行）。
- **左列拆成三张白卡**（模板选择 / 编辑表单 / 宾客链接），编辑页签从左下划线改成药丸（与左导航、小程序子导航同一套视觉语言）；右列预览列顶部补「实时预览 · 390×844」标题行。
- 预览：`<iframe src="/invitation?__edit=1…" style="width:390px;height:844px">`；编辑态经 `postMessage` 通知预览刷新槽位（保存后 `iframe.contentWindow.location.reload()` 保底）；
- 槽位高亮双向呼应 + `elementsFromPoint` 反向选中为 P1 级增强：实现方式为编辑态 URL 参数 + 静态模板内预置的 `__edit` 钩子（invite-tpl.js 已具备数据驱动结构，勾子按主仓库语义移植）；
- 地图选点：`<iframe src="/invite/amap-picker.html?key=...">`（百度为 `map-picker.html?ak=...`），直接挂父页面 `window.__mapPickerBus` 回填 `{longitude, latitude, zoom, placeName}`（坐标系跟随 `map.provider`，无需换算）；
- **地点搜索 / 逆地理编码走服务端**（2026-11-08 修「搜不出地点」）：`GET /admin/api/map/search?keyword=&city=` 与 `GET /admin/api/map/regeo?lng=&lat=` → `MapPlaceService` 用**同一把 Key 调 REST**（高德 `v3/place/text`、`v3/geocode/regeo`；百度 `place/v2/search`、`reverse_geocoding/v3`）。
  - **为什么不能在地图页里用 JS 插件搜**：高德按**服务平台**分 Key 类型，`AMap.AutoComplete / PlaceSearch` 只认「Web端(JS API)」，而本项目配的那把是「Web 服务」类型 ⇒ 插件一搜就回 `USERKEY_PLAT_NOMATCH`；同一把 Key 走 REST 完全正常。地图本身照常渲染，所以现场表现是「地图好好的，就是搜不出来」。
  - **百度正好相反**：浏览器端 AK 调 REST 会回 `status=240 APP 服务被禁用`。所以前端保留两级：服务端先试（`code===200` 即用它），`code!==200` **或请求本身失败**时退回地图页内的 JS 搜索（`__pickerApi.search`）；逆地理同理。`code===200` + 空数组是「确实没搜到」，不退回。
  - 端点挂在 `/admin/api/map/**`，已被 `JwtAuthFilter` 的 ADMIN 规则与 `next.config.mjs` 的 `/admin/api/:path*` 覆盖 ⇒ **不需要**改白名单或 rewrites；地图 Key 只在服务端使用，不再多暴露一次。
  - 点搜索结果时**坐标与地点名一次回填**：`patchMap` 是 `{...draft.map, ...patch}`，同一事件里连调两次会被旧闭包覆盖（实测症状：地点名对、经纬度没动）。
- 模板选择器：8 个缩略图（静态截图存 `/invite/thumbs/`）+ 名称，选中写 `invite.layout`，保存后预览刷新。

---

## 10. /screen 增强设计

### 10.1 组件树（改动后）

```
screen/page.tsx（状态容器：ws 分发 + screen-state 拉齐 + 配置获取）
├── PasswordGate.tsx          [新增] passwordRequired 时拦截，sessionStorage 记忆
├── StarBackground.tsx        [不动]
├── ImagesCarousel.tsx        [升级] template(4) × effect(5+random) × fit(4) × raw 直链
├── BulletLayer.tsx           [升级] 支持 code 3 清空、code 6 冻结/恢复
├── AnnounceBanner.tsx        [新增] 公告横幅（z-index 最高，压过照片与弹幕）
├── WinnersOverlay.tsx        [新增] 中奖名单全屏层
├── MusicPlayer.tsx           [升级] 配置驱动：screen.musicUrl/音量/开关 + 首次交互提示 + M 键静音
└── ConnectionBadge.tsx       [升级] closed 超 5s 显示「与后台的连接已断开」
```

### 10.2 数据流

1. **配置**：进页 `GET /config/public` → `screen.{template,effect,intervalSeconds,fit,musicUrl,...}`；收到 code 2 重拉；
2. **运行态拉齐**：`ws.ts` `onStatusChange(open)` 回调中 `GET /config/screen-state` → 公告/名单/弹幕开关与后台对齐（首开/重连/刷新三场景，P3-04）；
3. **实时指令**：code 3/4/5/6 分发至对应组件（§6 语义表）；
4. **断线**：`closed` 态超 5s → 断线提示；重连 open → 自动重拉配置 + screen-state，提示消失（P3-10）。

### 10.3 展示细节要点（等价性关键）

- **random 动画**：以 fade 打底，入场动画类名**数据驱动绑定**到当前项（`:class` 计算），不用克隆节点换类（主仓库踩坑规避，PRD P3-07）；
- **fit=auto**：图片宽高比 > 0.8 → cover（横图铺满裁切）；≤ 0.8 → contain + blur 补底（竖图完整显示）；resize 重算（PRD P3-08）；
- **4 模板布局**：full 全屏 / frame 相框卡片 / polaroid 拍立得（白框 + 轻微旋转）/ kenburns 缓慢推近（CSS transform scale 动画），1080p 与 4K 各验一次（PRD P3-06）；
- **音乐首次交互**：浏览器自动播放策略——首访显示「点击屏幕任意位置开启背景音乐」，任意 click 后 `audio.play()`；音量/开关变更经 code 2 重拉配置即时生效（P3-05）；
- **密码门**：`screen-state.screenPasswordSet=true` 且 sessionStorage 无凭据时展示；`POST /config/screen-verify` 成功后写 sessionStorage；失败提示不区分「没配密码/密码错误」（主仓库语义）；密码明文永不下发（P3-11）。

---

## 11. 分阶段任务列表

> 阶段串行红线：**P1 全部完成并通过 QA 契约基线（对照 §4 逐条 curl/单测）后，方可进入 P2/P3/P4**（P2~P4 之间可并行，但 AD/SC/IN 均依赖 P1 的对应后端能力）。每阶段结束跑一次全量回归（既有 21 项 C 端契约 + /admin 5 Tab 已交付能力）。

### 阶段 P1：后端能力补齐

#### PORT-BE-1 数据库增量 + 配置三层基础设施

- **文件**：`wedding_show.sql`[M]（两表 DDL）、`db/h2-schema.sql`[M]、`db/h2-data.sql`[M]、`domain/SiteSetting.java`[N]、`domain/Media.java`[N]、`mapper/SiteSettingMapper.java`[N]、`mapper/MediaMapper.java`[N]、`meta/SiteConfigProp.java`[N]、`meta/SiteRuntimeState.java`[N]、`application.yaml`[M]（site: 段 + 白名单 + 收窄旧键）、`meta/AdminPasswordConfigProp.java`[M]（迁移至 site.admin.password 兼容读取）、`meta/ShareConfigProp.java`[M]（并入 site.share.*）
- **验收**：空库执行 SQL 两次无报错；`SiteRuntimeState` persist/loadFromDb v2 单测通过；启动日志含配置自检 WARN；未携带 Token 访问 `/config/public` 返回 200
- **依赖**：无 ｜ **优先级**：P0

#### PORT-BE-2 管理台 API 族（AdminController 23 端点）

- **文件**：`controller/AdminController.java`[N]、`service/AdminQueryService.java`[N]、`dto/AdminOverviewDto.java`[N]、`dto/ActivityAdminDto.java`[N]、`dto/PrizeAdminDto.java`[N]、`dto/WinnerAdminDto.java`[N]、`dto/JoinAdminDto.java`[N]、`dto/UserAdminDto.java`[N]、`dto/PageResultDto.java`[N]、`service/ActivityWinService.java`[M]（export CSV、revoke）、`service/UserService.java`[M]（ban by bulletId）
- **验收**：§4.1 全表逐条 MockMvc 断言（形状 + 401/403）；CSV 文件名中文、BOM、列序正确；开奖/撤销语义与主仓库一致
- **依赖**：PORT-BE-1 ｜ **优先级**：P0

#### PORT-BE-3 配置下发与运行时状态（AdminSettingController + ConfigController + 运行态）

- **文件**：`controller/AdminSettingController.java`[N]、`controller/ConfigController.java`[N]、`service/SiteSettingService.java`[N]、`service/SitePublicConfigService.java`[N]、`dto/AdminSiteSettingDto.java`[N]、`dto/PublicConfigDto.java`[N]、`dto/ScreenStateDto.java`[N]、`service/ManageService.java` 或 `ManageController.java`[M]（/manage/setting 读运行态）、`controller/BulletController.java`[M]（sendBullet 拒收）、`controller/wx/WXH5ConfigController.java`[M]（share 合并）
- **验收**：JSON patch 深合并/脱敏/reset；`public.js` 防截断 + no-cache；screen-state 与运行态一致；`/manage/setting` 响应形状不变；弹幕关闭时 sendBullet 返回「弹幕已关闭」
- **依赖**：PORT-BE-1 ｜ **优先级**：P0

#### PORT-BE-4 曲库与图片直链（MediaController + MediaService + image/raw）

- **文件**：`controller/MediaController.java`[N]、`service/MediaService.java`[N]、`dto/MediaMetaDto.java`[N]、`controller/ImageController.java`[M]（raw/{id}）、`service/ImageService.java`[M]（raw 读 + Cache-Control）
- **验收**：音频落盘（盘上文件存在、`file_data` 为空）；Range 请求 206 且 `ffprobe`/播放器可拖进度；删除同步删文件；`/image/raw/{id}` 直连 `<img>` 显示；目录穿越防护测试
- **依赖**：PORT-BE-1 ｜ **优先级**：P0

#### PORT-BE-5 大屏控制与 WS 扩展（ScreenController + DefinedCode 3~6）

- **文件**：`controller/ScreenController.java`[N]、`service/ScreenControlService.java`[N]、`response/DefinedCode.java`[M]、`handler/WeddingShowBulletHandler.java`[M]（广播入口统一）、`dto/ScreenStatusDto.java`[N]
- **验收**：§6 语义表逐条广播断言（data 形状）；bullet-switch 后 `/manage/setting` 与 screen-state 同步翻转；无大屏在线时 clear-bullet 如实提示；`image/display` 经统一入口广播 code 2
- **依赖**：PORT-BE-3（运行态）、PORT-BE-4（image 服务） ｜ **优先级**：P0

**✅ P1 出口条件：QA 契约基线通过（任务 #16 的 P1 部分）——44 端点 + WS 4 码 + 既有 21 项契约回归全绿。**

### 阶段 P2：管理台扩容

#### PORT-AD-1 管理台框架与公共层扩容

- **文件**：`web/src/types/models.ts`[M]、`web/src/types/api.ts`[M]、`web/src/lib/adminApi.ts`[M]（+~30 函数）、`web/src/components/admin/AdminShell.tsx`[M]（10 Tab）、`web/src/app/admin/page.tsx`[M]、`web/src/components/admin/SettingsTab.tsx`[D]（删除）
- **验收**：登录后 10 Tab 可切换无整页刷新；Token 过期任一请求 401 回登录页；TypeScript 编译零错误
- **依赖**：PORT-BE-2、PORT-BE-3 ｜ **优先级**：P0

#### PORT-AD-2 概览 / 活动与奖品 / 开奖 / 中奖名单四个 Tab

- **文件**：`components/admin/OverviewTab.tsx`[N]、`ActivityPrizeTab.tsx`[N]、`DrawTab.tsx`[N]、`WinnersTab.tsx`[M]（筛选/撤销/导出）、`components/admin/ListStates.tsx`[M]（如需分页态）
- **验收**：PRD P2-01~P2-04 的 GWT 逐条；CSV 导出经 blob 下载文件名中文；开奖/重置/撤销均二次确认
- **依赖**：PORT-AD-1 ｜ **优先级**：P0

#### PORT-AD-3 弹幕增强 / 图片墙增强 / 用户管理

- **文件**：`components/admin/BulletsTab.tsx`[M]（分页/搜索/清理/只看未封禁）、`ImagesTab.tsx`[M]（多选串行上传/raw 缩略图）、`UsersTab.tsx`[N]
- **验收**：PRD P2-05/P2-06/P2-08 的 GWT 逐条；批量清理 scope 三态数量反馈准确；从弹幕行可直达禁言
- **依赖**：PORT-AD-1 ｜ **优先级**：P0

#### PORT-AD-4 曲库 / 大屏控制 / 邀请函编辑器三个 Tab

- **文件**：`components/admin/MediaTab.tsx`[N]、`ScreenControlTab.tsx`[N]、`InviteTab.tsx`[N]、`InviteEditor.tsx`[N]、`MapPicker.tsx`[N]、`TemplatePicker.tsx`[N]
- **验收**：PRD P2-07/P2-09/P2-10/P4-08/P4-09/P4-11 的 GWT 逐条；切模板保存后 `/screen` 3s 内切换；地图选点回填后邀请函地图跟移；「正在被谁使用」标注准确
- **依赖**：PORT-AD-1、PORT-BE-4（曲库）、PORT-BE-5（大屏控制）、PORT-IN-1（预览就绪后联调编辑器；Tab 骨架可先行） ｜ **优先级**：P0

### 阶段 P3：大屏增强

#### PORT-SC-1 WS 新码分发 + 公告/名单/拉齐/断线/密码门

- **文件**：`web/src/app/screen/page.tsx`[M]、`web/src/lib/ws.ts`[M]（open 回调拉 screen-state）、`web/src/lib/screenApi.ts`[N]（screen-state/screen-verify 封装）、`components/screen/AnnounceBanner.tsx`[N]、`WinnersOverlay.tsx`[N]、`PasswordGate.tsx`[N]、`ConnectionBadge.tsx`[M]、`BulletLayer.tsx`[M]
- **验收**：PRD P3-01~P3-04、P3-10、P3-11 的 GWT 逐条；断线重连后状态自动拉齐；密码门 sessionStorage 记忆
- **依赖**：PORT-BE-5 ｜ **优先级**：P0

#### PORT-SC-2 模板/动画/填充/背景音乐/直链化

- **文件**：`components/screen/ImagesCarousel.tsx`[M]、`components/screen/MusicPlayer.tsx`[M]（背景音乐配置驱动 + 首次交互 + M 键）
- **验收**：PRD P3-05~P3-09 的 GWT 逐条；4 模板 × 6 动画组合无布局错乱（1080p/4K）；fit=auto 阈值行为正确；20 张高清图首屏时间优于 Base64 整包
- **依赖**：PORT-SC-1 ｜ **优先级**：P0（P3-09 直链化为 P1 优化项，随本任务一并交付）

### 阶段 P4：邀请函体系

#### PORT-IN-1 邀请函静态资产落位 + Next 分流骨架

- **文件**：`web/public/invite/**`[N]（从主仓库拷贝 8 模板 + js 四件套 + map-picker + assets；改 `__SITE_API_BASE__` 与代理路径指向）、`web/public/invite/map-picker.html`[M]（AK 经 URL 参数改造）、`next.config.ts`[M]（rewrites/headers 补 `/invite/**` 与 `/config/**` 等 5 类路径——**同步 4 处代理**，见 §13）、`web/src/app/invitation/layout.tsx`[N]（同步 script 标签）、`web/src/app/invitation/page.tsx`[M]（layout 分流逻辑）
- **验收**：§8.4 四条 curl 验证全过；8 个 layout 值逐一打开对应模板无白屏；无外网时地图区降级不白屏
- **依赖**：PORT-BE-3（配置下发） ｜ **优先级**：P0

#### PORT-IN-2 配置驱动消费 + classic 分支改造 + 分享配置合并

- **文件**：`web/src/app/invitation/page.tsx`[M]、`web/src/components/invitation/*`[M]（Section*/MusicPlayer/WxShare 读 `PublicConfigDto`）、`web/src/lib/wx.ts`[M]（分享卡片读配置）、`web/src/components/invitation/InviteMap.tsx`[N]（BMap 渲染 + AK 缺失降级）
- **验收**：PRD P4-03~P4-07 的 GWT 逐条；农历自动换算与主仓库一致；0 张照片显示兜底素材；改分享标题真机生效
- **依赖**：PORT-IN-1 ｜ **优先级**：P0（P4-10 视频邀约不移植）

### 任务依赖图

```mermaid
graph TD
    subgraph P1[阶段 P1 · 后端能力补齐]
        BE1[PORT-BE-1<br/>DB+配置三层]
        BE2[PORT-BE-2<br/>AdminController 23]
        BE3[PORT-BE-3<br/>配置下发+运行态]
        BE4[PORT-BE-4<br/>曲库+image/raw]
        BE5[PORT-BE-5<br/>ScreenCtrl+WS 3~6]
    end
    subgraph P2[阶段 P2 · 管理台扩容]
        AD1[PORT-AD-1<br/>框架+公共层]
        AD2[PORT-AD-2<br/>概览/活动/开奖/名单]
        AD3[PORT-AD-3<br/>弹幕/图片/用户]
        AD4[PORT-AD-4<br/>曲库/大屏控制/邀请函编辑器]
    end
    subgraph P3[阶段 P3 · 大屏增强]
        SC1[PORT-SC-1<br/>WS 分发+公告/名单/密码门]
        SC2[PORT-SC-2<br/>模板/动画/填充/音乐]
    end
    subgraph P4[阶段 P4 · 邀请函体系]
        IN1[PORT-IN-1<br/>静态资产+Next 分流]
        IN2[PORT-IN-2<br/>配置驱动+classic 改造]
    end

    QA1{{QA 契约基线<br/>P1 出口}}

    BE1 --> BE2
    BE1 --> BE3
    BE1 --> BE4
    BE3 --> BE5
    BE4 --> BE5

    BE2 --> QA1
    BE3 --> QA1
    BE4 --> QA1
    BE5 --> QA1

    QA1 --> AD1
    AD1 --> AD2
    AD1 --> AD3
    AD1 --> AD4
    BE4 --> AD4
    BE5 --> AD4

    BE5 --> SC1
    SC1 --> SC2

    BE3 --> IN1
    IN1 --> IN2
    IN1 --> AD4

    SC2 --> FULL[全量回归<br/>任务 #16]
    AD4 --> FULL
    IN2 --> FULL
```

---

## 12. 依赖与配置清单

### 12.1 后端（`server/weddingServer/pom.xml`）

**零新增依赖**。现有：Spring Boot 3.1.0、MyBatis-Plus 3.5.3.1、jjwt 0.12.6、H2（test/runtime）。CSV 导出用纯手写拼接（无需 opencsv）；Range 切片用 Spring 自带 `ResourceRegion`。

### 12.2 前端（`web/package.json`）

**零新增依赖**（推荐方案下）。候选一项：`lunar-typescript`（农历换算）——**默认不用**，直接以 `<script>` 同步加载 `/invite/js/lunar.js`（主仓库同款、零依赖、classic 与静态模板行为完全一致）。若工程师评估 lunar.js 全局脚本方式在 Next classic 分支有问题，再引入该包（届时在 PR 说明并同步 team-lead）。

### 12.3 环境变量（`.env` / 部署环境，敏感项无默认值）

| 变量 | 用途 | 未配置行为 |
| --- | --- | --- |
| `SITE_ADMIN_PASSWORD` | 管理台登录密码 | 登录明确拒绝（沿用主仓库语义） |
| `SITE_SCREEN_PASSWORD` | 大屏访问密码 | passwordRequired=false，免密进入 |
| `SITE_MAP_AK` | 百度地图 AK | 地图区显示说明文案 |
| `SITE_ACTIVITY_CODE` | 活动码 | 小程序活动码功能按现有逻辑处理 |
| `SITE_MEDIA_PATH` | 音频落盘目录 | 默认 `./data/media` |
| 微信凭据（既有） | 不变 | 不变 |

### 12.4 新增配置项汇总（`site:` 段 + 代理）

| 类别 | 项 |
| --- | --- |
| JWT 白名单追加 | `/config/**`、`/media/list`、`/media/raw/**`、`/image/raw/**`；ADMIN 前缀规则 `/admin/api/**` |
| Next rewrites 追加 | `/config/*`、`/media/*`、`/image/raw/*`、`/admin/api/*`（若现有 rewrites 已含 `/admin/api` 则只补前三类） |
| CORS | 若非同域部署，`site_setting` 相关新路径需纳入 `CorsConfig` 既有白名单逻辑（同域则免） |

---

## 13. 代理坑、回归红线与共享知识

### 13.1 ⚠️ 新增后端路径必须同步改 4 处代理（N8 显式提醒，最高频翻车点）

本轮新增 **5 类后端路径**：`/config/**`、`/media/**`、`/image/raw/**`、`/admin/api/**`、`/ws/**`（ws 已存在，路径未变）。**每新增一条后端路径，必须在以下 4 处同步登记，缺一处即生产白屏/404：**

| # | 位置 | 说明 |
| --- | --- | --- |
| 1 | `web/next.config.ts` 的 `rewrites`（开发期代理） | Next dev 下 `/config/*` 等请求转发到 Boot 端口 |
| 2 | 生产反向代理（Nginx / 部署脚本的路由配置） | 同域反代时 5 类路径全部转发 Boot |
| 3 | `web/src/lib/config.ts` 的 `API_BASE_URL` / `WS_URL` 环境变量（`NEXT_PUBLIC_*`） | 跨域直连部署模式下前端拼 URL 的来源 |
| 4 | 部署文档 / README 环境说明 | 交给下次部署的人 |

**PORT-IN-1 任务内建立「路径变更 checklist」写入 `docs/deploy-checklist.md`，此后任何新增后端路径的 PR 必须勾选 4 项。**

### 13.2 回归红线（QA 全量基线）

1. 既有 21 项 C 端契约**逐条不变**（小程序零改动是硬约束）——特别地 `/manage/setting` 响应形状 `data:boolean`、`/bullet/sendBullet` 成功路径行为不变（新增的仅是关闭时的拒收）；
2. 已交付 `/admin` 5 Tab 能力不回退（docs/04 全部验收项重跑）；
3. `/invitation` classic 视觉与动画时间轴不回退（P4 只改数据来源，不动时间轴）；
4. `/screen` 既有弹幕/轮播/星空行为不回退（P3 为增量）；
5. WS code 1/2 行为不变；未知 code 容错不报错；
6. H2 单测全绿 + `wedding_show.sql` 重复执行幂等。

### 13.3 共享知识（工程师速查）

- 统一响应体 `{code,msg,data}` 成功码 200；业务拒绝用负 code（如 -1）+ msg，**不用** HTTP 4xx 表达业务拒绝；
- 未授权 HTTP 401 / 角色不足 HTTP 403，由 `JwtAuthFilter` 统一抛出；
- JWT：HS256，USER 7d / ADMIN 2h，Token 放 `data:{token,openid?,role,expiresIn}`；
- WS：`/ws/weddingShow`，消息 `{code, msg, data}`；广播先 wake 再发；
- 分页：入参 `page/size`（1 起），出参 `PageResultDto{records,total,pageNum,pageSize,pages}`；
- 日期：`parseDate` 多格式兼容（主仓库 AdminController 惯例，照搬）；
- CSV：RFC 5987 文件名 + UTF-8 BOM；
- multipart：无上限（`max-file-size: -1`），音频落盘不进 DB；
- H2 脚本：幂等 IF NOT EXISTS；`"user"`/`"order"` 保留字引号；
- 大屏对未知 WS code 忽略；管理台对空 data 容错；
- 百度地图坐标一律 BD-09，地图选点回填无需换算。

---

## 14. 风险与验证手段

| # | 风险 | 等级 | 缓解 / 验证 |
| --- | --- | --- | --- |
| 1 | **React 19 对 `<script src>` 的提升行为**导致 classic 分支配置/BMap 时序破坏（async 提升会破坏 document.write） | 高 | 验证手段：§8.4 curl 第 2 条确认标签落点；若实测被提升为 async，**兜底方案**：将同步脚本改放 `dangerouslySetInnerHTML` 的整段内联（配置 JS 内容由服务端直出，内联脚本 React 保证原样输出），或 classic 分支改经静态壳加载（纯静态无此问题）。PORT-IN-1 验收必测 |
| 2 | `document.write` 白屏（异步插 BMap） | 高 | 机制原样保留（静态模板零改动）；无外网降级验证（§8.4 第 4 条） |
| 3 | 音频 Range 实现细节（`ResourceRegion` 边界、`Content-Range` 头） | 中 | MockMvc 断言 206 + 头；真机 Chrome Network 面板看分段加载可拖进度 |
| 4 | 深合并语义（JSON patch 数组整体替换 vs 逐项合并） | 中 | **定案：数组整体替换、对象递归合并**（主仓库 Jackson 深合并语义）；单测覆盖 photos 数组替换场景 |
| 5 | 运行态 v2 格式与未来主仓库版本兼容 | 低 | worktree 无存量数据（N9），v2 直落；persist 带版本号字段 |
| 6 | `/media/upload` 鉴权收紧对主仓库等价性的影响 | 低 | 主仓库该端点公开（无鉴权体系）；worktree 按 R1 统一收紧为 ADMIN，交互无差异（上传仅管理台使用），已列入待确认 §15-3 |
| 7 | 8 模板视觉等价性靠人工比对 | 中 | QA 按模板逐一截图与主仓库对照（任务 #16）；壳页模板共用 invite-tpl.js，视觉差异集中在 3 套完整页 |
| 8 | 代理 4 处漏改导致生产 404 | 高 | §13.1 checklist 制度化 + PORT-IN-1 交付 deploy-checklist.md |
| 9 | `activity_win.is_get` 生产库缺列 | 中 | 部署文档重申 ALTER 语句（§5.4） |
| 10 | 大屏 4 模板 × 6 动画组合回归面大 | 中 | QA 抽测 4×6 全组合的布局快照 + 1080p/4K 双分辨率关键路径 |

---

## 15. 待明确事项（8 项）

> 均已按「默认取值」写入上文设计，**不阻塞开工**；若主理人否决默认值，改动范围已标注。

| # | 事项 | 默认取值（已按此设计） | 若否决的影响面 |
| --- | --- | --- | --- |
| 1 | **Q9 改管理密码 → 旧 Token 失效**：JWT 下不成立（到期/重启前仍有效，窗口 ≤2h） | 接受差异（PRD Q9 建议口径）；如需严格失效，加「密码版本号进 Claims」，属后端小改 | 后端登录校验处 +2 文件 |
| 2 | **classic 与静态模板的分流重定向链**（§8.3 表） | 两侧互斥纠偏、无循环；接受「直链 /invite/<非classic> 且配置为 classic」时的一次跳转 | 若不接受跳转，需 classic 也静态化（重做 Next 页接入 invite-tpl 体系，工作量 +2d） |
| 3 | **`/media/upload` 鉴权**：主仓库公开，worktree 收紧为 ADMIN | 收紧（R1 安全口径，交互无差异） | 若要求照搬公开，改回白名单即可（1 行） |
| 4 | **durationMs 计算位置**：前端上传时计算传入，不移植 `/media/duration` 端点 | 前端计算（契约更小，行为等价） | 若需服务端提取，补端点（+1 文件，依赖音频解析库，成本较高） |
| 5 | **农历换算实现**：classic 分支同步加载 `/invite/js/lunar.js`（零新依赖） | 脚本加载方案 | 若 Next 分支有问题，引入 `lunar-typescript`（+1 依赖） |
| 6 | **编辑器槽位双向呼应（P4-08 反向选中）的实现深度** | P0 只保「保存→预览即时变化」；`elementsFromPoint` 反向选中按 P1 增强，工期紧可降级 | 无 |
| 7 | **「4 处代理」的具体清单**以最终部署拓扑为准（§13.1 表为当前认知） | 按表执行 + checklist 制度化 | 无 |
| 8 | **`activity_win.is_get` 生产库补列**的执行时机（部署窗口） | 随本轮部署一并执行 ALTER | 无 |

---

## 附录：交付物核对（对照任务 #14 十项要求）

| # | 要求 | 落点 |
| --- | --- | --- |
| 1 | 逐能力移植策略表 | §1.1（P1~P4 全 48 条映射） |
| 2 | 新增 API 契约 ~30 端点逐条 | §4（实际 **44** 端点 + §4.7 行为变化登记） |
| 3 | DB 变更 | §5（MySQL + H2 双版本 DDL、Domain/Mapper） |
| 4 | WS 扩展 | §6（code 1~6 语义表 + 约定） |
| 5 | 邀请函方案（Q7 同步加载 + curl 验证） | §8（路线 B 定案 + 8.4 验证手段） |
| 6 | /admin 扩容 | §9（10 Tab + 编辑器设计） |
| 7 | /screen 增强 | §10（组件树 + 数据流 + 等价性要点） |
| 8 | 分阶段任务列表 PORT-BE/AD/SC/IN | §11（13 任务 + 依赖图 + P1 出口 QA 门） |
| 9 | 依赖与配置 | §12（零新增依赖定案） |
| 10 | 风险与验证手段 + 4 处代理坑 | §13 + §14 |

*（本文档接口形状以主仓库代码为准、鉴权与 HTTP 语义以 worktree 口径为准；与 `docs/02`、`docs/04` 不冲突的约定继续有效。）*

---

## 2026-11-14 · 经典邀请函「一比复刻」参考 H5

**诉求**：「根据 MSamor/WeddingShow 项目 H5 前端一比实现经典邀请函，不管动画效果还是别的」。

做法：把上游 `H5/`（纯 HTML + jQuery + zepto.fullpage + animate.css，共 936 行 HTML）
抽到 `.workbuddy/upstream-h5/` 逐条对照，按**源码里的数字**改本站 classic。找到并修掉的差异：

| 差异 | 参考的写法 | 本站原来的样子 / 现在的改法 |
| --- | --- | --- |
| **手写体**（影响最大） | `html, body, h4 { font-family: wawa !important }` + `@font-face` 三极萌娃 | 早先因为「波及管理台/大屏」被整条移除，全站变系统无衬线 ⇒ 邀请函气质完全不同。现在 `@font-face` 另起族名 `inv-wawa`，**只挂 `.inv-wp`**，靠继承覆盖内部一切文字 |
| **标题字号/间距** | 依赖浏览器默认值：h2=1.5em、h3=1.17em、h4=1em，margin .83/1/1.33em | Tailwind preflight 把标题 reset 成 `font-size:inherit;margin:0` ⇒ 标题不再放大、绝对定位元素整体上移。现在 `.inv-wp h1~h4` 显式补回 UA 默认值 |
| **page1 背景入场** | 第一张背景只有 `data-sec="zoomCycle"`、**没有** `data-animate` ⇒ 进屏即可见，随后 8s 缓慢推近 | 原来把 `zoomCycle` 当入场动画（它前 5% 是 `opacity:0`）⇒ 进屏三秒内整块空白。`Anim` 新增 `noEnter` 表达「无入场」，退场用 `sec="zoomCycle"` |
| **zoomCycle 时长** | `.zoomCycle{animation:zoomCycle 10s …}` 被后加载的 `.animation-8000` 覆盖 ⇒ 实际 **8s、infinite、alternate** | 原来按「元素时长、播一次」⇒ 慢推一下就停。`resolveSec` 按层叠后的结果给 8s/无限/往复 |
| **文字框** | page1/3/4/5 各有**两个** `.text-frame`：rotateIn / bounceInUp+Down / lightSpeedIn / zoomInLeft+Right，且 page5 那层 `background:inherit` | 原来是一个静止的白色空框。现在逐屏补齐动画与数量；page5 用 `.inv-section--stack .text-frame{background:inherit;z-index:20}` 去掉「白纱」 |
| **page6 版式** | `#map{height:calc(100% - 188px)}` + `#map-msg{height:188px;padding-left:3%;font-size:14px}`，四句 bounceIn* 错峰 0/1/2/3s | 原先把四句话 + 一张 150px 小地图塞进居中 flex 列。现在整块地图铺满上半屏、文案板固定 188px，导航改成浮在地图右下角的小胶囊 |
| **上滑提示** | `.start` 是 `.wp` 里的常驻元素，每一屏都有 | 原来只在首屏显示 |
| **h2 字号被二次放大** | page1 日期那块 `<h2 style="font-size:32px;font-weight:500">`（写死在 h2 上） | 本站把 32px 写在外层 `<Anim>` 上，而 h2 有 `1.5em` ⇒ 实际渲染 48px。已把内联样式移回 h2 |

**验收** `web/scripts/verify-invite-classic-fidelity.mjs`（25 项）：字体族与字体文件加载、h3/h4 字号
（26.91 / 23px）、h4 仍有 30.59px 上间距、page1 背景挂 zoomCycle(8s/infinite) 且 3 秒内由 0.03 → 0.86、
四屏各有两个文字框且关键帧正确、page6 地图 656 = 844−188 且四行文案齐、入场**间隔**（各位→姨娘 500ms /
姨娘→好友 2800ms）、上滑提示在第 2/4/7 屏都在、全程无 4xx。

★ 时间线只比「相邻间隔」，不比「距进屏多少毫秒」：采样要等 `is-active` 才开始，起点相对进屏
总有几百毫秒偏差（实测 950ms），会让所有绝对时间同向平移，但间隔不受影响。

回归：`verify-invite-classic-sequence` 8/0（含反证）、`verify-invite-classic-fixes` 14/0、
`verify-invite-guest-link` 22/0。
