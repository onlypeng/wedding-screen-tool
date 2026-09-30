# 大屏控制台架构设计 · 对齐《大屏控制操作逻辑》

> 文档类型：增量架构设计与任务分解（任务 #18 交付物）
> 版本：v1.0
> 作者：高见远（架构师）
> 功能口径唯一依据：`D:/MyDatas/Projects/WeddingShow/docs/大屏控制操作逻辑.md`（11 节）
> 输入：`docs/07-prd-screen-console.md`（397 行，50 条缺口 / 17 端点 / 11 WS / 三期）、`docs/06-architecture-port.md`（既有基线）
> 参考实现（只读）：主仓库 `frontend/admin/*`、后端 `ScreenController/CueController/MediaController`、`PublicConfigDto`、`DefinedCode`、`大屏控制器服务架构梳理.md`
> 口径：架构以本工程为准（JWT Bearer / HTTP 401·403 / `{code,msg,data}` 成功码 200 / WS `/ws/weddingShow`），交互以《大屏控制操作逻辑》为准；大屏端按**行为等价**用 React 移植
> 下游：工程师（SC1/SC2/SC3）、QA（回归）

---

## 目录

1. [总体方案](#1-总体方案)
2. [17+1 个端点契约](#2-端点契约)
3. [WS 协议扩展（code 7~17 + 20）](#3-ws-协议扩展)
4. [配置与存储变更](#4-配置与存储变更)
5. [DB 变更](#5-db-变更)
6. [大屏侧（/screen）设计](#6-大屏侧-design)
7. [管理台侧（/admin）设计](#7-管理台侧-design)
8. [任务列表（一期 P0 / 二期 P1 / 三期 P2）](#8-任务列表)
9. [依赖与配置变更](#9-依赖与配置变更)
10. [风险与验证手段](#10-风险与验证手段)
11. [待明确事项](#11-待明确事项)

---

## 1. 总体方案

### 1.1 控制台信息架构（3 列方块网格）

参照实现「所有卡片同排一个网格、靠 CSS `order` 决定视觉顺序」。本工程用 **React + Tailwind 直接按视觉顺序渲染 DOM**（无需 `order` hack，无障碍阅读顺序也更合理——这是允许的行为等价实现差异）：

```
┌ 页头 head-actions：⟳刷新状态 · 📋复制大屏地址 · 📦缓存大屏资源(三期) · 🧹清理缓存(三期) · 🔒大屏密码 ┐
├──────────────────────────┬────────────────────────────┬──────────────────────────┤
│ ① 预览卡 previewCard      │ ② 现场快捷 quickDeckCard    │ ③ 环节编排 cueDeckCard(二期)│
│  iframe /screen + 声音     │  弹幕 开关/清空/恢复默认      │  说明行(定高)             │
│  浮动 + 尺寸 小/中/大       │  公告 推送/关闭/位置         │  环节按钮组               │
│  音乐总开关 masterMute     │  中奖 展示/关闭(换字)        │  仪式模式(三态)           │
│  状态带 2×2                │  背景 6 种 + 取色 + 应用     │  仪式设置(弹窗,二期)      │
│                           │                            │  编辑环节(弹窗,二期)      │
├──────────────────────────┼────────────────────────────┼──────────────────────────┤
│ ④ 图片控制台              │ ⑤ 音乐控制台                │ ⑥ 视频控制台(二期)        │
│  导入照片 + 样式弹窗        │  走带 + 循环四态 + 歌单      │  走带 + 选片 + 播放选项   │
└──────────────────────────┴────────────────────────────┴──────────────────────────┘
  响应式：grid-cols-3 → ≤1024px 2 列 → ≤760px 1 列
```

文件落点：容器 `web/src/components/admin/ScreenControlTab.tsx`（现 631 行，**重写为网格容器**），卡片拆到 `web/src/components/admin/screen/` 子目录（详见 §7.2）。

### 1.2 两类操控语义（关键分层）

| 语义 | 覆盖操作 | 通道 | 是否持久化 |
| --- | --- | --- | --- |
| **直控大屏**（即时下发） | 音乐/视频/图片走带、进度跳转、音量、静音、总开关、背景、公告位置、视频联动开关 | 走带类 → 专用端点（`media-seek`/`music-ctrl`/`photo-jump`…）广播瞬时指令；样式类 → `POST /admin/api/setting/public` 保存覆盖值（触发广播 code 2） | 走带类**不落库**；样式类**落库**（换场/重启不丢） |
| **环节推送** | 环节切换、仪式模式 | `POST /admin/api/cue/start|stop` → 写运行态 + 广播 code 8 | **落运行态**（重启不丢，见 §4.4） |

**即时下发实现（Q4 定案）**：统一走 `POST /admin/api/setting/public` 的 `screen` 补丁；前端 `patchScreenCfg(patch, immediate)` 做 **300ms 防抖**（音量拖动）；后端沿用既有深合并 + 广播判定。走带类（seek/ctrl/jump）**不走** setting，直接打瞬时指令端点。

### 1.3 状态来源（Q2 定案：WS 推送为主 + 5s 轮询降级）

```
               ┌──────────────── /ws/weddingShow（单端点）────────────────┐
大屏(/screen) ─┤ role=screen → 会话键 WEDDING_SHOW（计入在线台数）          │
管理台(/admin)─┤ role=admin  → 会话键 ADMIN_WATCH（不计入在线台数）         │
               └────────────────────────────────────────────────────────┘
管理台状态刷新：
  主通道  ← WS code 20（后端 → 管理台，data=ScreenStatusDto，事件驱动）
  降级    ← WS closed / code 20 超时 8s → 每 5s 轮询 GET /admin/api/screen/status
  进度条  ← WS code 17（大屏上报音乐/视频状态，后端转发给 ADMIN_WATCH）；6s 无更新隐藏
```
> **期归属**：上行通道（§3 的 code 9/17 + ADMIN_WATCH）**一期建**（音乐走带进度 P0 依赖）；状态推送 code 20 + 5s 轮询降级按 PRD §6 置**二期**（见 §11 待明确 #1）。

### 1.4 与大屏（/screen）的协议边界：Vue3 → React 行为等价映射表

| 参考实现（Vue3 组件/行为） | 本工程（React） | 行为等价要求 |
| --- | --- | --- |
| `VideoOverlay.vue`（code 7/13 视频层，整屏 z30 / 窗口 z20） | `components/screen/VideoOverlay.tsx`（新增） | 整屏铺满/居中窗口两种方式；自动播被拦 → 转静音 + 「点击开启声音」；受视频走带/循环/静音控制 |
| `Background.vue`（6 种动态 + 纯色） | `components/screen/BackgroundFx.tsx`（新增，扩展既有 `StarBackground`） | none/stars/hearts/petals/bokeh/snow + 纯色底；全屏视频时「静效」暂停粒子 |
| `Music.vue`（歌单 + `musicMode` 四态 + 走带） | `components/screen/MusicPlayer.tsx`（升级） | single/sequence/random/once 四态；收到 code 10/11/12 即时响应；首交互开启；M 键静音 |
| `Images.vue`（走带 + 模板/动画/填充/过渡） | `components/screen/ImagesCarousel.tsx`（升级） | 响应 code 14（pause/resume/jump）；应用 `transitionMs`/`background`；进度经 code 17/9 上报 |
| 预览窗跟翻（收到 code 9 照抄入场动画 fx） | 管理台预览 iframe 直接指向 `/screen`，天然同步 | 预览即真身，不需要单独跟翻实现——**这是本工程更简单的一处等价** |
| 大屏每 2s 上报音乐态、3s 心跳 | 大屏经 WS 上行 code 17（音乐/视频态） | 6s 无更新 → 管理台进度条隐藏 |
| AdminWatchHandler（独立端点推送状态） | **不新增端点**：同一 `/ws/weddingShow` + `role=admin` 会话键推送 code 20 | 管理台在线不计入大屏台数 |

### 1.5 组件树与数据流总览（管理台侧）

```mermaid
graph TD
    TAB[ScreenControlTab<br/>容器：状态 + WS/轮询 + patchScreenCfg] --> HOOK[useScreenConsole<br/>hook：status/live/patch/poll]
    TAB --> GRID[ScreenConsoleGrid<br/>3 列网格 + 响应式]
    GRID --> P[PreviewCard]
    GRID --> Q[QuickDeckCard]
    GRID --> C[CueDeckCard 二期]
    GRID --> I[ImageConsoleCard]
    GRID --> M[MusicConsoleCard]
    GRID --> V[VideoConsoleCard 二期]
    P --> MODAL1[ScreenPasswordModal]
    I --> MODAL2[ImageCfgModal]
    Q --> MODAL3[MediaPickerModal 照片]
    M --> MODAL4[MediaPickerModal 音乐]
    C --> MODAL5[CueCeremonyModal 二期]
    C --> MODAL6[CueEditorModal 二期]
    V --> MODAL7[VideoCfgModal 二期]
    HOOK -.WS code20/17.-> API[lib/screenConsole.ts]
    HOOK -.HTTP 5s.-> API
```

---

## 2. 端点契约

> 约定：除标注「公开/白名单」外均需 `Authorization: Bearer <adminToken>`（ADMIN，`JwtAuthFilter` 现有 `/admin/api/**` 规则）；响应体 `{code,msg,data}`，成功码 200；无大屏在线时统一「如实提示」而非笼统成功（沿用既有 `offlineHint` 文案）。
> **端点数：17（PRD §3.1 清单）+ 1（`image/screen-batch`，G7-1 必需，PRD 未计入）= 18。**

### 2.1 大屏控制（ScreenController，11 端点）

| # | 方法/路径 | 鉴权 | 参数/请求体 | 响应 data | 错误码 | WS | 期 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `GET /admin/api/screen/status` | ADMIN | — | `ScreenStatusDto`（**扩展**：`photoIndex`、`cacheState`；已有 `online/previews/bulletEnabled/bulletEnabledDefault/activityCode/announce/winnersShowing/screenPasswordSet/wsPath/lifecycle`） | — | — | 一 |
| 2 | `POST /admin/api/screen/media-seek` | ADMIN | `type=music\|video`、`current`（Double 秒） | `String` 提示 | `-1` 位置不合法（`current<0` 或 `>86400`） | **10** | 一 |
| 3 | `POST /admin/api/screen/music-ctrl` | ADMIN | `action=prev\|next\|pause\|resume\|stop` | `String` 提示 | `-1` 动作不支持 | **12** | 一 |
| 4 | `POST /admin/api/screen/music` | ADMIN | `url`（空=停止推送）、`name` | `String` 提示 | — | **11** | 一 |
| 5 | `POST /admin/api/screen/photo-ctrl` | ADMIN | `action=pause\|resume` | `String` 提示 | `-1` 动作不支持 | **14** | 一 |
| 6 | `POST /admin/api/screen/photo-jump` | ADMIN | `index`（int，0 起） | `String` 提示 | `-1` `index<0` | **14**（`{action:"jump",index}`） | 一 |
| 7 | `POST /admin/api/screen/bullet-reset` | ADMIN | — | `Boolean` 恢复后的开关值 | — | **6** | 一 |
| 8 | `POST /admin/api/screen/video` | ADMIN | `url`（空=停止）、`mode=full\|window`、`name`、`loop`、`muted`、`pauseMusic` | `String` 提示 | — | **7** | 二 |
| 9 | `POST /admin/api/screen/video-ctrl` | ADMIN | `action=prev\|next\|pause\|resume\|stop` | `String` 提示 | `-1` 动作不支持 | **13** | 二 |
| 10 | `POST /admin/api/screen/cache-sync` | ADMIN | — | `String` 提示 | — | **15** | 三 |
| 11 | `POST /admin/api/screen/cache-clear` | ADMIN | — | `String` 提示 | — | **16** | 三 |

**请求/响应示例**

```http
POST /admin/api/screen/media-seek?type=music&current=62.5
Authorization: Bearer <adminToken>
→ {"code":200,"msg":"已跳转到 62 秒","data":"已跳转到 62 秒"}

POST /admin/api/screen/music  (params: url=/media/raw/7&name=婚礼进行曲)
→ {"code":200,"msg":"已推送「婚礼进行曲」（1 台大屏）","data":"已推送「婚礼进行曲」（1 台大屏）"}
   WS 广播 → {"code":11,"msg":"推送音乐","data":"{\"url\":\"/media/raw/7\",\"name\":\"婚礼进行曲\"}"}

GET /admin/api/screen/status
→ {"code":200,"msg":"成功","data":{"online":1,"previews":0,"bulletEnabled":true,
   "bulletEnabledDefault":true,"activityCode":"timePrize","announce":"","winnersShowing":false,
   "screenPasswordSet":false,"wsPath":"/ws/weddingShow","lifecycle":"ACTIVE",
   "photoIndex":2,"cacheState":""}}
```

### 2.2 环节台（CueController，4 端点，二期）

| # | 方法/路径 | 鉴权 | 参数/请求体 | 响应 data | WS | 备注 |
| --- | --- | --- | --- | --- | --- | --- |
| 12 | `GET /admin/api/cue/list` | ADMIN | — | `{cue:{list:[Item],ceremony:Ceremony}, active:String}` | — | `Item.musicUrl/musicName` 由服务端按 `musicId` 现解析（派生、不入库） |
| 13 | `POST /admin/api/cue/save` | ADMIN | `{cue:{list:[Item]}}` | 同 `cue/list` 的 data | **2** | 保存即广播（大屏重拉 cue 段）；`musicUrl/musicName` 剔除后入库 |
| 14 | `POST /admin/api/cue/start` | ADMIN | `id`（含 `ceremony`） | `String` 提示 | **8**（`{cueId,action:"start"}`） | 先记空闲快照 → 改公告/弹幕 → 广播 |
| 15 | `POST /admin/api/cue/stop` | ADMIN | — | `String` 提示 | **8**（`{cueId,action:"stop",restore:{...}}`） | 按切入前快照回落（公告/弹幕/背景/音乐意图） |

### 2.3 曲库时长回填（MediaController 扩展，2 端点，二期）

| # | 方法/路径 | 鉴权 | 参数 | 响应 data | 备注 |
| --- | --- | --- | --- | --- | --- |
| 16 | `GET /media/duration/pending` | ADMIN | `kind?` | `List<MediaMetaDto>`（`durationMs` 为空的资源） | 供前端批量探测 |
| 17 | `POST /media/duration` | ADMIN | `id`、`durationMs` | `MediaMetaDto` | 前端用 `<audio>/<video>` 元数据探测后回填（不引入服务端媒体解析库） |

### 2.4 图片墙集合（ImageController 扩展，1 端点 = PRD 未列的必需项）

| # | 方法/路径 | 鉴权 | 参数 | 响应 data | 备注 |
| --- | --- | --- | --- | --- | --- |
| 18 | `POST /admin/api/image/screen-batch` | ADMIN | `ids`（逗号分隔）、`enabled=true\|false` | `int`（受影响条数） | **G7-1 必需**：勾选=进大屏照片墙轮播；与 `POST /media/screen-batch` 对称（Q3） |

### 2.5 既有端点扩展（非新增，登记）

| 端点 | 变更 |
| --- | --- |
| `GET/POST /admin/api/setting/public` | `screen` 段新增 7 组字段（§4.1）；`config` 新增 `cue` 段（二期）。POST 语义不变（深合并 + 广播判定） |
| `GET /admin/api/image/list` | 返回项新增 `screenEnabled`（照片是否进大屏照片墙） |
| `GET /media/list` | 已支持 `kind=video`（Q7），无需改 |
| `GET /config/screen-state` | 新增 `background/backgroundColor/musicMode/masterMute/musicPlaylist/transitionMs` 等（大屏重连拉齐用） |
| `GET /admin/api/cue/list` | 见 §2.2 |

---

## 3. WS 协议扩展

### 3.1 单端点 vs 新增端点（取舍）

| 方案 | 取舍 |
| --- | --- |
| **A. 单端点 `/ws/weddingShow` + 查询参数 `?role=admin`（采纳）** | 复用现有端点与 `/ws/**` 代理清单，零后端 WS 配置改动；`onlineCount(WEDDING_SHOW)` 语义不变（管理台挂独立会话键 `ADMIN_WATCH`，不计入在线台数） |
| B. 新增 `/ws/adminWatch` 端点 | 需改 `WebSocketConfig` / 代理清单 / 白名单，且两处维护 handler——收益仅「物理隔离」，不值得 |

**会话键**：`SessionKeys` 新增 `ADMIN_WATCH`；`WeddingShowBulletHandler` 在 `afterConnectionEstablished` 读 `session.getUri().getQuery()` 的 `role` 决定挂 `WEDDING_SHOW`（默认）或 `ADMIN_WATCH`。前端 `WS_URL` 追加 `?role=admin`（管理台专用拼接）。

### 3.2 完整语义表（code 1~17 + 20）

| code | 名称 | 方向 | data 形状 | 消费方行为 | 期 |
| --- | --- | --- | --- | --- | --- |
| 1 | 新弹幕 | 后端→大屏 | `{text,nickName,url}` JSON 串 | 追加弹幕 | 已交付 |
| 2 | 图片墙/配置有变 | 后端→大屏 | — | 重拉 `/config/public` + 图片列表 | 已交付 |
| 3 | 清空弹幕 | 后端→大屏 | — | 清空飘动弹幕 | 已交付 |
| 4 | 主持人公告 | 后端→大屏 | 文本；空串=关闭 | 显示/关闭横幅 | 已交付 |
| 5 | 中奖名单 | 后端→大屏 | `[{userName,prizeName}]` JSON；空数组=关闭 | 显示/关闭名单层 | 已交付 |
| 6 | 弹幕开关 | 后端→大屏 | `"true"/"false"` | 冻结/恢复弹幕滚动 | 已交付 |
| 7 | 播放/停止视频 | 管理台→大屏 | `{url,mode,name,loop,muted,pauseMusic}` JSON | 起播（full 整屏 z30 / window 窗口 z20）或收起 | 二 |
| 8 | 环节切换 | 管理台→大屏 | `{cueId,action,restore?}` JSON | 按 `cue` 段展开绑定；支持 `restore` 幂等回落 | 二 |
| 9 | 照片墙进度上报 | 大屏→(转发)→管理台 | `{hash,index,fx,ts}` JSON | 管理台高亮当前张/预览跟翻 | 三 |
| 10 | 媒体跳转 | 管理台→大屏 | `{type,current}` JSON | 音乐/视频播放头拨到 `current` 秒 | 一 |
| 11 | 推送指定音乐 | 管理台→大屏 | `{url,name}` JSON；url 空=停止 | 立刻切歌（歌单让位）；空=歌单接回 | 一 |
| 12 | 音乐控制 | 管理台→大屏 | `{action}` JSON | prev/next/pause/resume/stop | 一 |
| 13 | 视频控制 | 管理台→大屏 | `{action}` JSON | prev/next/pause/resume/stop | 二 |
| 14 | 照片墙控制/跳转 | 管理台→大屏 | `{action,index?}` JSON；action=pause\|resume\|jump | 暂停/恢复自动轮播；jump 立即跳第 index 张 | 一 |
| 15 | 缓存同步 | 管理台→大屏 | — | 预取资源（幂等） | 三 |
| 16 | 清理缓存 | 管理台→大屏 | — | 清空大屏缓存 | 三 |
| **17** | **媒体状态上报** | 大屏→(转发)→管理台 | `{music:{name,current,duration,playing,stopped,ts},video:{...}}` JSON | 管理台渲染进度条；6s 无更新隐藏 | 一 |
| **20** | **管理台状态推送** | 后端→管理台 | `ScreenStatusDto` JSON | `renderScreenStatus()` 刷新状态带 / 按钮文案 / 开关态 / 公告回填 | 二 |

> **兼容红线**：大屏端对**未知 code 静默忽略**（向后兼容惯例）——一期大屏收到二/三期的 7/8/13 时忽略，不报错；避免分期上线时旧大屏被打挂。

### 3.3 上行承载与转发

`WeddingShowBulletHandler.handleMessage`（现为空实现）在一期落地：

```
大屏 → {code:17, data:{music:{...},video:{...}}}
  ① 解析 → 存 SiteRuntimeState.Live.screenMusicState / screenVideoState（现有字段，恰好对上）
  ② 转发给 ADMIN_WATCH 会话（原样 code 17）
大屏 → {code:9, data:{hash,index,fx,ts}}      （三期）
  ① 存 SiteRuntimeState.Live.screenProgress
  ② 转发 ADMIN_WATCH
```
> 复用既有 `SiteRuntimeState.Live` 的 4 个字段（`screenProgress/screenMusicState/screenVideoState/cacheState`）——一期只需接上 17，无需改运行态结构（仅补充 `Intent.cueActive/cueRestore`，见 §4.4）。

---

## 4. 配置与存储变更

### 4.1 `PublicScreen` 新增 7 组字段（含默认值）

| 字段 | 类型 | 默认值 | 说明 | 大屏端约束 |
| --- | --- | --- | --- | --- |
| `transitionMs` | int | `1000` | 切换动画时长（毫秒） | 大屏**夹取 200–5000** |
| `background` | String | `"stars"` | 背景样式：`none/stars/hearts/petals/bokeh/snow` | 未知值回落 `stars` |
| `backgroundColor` | String | `"#000000"` | 纯色底 / `background=none` 时的底色 | — |
| `musicMode` | String | `"sequence"` | 播放模式：`single/sequence/random/once` | **旧值兼容**：`loop`→`sequence`、`order`→`sequence` |
| `masterMute` | boolean | `false` | 大屏音乐/视频总开关（关=全场静默，不打断播放） | 只改 `muted/volume`，不重载媒体 |
| `musicPlaylist` | `List<Track>` | `[]` | 歌单；`Track{id,url,name}` | 空歌单按单曲 `musicUrl` 兜底 |
| `video*`（7 个） | 混合 | 见下 | 视频联动开关与默认方式 | 见 §4.2 |

**video 字段组（照参考实现命名，行为等价）**

| 字段 | 类型 | 默认 | 对应 PRD §5 五个联动开关 |
| --- | --- | --- | --- |
| `videoVolume` | int | `80` | 视频音量 |
| `videoLoopMode` | String | `"one"` | 视频循环档（`one/loop/order/random/once`；窗口模式默认 `loop`） |
| `videoMode` | String | `"full"` | 默认播放方式（整屏/窗口），双击选片用它 |
| `videoAutoPause` | boolean | `true` | ① 音乐让位（推视频自动暂停背景音乐，结束恢复） |
| `videoPhotoYield` | boolean | `true` | ② 图片让位（视频占屏期间照片轮播暂停） |
| `videoPauseRestore` | boolean | `true` | ③ 暂停恢复（视频⏸定格时背景音乐填回） |
| `videoPhotoPauseRestore` | boolean | `true` | ④ 图片暂停恢复（视频⏸定格时照片轮播填回） |
| `videoPauseEffect` | boolean | `true` | ⑤ 全屏静效（整屏视频时暂停背景粒子省 GPU） |

> **命名口径**：PRD §3.3 用 `videoLoop/videoMuted/videoPauseMusic/videoPhotoYield/videoPhotoPauseRestore/videoFullFxPause`；本设计**统一采用参考实现字段名**（`videoLoopMode/videoVolume/videoAutoPause/videoPauseRestore/videoPauseEffect/videoPhotoYield/videoPhotoPauseRestore`），以保证「大屏端行为等价」与主仓库既定口径不漂移（对应关系见上表右列）。此差异已登记 §11-#4。

### 4.2 `PublicConfig.Cue` 完整定义（照参考实现形状，Q8）

```java
public static class Cue {
    private List<Item> list = new ArrayList<>();
    private Ceremony ceremony = new Ceremony();

    /** 仪式模式设置（四字段） */
    public static class Ceremony {
        private String announce = "";            // 切入时推送的公告（留空=不动当前公告）
        private boolean silenceBullet = true;    // true=切入时静默弹幕（服务端强制拒收）
        private String musicAction = "";         // "pause"=切入暂停·结束恢复；空=不干预
        private String background = "";          // none/stars/hearts/petals/bokeh/snow；空=不干预
    }

    /** 单个环节（四通道绑定） */
    public static class Item {
        private String id;
        private String name;
        private String musicAction = "";         // 环节音乐动作
        private String musicUrl;                 // 派生：服务端按 musicId 现解析，**不入库**
        private String musicName;                // 派生，**不入库**
        private String announce;                 // 环节公告（空=不动）
        private boolean keepBullet = true;       // 弹幕：true 不干预 / false 静默
        private String mediaType = "none";       // 展示媒体：none/image/video
        private List<String> imageUrls = new ArrayList<>();
        private String videoUrl;
        private String videoName;
        private String display = "loop";         // 展示方式
        private int loopSeconds = 6;
        private String imageAction = "";
        private String imageDisplay = "";
        private int imageLoopSeconds = 0;
        private String videoAction = "";
        private String videoDisplay = "";
        private String background = "";          // 环节背景样式（空=不动）
    }
}
```

### 4.3 `application.yaml` 的 `site:` 段增量草案

```yaml
site:
  screen:
    template: full
    effect: fade
    interval-seconds: 5
    transition-ms: 1000            # 新增：切换动画时长（大屏夹 200–5000）
    fit: auto
    background: stars             # 新增：none/stars/hearts/petals/bokeh/snow
    background-color: "#000000"   # 新增：纯色底
    music-url: ""
    music-name: ""
    music-enabled: false
    music-volume: 60
    music-mode: sequence          # 新增：single/sequence/random/once（旧 loop→sequence）
    master-mute: false            # 新增：音乐/视频总开关
    music-playlist: []            # 新增：Track 列表（yaml 默认空，管理台覆盖值填充）
    video-volume: 80              # 新增
    video-mode: full              # 新增
    video-loop-mode: one          # 新增
    video-auto-pause: true        # 新增
    video-photo-yield: true       # 新增
    video-pause-restore: true     # 新增
    video-photo-pause-restore: true  # 新增
    video-pause-effect: true      # 新增
    password: ${SITE_SCREEN_PASSWORD:}
    announce-position: bottom
  # 环节编排：默认空 list，配置由管理台「编辑环节」写入 setting/public.cue 覆盖值
  cue:
    list: []
    ceremony:
      announce: ""
      silence-bullet: true
      music-action: ""
      background: ""
  media:
    storage-path: ${SITE_MEDIA_PATH:./data/media}
```
> 新增字段均有默认值，**旧配置零改动**即可启动（未配置即用默认），满足「配置三层」口径。

### 4.4 `site_setting` 覆盖值的 patch 语义

| 项 | 语义 |
| --- | --- |
| 合并规则 | **对象递归深合并、数组整体替换**（既有 `SiteSettingService` 语义，沿用 docs/06 §14 风险 #4 定案） |
| `screen` 段 | 管理台只提交改动字段（`{screen:{musicMode:"random"}}`），其余保持原值 |
| `cue` 段 | `cue.list` **整体替换**（编辑环节保存整个 list）；`cue.ceremony` 与 `cue.list` **同级互不覆盖**（深合并保证）——即「改仪式设置不动环节列表」 |
| 派生字段剔除 | `cue.list[].musicUrl/musicName` 服务端现解析，入库前剔除（防换曲后脏数据） |
| 运行态 | 不进 `public`；`cueActive`/`cueRestore` 进 `runtime`（v2 格式，见下） |

**`SiteRuntimeState` 扩展**（`Intent` 落库）：
```java
final AtomicReference<String> cueActive  = new AtomicReference<>("");  // 当前激活环节 id（含 "ceremony"）
final AtomicReference<String> cueRestore = new AtomicReference<>("");  // 切入环节前的空闲态快照 JSON
```
persist v2 格式扩为 `{"version":2,"intent":{bulletEnabled,announce,winners,cueActive,cueRestore}}`；`applyIntent` 缺字段保留当前值（向后兼容，旧库只有前三个字段照常加载）。

**旧值兼容迁移（Q6）**：读取 `musicMode` 时，`loop`/`order` → `sequence`（在 `SitePublicConfigService` 拼装 `PublicScreen` 时做一次归一化，不写库、不改 yaml）。

### 4.5 广播判定（静默 vs 非静默）——本设计定稿口径

保存 `setting/public` 时，**仅当补丁触及下表「非静默」字段才广播 code 2**（覆盖 docs/06 的简化表述）：

| 类别 | 字段 | 保存后行为 |
| --- | --- | --- |
| **非静默**（广播 code 2） | `template/effect/fit/intervalSeconds/transitionMs/background/backgroundColor/musicMode/masterMute/musicVolume/musicPlaylist/announcePosition/videoVolume/videoMode/videoLoopMode/videoAutoPause/videoPauseRestore/videoPauseEffect/videoPhotoYield/videoPhotoPauseRestore` | 在线大屏重拉 `/config/public` 并即时应用；**大屏端应用音量/静默只改 `audio.volume/muted`，不重载媒体源**（避免换设置时音乐重头播） |
| **静默**（不广播） | `password` | 仅派生 `passwordRequired`，不需要大屏动作 |
| **`cue.*` 变更** | `cue.list` | 走 `cue/save` 专用端点，保存后广播 code 2（大屏重拉 cue 段） |

---

## 5. DB 变更

### 5.1 `image.screen_enabled` 新增列（Q3）

**MySQL（`wedding_show.sql`）** —— ① 直接改建表语句（全新库）；② 老库迁移用 info_schema 保护（**注意：MySQL 8 不支持 `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`，那是 MariaDB 语法**，故用动态 SQL）：

```sql
-- ① image 建表语句内新增列（全新库直接生效）
--   `screen_enabled` tinyint(1) NULL DEFAULT 0 COMMENT '是否进大屏照片墙轮播',
ALTER TABLE `image` ADD COLUMN `screen_enabled` tinyint(1) NULL DEFAULT 0 COMMENT '是否进大屏照片墙轮播';

-- ② 老库幂等迁移（MySQL 8 无 ADD COLUMN IF NOT EXISTS，用 info_schema 保护）
SET @col := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'image' AND COLUMN_NAME = 'screen_enabled');
SET @sql := IF(@col = 0,
  'ALTER TABLE `image` ADD COLUMN `screen_enabled` tinyint(1) NULL DEFAULT 0 COMMENT ''是否进大屏照片墙轮播''',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
```

**H2（`src/test/resources/schema-h2.sql`）** —— H2 支持 `ADD COLUMN IF NOT EXISTS`：

```sql
ALTER TABLE `image` ADD COLUMN IF NOT EXISTS `screen_enabled` BOOLEAN DEFAULT FALSE;
```
> H2 脚本是 `DROP TABLE + CREATE TABLE` 全量重建，`image` 建表语句直接加 `screen_enabled BOOLEAN DEFAULT FALSE` 即可；`ALTER ... IF NOT EXISTS` 供「不重建」场景（本地保留了旧库文件）兜底。

**Domain 变更**：`domain/Image.java` 增 `@TableField(value="screen_enabled") private Boolean screenEnabled;`（与 `Media.screenEnabled` 对称）。

### 5.2 `media.duration_ms`

**已存在**（`wedding_show.sql:147`、`schema-h2.sql` 的 media 建表均含 `duration_ms`），**无需迁移**。二期仅补 `media/duration` + `media/duration/pending` 两个回填端点（§2.3）。

### 5.3 种子数据（`schema-h2.sql` / `data-h2.sql`）扩充清单

| 表 | 处置 | 理由 |
| --- | --- | --- |
| `image` | **不新增二进制种子**（保持现状）；建表加 `screen_enabled` 列，既有种子行默认 `FALSE` | 避免「有元数据无文件」坏链（docs/06 P1 已踩：曾种两条无盘文件的 media 记录导致 `/media/raw/{id}` 404） |
| `media` | **不种**（`data-h2.sql` 现有注释已明确） | 同上；曲库/视频演示由管理台上传（上传即落盘，raw 直链可播） |
| `site_setting` | **不种**（`runtime` 运行时按需写入；`public` 覆盖值默认为空） | 空覆盖值 = 全走 yaml 默认，正是「未配置」基线 |

> 结论：**演示素材一律不种子二进制**，需要的演示内容经管理台「图片墙/曲库」上传——这样 `raw` 直链必然有真实文件，杜绝坏链接。

---

## 6. 大屏侧（/screen）设计

### 6.1 组件树（升级后，不得回退既有能力）

```
web/src/app/screen/page.tsx（容器：config + screen-state + WS 分发 + 上报发送器）
├── PasswordGate.tsx        [不动]  密码门（sessionStorage 记忆）
├── BackgroundFx.tsx        [新/改] 6 种动态背景 + 纯色（扩展 StarBackground；none/stars/hearts/petals/bokeh/snow）
├── ImagesCarousel.tsx      [改]    响应 code 14（pause/resume/jump）+ transitionMs + background + 进度上报(code17 内 photo 段)
├── BulletLayer.tsx         [不动]  code 1/3/6
├── AnnounceBanner.tsx      [不动]  code 4
├── WinnersOverlay.tsx      [不动]  code 5
├── VideoOverlay.tsx        [新，二期] code 7/13 视频层（full z30 / window z20）+ 自动播被拦转静音提示
├── MusicPlayer.tsx         [改]    musicMode 四态 + code 10/11/12 + 首次交互 + M 键静音 + 每 2s 上报
└── ConnectionBadge.tsx     [不动]  断线提示（5s）
```

### 6.2 职责与数据流

| 组件 | 输入 | 输出（事实源） | 回退风险 |
| --- | --- | --- | --- |
| `page.tsx` | `/config/public`、`/config/screen-state`、WS | 分发 code 2/3/4/5/6 + 新增 7/10/11/12/13/14；**发码上送器**（每 2s code 17） | 新增分发在 `default` 分支前，未知 code 仍忽略 |
| `MusicPlayer` | `screen.musicUrl/musicPlaylist/musicMode/musicVolume/masterMute` | `<audio>`；收到 10→seek、11→切歌、12→走带；每 2s 上报 `{name,current,duration,playing,stopped}` | 只有 `musicUrl`/`musicPlaylist` 变化才换源；音量/静默仅改 `volume/muted` |
| `ImagesCarousel` | `template/effect/fit/intervalSeconds/transitionMs/background` | 收到 14→pause/resume/jump；上报当前 index | `transitionMs` 夹 200–5000 |
| `VideoOverlay`（二期） | `screen.video*` | 收到 7→起播/收起；13→走带；上报 video 态 | 自动播被拦 → 静音 + 提示层 |
| `BackgroundFx` | `screen.background/backgroundColor` | 纯渲染 | 未知值回落 stars |

### 6.3 媒体走带的三条边界（必须显式处理）

1. **空歌单**：`musicPlaylist` 为空 → 用单曲 `musicUrl` 兜底；`musicUrl` 也空 → 进度条隐藏、走带按钮禁用（管理台侧同判）。
2. **单曲 + `musicMode=sequence`**：next/prev 语义退化为「从头重播当前曲」；`random` 在单曲时同样重播。
3. **播放到末尾 / 暂停态拖动**：
   - `once` 播完即停（`playing=false, stopped=true`），进度条停在 `duration`；
   - `single` 播完重头（`stopped=false`）；
   - 暂停态 `media-seek`（code 10）只拨播放头、不自动续播（大屏保持 paused）；
   - `stop`（code 12 action=stop）→ 播放头归零 + 不再续播（区别于 pause）。
4. **`masterMute` 与密码门交互**：密码门未放行（`phase!=='ready'`）时音乐**不加载**、不上报；`masterMute=true` 时音频 `muted`（保留 `currentTime`，不打断）。

---

## 7. 管理台侧（/admin）设计

### 7.1 布局与视觉顺序

- 容器 `ScreenControlTab.tsx`：`<section>` 内先渲染「页头快捷」，再渲染 `ScreenConsoleGrid`。
- `ScreenConsoleGrid`：`grid grid-cols-3 gap-4 max-lg:grid-cols-2 max-md:grid-cols-1`（Tailwind 断点 ≈ 1024/768px，对齐文档的 ≤1024/≤760）。
- 卡片顺序 = DOM 顺序 = 视觉顺序：预览 → 现场快捷 → 环节编排 → 图片控制台 → 音乐控制台 → 视频控制台。
- 整合进既有 `AdminShell` 10 Tab：`screen` Tab 保持（不改 Tab 列表/顺序），仅替换其内容组件。

### 7.2 组件拆分与文件清单

```
web/src/components/admin/
├── ScreenControlTab.tsx            [重写] 容器：useScreenConsole + 页头快捷 + ScreenConsoleGrid
└── screen/
    ├── ScreenConsoleGrid.tsx       [新] 3 列网格 + 响应式
    ├── PreviewCard.tsx             [新] iframe 预览 + 预览声音 + 浮动/尺寸 + masterMute 开关 + 状态带 2×2
    ├── StatusBand.tsx              [新] 状态带 2×2（连接/弹幕/控制器/活动）
    ├── QuickDeckCard.tsx           [新] 弹幕(开关+二次确认/清空/恢复默认) + 公告(推送/关闭/位置) + 中奖(换字) + 背景(6+取色+应用)
    ├── CueDeckCard.tsx             [新，二期] 说明行 + 环节按钮 + 仪式模式三态 + 打开仪式设置/编辑环节
    ├── ImageConsoleCard.tsx        [新] 导入照片 + 三联缩略走带 + 样式入口
    ├── MusicConsoleCard.tsx        [新] 走带 + 循环四态 + 静音 + 音量防抖 + 歌单 + 媒体库导入
    ├── VideoConsoleCard.tsx        [新，二期] 走带 + 选片网格(单击选/双击播) + 播放选项入口
    ├── MediaPickerModal.tsx        [新] 媒体库挑选弹窗（分组/标签筛选，音乐/视频/照片复用）
    ├── ScreenPasswordModal.tsx     [新] 大屏密码（徽标 + 双输入 + 保存/关闭密码保护 + 二次确认）
    ├── ImageCfgModal.tsx           [新] 图片样式（模板/动画/节奏→含自定义 2–60s 内联/填充/过渡毫秒 + ✓生效）
    ├── CueCeremonyModal.tsx        [新，二期] 仪式设置四字段
    ├── CueEditorModal.tsx          [新，二期] 环节增删改 + 四通道绑定
    └── VideoCfgModal.tsx           [新，二期] 方式(整屏/窗口) + 5 联动开关
```

**公共层增量**：

| 文件 | 增量 |
| --- | --- |
| `web/src/lib/adminApi.ts` | +约 18 个函数（§2 逐条）：`getScreenStatus`（已存在，类型扩展）、`screenMediaSeek/screenMusicCtrl/screenMusicPush/screenPhotoCtrl/screenPhotoJump/screenBulletReset/screenVideo/screenVideoCtrl/screenCacheSync/screenCacheClear`、`getCueList/saveCue/startCue/stopCue`、`getMediaDurationPending/reportMediaDuration`、`setImageScreenBatch` |
| `web/src/lib/screenConsole.ts` | [新] 控制台专用：`patchScreenCfg(patch, immediate)`（300ms 防抖）、WS 订阅封装（`subscribeConsole(onStatus,onLive)`）、轮询降级调度 |
| `web/src/components/admin/screen/useScreenConsole.ts` | [新] hook：`status/live/patch/busy/refresh`，内部 WS(role=admin) + 5s 轮询降级 |
| `web/src/types/models.ts` | 扩展 `PublicScreen`（+7 组字段）、新增 `PublicCue/PublicCueItem/PublicCeremony`、扩展 `ScreenStatusDto`（+`photoIndex/cacheState`）、`MediaScreenBatch` 等 |
| `web/src/types/api.ts` | `WS_CODE` 扩展 7~17、20（`VIDEO/CUE/PROGRESS/MEDIA_SEEK/MUSIC_PUSH/MUSIC_CTRL/VIDEO_CTRL/PHOTO_CTRL/CACHE_SYNC/CACHE_CLEAR/MEDIA_STATE/CONSOLE_STATUS`） |
| `web/src/lib/ws.ts` | 支持带查询参数的连接（`role=admin`）；新增 `sendRaw(msg)`（大屏上报用，一期） |

### 7.3 五个弹窗实现方式

| 弹窗 | 组件 | 实现要点 |
| --- | --- | --- |
| 大屏密码 | `ScreenPasswordModal` | 徽标读 `status.screenPasswordSet`；两次输入一致 + ≥4 位校验；留空保存=关闭（二次确认）；保存走 `setting/public {screen:{password}}` |
| 视频播放选项 | `VideoCfgModal`（二期） | 方式单选 + 5 开关；每项 `patchScreenCfg({...}, true)` 即时下发 |
| 图片样式 | `ImageCfgModal` | 模板/动画/填充下拉；节奏选「自定义」浮出内联秒数（2–60）；✓生效 → `patchScreenCfg({template,effect,fit,intervalSeconds,transitionMs,background,backgroundColor})` |
| 仪式设置 | `CueCeremonyModal`（二期） | 四字段回填 `cue.ceremony`；保存走 `setting/public {cue:{ceremony}}` |
| 环节编辑 | `CueEditorModal`（二期） | 增删改 + 四通道绑定；保存走 `cue/save`（整体替换 list，派生字段剔除） |

**弹窗基座**：复用既有 `ConfirmDialog`（高危二次确认）+ 新增通用 `Modal` 基座（遮罩点击关闭 / Esc / 焦点陷阱），放 `components/admin/screen/Modal.tsx`。

### 7.4 与既有 10 Tab / 登录态的整合

- `AdminShell` 不改；`ScreenControlTab` 的 `product` 保持 `showToast` 注入。
- 预览 iframe **仅在已登录 + 停在 screen Tab 时装载**（组件挂载才渲染 iframe，切走即卸载 → 无音乐漏出）。
- 预览声音：`iframe` 内媒体静音由父页经 `postMessage` 控制（仅预览，不影响现场）；`localStorage` 记忆 `wedding-admin-pv-muted`。
- 页面级状态（本页已解锁大屏密码）用 `sessionStorage`，与现场大屏隔离。

---

## 8. 任务列表

> 编号：一期 `SC1-*`（P0）、二期 `SC2-*`（P1）、三期 `SC3-*`（P2）。每项含涉及文件（相对 worktree 根）、依赖、验收标准。
> **一期必须可独立交付并过验证**：一期结束即可运行完整「控制台对齐核心」（§8.1 出口验收）。

### 8.1 一期（P0）

#### SC1-BE-1 · 配置与 DB 扩展
- **文件**：`server/.../dto/PublicConfigDto.java`[改]（`Screen` +7 组字段）、`server/.../meta/SiteConfigProp.java`[改]、`server/.../service/SitePublicConfigService.java`[改]（`musicMode` 旧值归一 + 新字段拼装）、`server/.../domain/Image.java`[改]（+`screenEnabled`）、`server/.../service/ImageService.java`[改]（读列 + 集合）、`wedding_show.sql`[改]、`server/.../src/test/resources/schema-h2.sql`[改]、`server/.../src/main/resources/application.yaml`[改]
- **依赖**：无
- **验收**：`GET /config/public` 返回新字段且默认值正确；`musicMode:loop` 覆盖值回读归一为 `sequence`；空库执行 SQL 两次无报错；H2 启动含新列

#### SC1-BE-2 · 大屏控制端点扩展（7 端点 + status 扩展）
- **文件**：`server/.../controller/ScreenController.java`[改]（+media-seek/music-ctrl/music/photo-ctrl/photo-jump/bullet-reset；status 扩展）、`server/.../dto/ScreenStatusDto.java`[改]（+`photoIndex/cacheState`）、`server/.../dto/MusicPushDto.java`[新]、`server/.../dto/VideoPushDto.java`[新]（二期用，可先行）、`server/.../controller/ImageController.java`[改]（+`/admin/api/image/screen-batch`）
- **依赖**：SC1-BE-1
- **验收**：curl §10.4 全部返回 200 + 文案；`media-seek` 越界返回 `-1`；`bullet-reset` 回到 `site.features.send-bullet` 并广播 code 6；`image/screen-batch` 改列并计入照片墙集合

#### SC1-BE-3 · WS 双会话与上行转发
- **文件**：`server/.../meta/SessionKeys.java`[改]（+`ADMIN_WATCH`）、`server/.../handler/WeddingShowBulletHandler.java`[改]（role 查询参数定会话键 + `handleMessage` 上行）、`server/.../meta/SiteRuntimeState.java`[改]（接上 Live 字段；预留 Intent.cueActive/cueRestore）、`server/.../response/DefinedCode.java`[改]（+10/11/12/14/17）
- **依赖**：SC1-BE-2
- **验收**：Node WS 客户端连 `/ws/weddingShow?role=admin`，管理台连接不计入 `online`（curl status 恒为现场台数）；大屏上行 code 17 → 管理台收到转发；未知 code 不报错

#### SC1-FE-1 · 控制台骨架 + 预览卡 + 状态带
- **文件**：`web/src/components/admin/ScreenControlTab.tsx`[重写]、`web/src/components/admin/screen/{ScreenConsoleGrid,PreviewCard,StatusBand,Modal}.tsx`[新]、`web/src/components/admin/screen/useScreenConsole.ts`[新]、`web/src/lib/screenConsole.ts`[新]、`web/src/lib/ws.ts`[改]、`web/src/types/api.ts`[改]、`web/src/types/models.ts`[改]、`web/src/lib/adminApi.ts`[改]
- **依赖**：SC1-BE-2、SC1-BE-3
- **验收**：3 列网格 + 页头 5 快捷（缓存两项三期置灰）+ 预览卡（iframe 装载条件、预览声音 localStorage、浮动/尺寸、masterMute 即时下发）+ 状态带 2×2；响应式 2/1 列；`npx tsc --noEmit` 零错误

#### SC1-FE-2 · 现场快捷卡 + 大屏密码弹窗 + 背景
- **文件**：`web/src/components/admin/screen/{QuickDeckCard,ScreenPasswordModal,MediaPickerModal}.tsx`[新]、`web/src/components/screen/BackgroundFx.tsx`[新/改]、`web/src/app/screen/page.tsx`[改]（背景应用）、`web/src/lib/adminApi.ts`[改]
- **依赖**：SC1-FE-1
- **验收**：弹幕开关关闭（二次确认）/清空/恢复默认（已默认禁用）；公告推送/关闭/位置即时下发；中奖按钮换字；背景 6 种 + 纯色取色 + 应用（大屏即时换）；密码弹窗设置/关闭/≥4 位/不一致报错/明文不下发

#### SC1-FE-3 · 图片控制台 + 样式弹窗
- **文件**：`web/src/components/admin/screen/{ImageConsoleCard,ImageCfgModal}.tsx`[新]、`web/src/components/screen/ImagesCarousel.tsx`[改]、`web/src/app/screen/page.tsx`[改]（code 14 分发）、`web/src/lib/adminApi.ts`[改]
- **依赖**：SC1-FE-1、SC1-BE-2
- **验收**：导入照片（多选 → `image/screen-batch`）→ 大屏只轮播所选；三联缩略走带 + 上一张/暂停/下一张 + 点哪跳哪（当前高亮同步）；样式弹窗 ✓生效 → 大屏即时应用；节奏自定义 2–60s 生效；`transitionMs` 夹取

#### SC1-FE-4 · 音乐控制台 + 大屏音乐四态与上报
- **文件**：`web/src/components/admin/screen/MusicConsoleCard.tsx`[新]、`web/src/components/screen/MusicPlayer.tsx`[改]、`web/src/app/screen/page.tsx`[改]（code 10/11/12 分发 + 2s 上报）、`web/src/lib/adminApi.ts`[改]、`web/src/lib/screenConsole.ts`[改]
- **依赖**：SC1-FE-1、SC1-BE-3
- **验收**：进度条点击/拖动跳转（code 10）；⏮⏸⏭⏹（code 12）；循环四态轮换即时下发；静音记忆还原；音量 300ms 防抖直发；歌单导入（`media/list` 分组筛选）→ 大屏按 `musicMode` 播放；6s 无上报进度条隐藏；**边界四例（§6.3）全部通过**

**一期出口验收**：SC-9（任意操作 3s 内大屏生效 + 无大屏在线明确提示）+ 一期「成功标准」SC-1/2/3/4/6/7/8 全通过；既有 21 项契约 + `/admin` 10 Tab + `/screen` 既有能力 + `/invitation` 回归全绿。

### 8.2 二期（P1）

#### SC2-BE-1 · 视频推送与走带
- **文件**：`server/.../controller/ScreenController.java`[改]（+video/video-ctrl）、`server/.../controller/MediaController.java`[改]（+duration/duration-pending）、`server/.../response/DefinedCode.java`[改]（+7/13）、`server/.../dto/PublicConfigDto.java`[改]（video* 7 字段）
- **依赖**：一期完成
- **验收**：`video` 推整屏/窗口 + 循环/静音/让位参数广播 code 7；`video-ctrl` 广播 code 13；`media/duration` 回填后 `durationMs` 可读

#### SC2-BE-2 · 环节台（CueController + 快照）
- **文件**：`server/.../controller/CueController.java`[新]、`server/.../dto/PublicConfigDto.java`[改]（+`Cue`）、`server/.../meta/SiteRuntimeState.java`[改]（cueActive/cueRestore persist）、`server/.../meta/SiteConfigProp.java`[改]（cue 默认）、`server/.../response/DefinedCode.java`[改]（+8）
- **依赖**：SC2-BE-1
- **验收**：`cue/list` 形状照参考；`cue/save` 剔除派生字段并广播 code 2；`cue/start`（含 ceremony）改公告/弹幕 + 广播 code 8；`cue/stop` 按快照回落；**重启后端后 `cueActive`/环节配置仍在**

#### SC2-BE-3 · 管理台状态推送 code 20
- **文件**：`server/.../service/ScreenControlService.java`[改]（+对 ADMIN_WATCH 的状态推送）、`server/.../controller/ScreenController.java`[改]（各指令后触发推送）、`server/.../response/DefinedCode.java`[改]（+20）
- **依赖**：SC1-BE-3、SC2-BE-2
- **验收**：任一控制操作后管理台立即收到 code 20；`data` 与 `GET /screen/status` 完全同形状

#### SC2-FE-1 · 视频控制台 + 大屏视频层
- **文件**：`web/src/components/admin/screen/{VideoConsoleCard,VideoCfgModal}.tsx`[新]、`web/src/components/screen/VideoOverlay.tsx`[新]、`web/src/app/screen/page.tsx`[改]（code 7/13）、`web/src/types/models.ts`[改]
- **依赖**：SC2-BE-1、SC1-FE-1
- **验收**：选片网格单击选中/双击按方式播放；播放选项 5 开关即时生效；大屏视频层整屏/窗口 + 自动播被拦转静音提示；视频占屏期间照片让位

#### SC2-FE-2 · 环节编排卡 + 仪式设置/编辑环节弹窗
- **文件**：`web/src/components/admin/screen/{CueDeckCard,CueCeremonyModal,CueEditorModal}.tsx`[新]、`web/src/components/screen/{page.tsx,ImagesCarousel.tsx,MusicPlayer.tsx}`[改]（code 8 展开绑定）
- **依赖**：SC2-BE-2、SC1-FE-1
- **验收**：点环节即 start（说明行更新、高度恒定）；仪式模式三态切换；仪式设置保存后切入生效（弹幕静默/背景切换/音乐暂停）；编辑环节增删改保存即下发且重启不丢

#### SC2-FE-3 · 状态实时化（WS 20 + 轮询降级）
- **文件**：`web/src/components/admin/screen/useScreenConsole.ts`[改]、`web/src/lib/screenConsole.ts`[改]
- **依赖**：SC2-BE-3
- **验收**：WS 在线 → 事件驱动刷新（≤3s）；WS 断 → 5s 轮询兜底，恢复后回 WS；状态带/按钮文案/开关态/公告回填统一由 `renderScreenStatus` 渲染

### 8.3 三期（P2）

#### SC3-BE-1 · 控制器生命周期（ACTIVE/IDLE/FROZEN）
- **文件**：`server/.../service/ScreenClockService.java`[新]（轻量：心跳/消费者判定）、`server/.../controller/ScreenController.java`[改]、`server/.../dto/ScreenStatusDto.java`[改]
- **验收**：无消费者 → IDLE（含「停在照片墙第 N 张·人来即续」）；恢复 → ACTIVE；一期静态 `ACTIVE` 被真实值替换

#### SC3-BE-2 · 照片墙进度广播 + live-state
- **文件**：`server/.../service/ScreenPhotoConductor.java`[新]、`server/.../controller/ScreenController.java`[改]（+`live-state`）、`server/.../response/DefinedCode.java`[改]（+9）
- **验收**：大屏翻页上报 code 9 → 管理台当前张高亮/预览跟翻；1s 轮询 `live-state` 降级可用

#### SC3-BE-3 · 资源缓存同步
- **文件**：`server/.../controller/ScreenController.java`[改]（+cache-sync/cache-clear）、`server/.../response/DefinedCode.java`[改]（+15/16）、`server/.../dto/ScreenStatusDto.java`[改]（`cacheState` 生效）
- **验收**：点缓存 → 大屏预取（幂等，只补差额）并回报进度；点清理 → 缓存清空

#### SC3-FE-1 · 生命周期/进度/缓存前端
- **文件**：`web/src/components/admin/screen/{StatusBand,PreviewCard}.tsx`[改]、`web/src/lib/screenCache.ts`[新]、`web/src/app/screen/page.tsx`[改]
- **验收**：状态带显示真实生命周期；缩略走带跟随进度广播；缓存按钮可用 + 进度提示

### 8.4 依赖图

```mermaid
graph TD
  subgraph 一期
    B1[SC1-BE-1 配置与DB] --> B2[SC1-BE-2 大屏端点]
    B2 --> B3[SC1-BE-3 WS双会话+上行]
    B1 --> F1[SC1-FE-1 骨架+预览+状态带]
    B2 --> F1
    B3 --> F1
    F1 --> F2[SC1-FE-2 现场快捷+密码+背景]
    F1 --> F3[SC1-FE-3 图片控制台]
    F1 --> F4[SC1-FE-4 音乐控制台]
    B3 --> F4
  end
  subgraph 二期
    B2 --> B4[SC2-BE-1 视频]
    B4 --> B5[SC2-BE-2 环节台]
    B5 --> B6[SC2-BE-3 状态推送20]
    F1 --> G1[SC2-FE-1 视频控制台+视频层]
    F1 --> G2[SC2-FE-2 环节编排]
    B6 --> G3[SC2-FE-3 状态实时化]
  end
  subgraph 三期
    B6 --> H1[SC3-BE-1 生命周期]
    B6 --> H2[SC3-BE-2 照片进度]
    B6 --> H3[SC3-BE-3 缓存同步]
    H1 --> I1[SC3-FE-1 前端增强]
    H2 --> I1
    H3 --> I1
  end
```

---

## 9. 依赖与配置变更

### 9.1 依赖：**零新增**

| 文件 | 变更 |
| --- | --- |
| `server/weddingServer/pom.xml` | **不改**（时长由前端探测回填，不引入媒体解析库/ffmpeg） |
| `web/package.json` | **不改**（弹窗/网格/走带全部用既有 React + Tailwind 实现，无新依赖） |

### 9.2 `application*.yaml`

见 §4.3（`site.screen` +7 组、`site.cue` 新增、`site.media` 不变）。旧配置零改动即可启动。

### 9.3 `.env` 新增项

| 变量 | 用途 | 默认 |
| --- | --- | --- |
| `SITE_SCREEN_PASSWORD` | 大屏访问密码（**已存在**） | 空（免密） |
| `SITE_MEDIA_PATH` | 媒体落盘目录（**已存在**） | `./data/media` |
| — | 本轮**无新增环境变量** | — |

### 9.4 代理与白名单

- **新增路径全部落在既有前缀内**（`/admin/api/**`、`/media/**`、`/config/**`、`/ws/**`），**无需新增代理项**——这正是把 `media/duration`、`image/screen-batch` 分别挂在 `/media`、`/admin/api` 前缀下的原因。
- 白名单：`/media/duration`（POST 写）**不加**白名单（需 ADMIN）；`/media/duration/pending`（GET）**需 ADMIN**（含待回填清单，非公开）。`/image/raw/**`、`/media/list`、`/config/**` 保持现状。

---

## 10. 风险与验证手段

> 本机 `next build` 会被宿主 shim 拦 `EPERM .next/trace`——**前端验证以 `npm run dev` + curl 为准**（+ `npx tsc --noEmit` 做类型门）。后端 8899 / 前端 3000 常驻，勿杀。

### 10.1 风险清单

| # | 风险 | 等级 | 缓解 / 验证 |
| --- | --- | --- | --- |
| R1 | **单端点双会话键**实现错（管理台被计入大屏在线台数） | 高 | `curl /admin/api/screen/status` 在管理台连接前后 `online` 不变；role 判定单测 |
| R2 | **上行转发**丢消息/自转发（大屏收到自己的上报） | 中 | 转发只发 `ADMIN_WATCH`，不发 `WEDDING_SHOW`；Node WS 客户端双角色断言 |
| R3 | **音量/静默变更触发 code 2 导致音乐重头播** | 高 | 大屏端只在 `musicUrl/musicPlaylist` 变化时换源；音量/静默仅改属性；联调观察 `audio.currentTime` 不归零 |
| R4 | **media-seek/走带到末尾/暂停态拖动**边界未处理 | 中 | §6.3 四例逐条手工验（暂停态 seek 不自动续播） |
| R5 | **密码门与走带交互**（未放行时被遥控） | 中 | 未放行时不加载媒体、不响应 code 10/11/12；拔线/关闭密码后行为正确 |
| R6 | **code 20 轮询降级触发条件不清**（WS 假活） | 中 | 判定：`WS closed` 或「距上次 code 20 > 8s」→ 启 5s 轮询；恢复收到 code 20 即停轮询 |
| R7 | **MySQL 8 不支持 `ADD COLUMN IF NOT EXISTS`** | 中 | 用 §5.1 的 info_schema 动态 SQL；H2 用 `IF NOT EXISTS` |
| R8 | **旧 `musicMode=loop` 未归一**导致大屏四态识别错 | 中 | 归一在服务端拼装层；单测覆盖 `loop/order→sequence` |
| R9 | 大屏端分期上线收到未来 code（7/8/13/15/16/20） | 中 | 大屏 `default` 忽略；一期先发的大屏对新 code 无感 |
| R10 | 环节编辑保存把派生字段写库 | 低 | `cue/save` 保存前剔除 `musicUrl/musicName`；单测断言 |
| R11 | 预览 iframe 漏出音乐（离开 Tab 未卸载） | 低 | iframe 随卡片卸载；`localStorage` 预览静音；手工切 Tab 观察 |

### 10.2 后端验证（curl）

```bash
TOKEN=$(curl -s "http://localhost:8899/manage/login?pwd=admin123" | sed 's/.*"token":"\([^"]*\)".*/\1/')
H="Authorization: Bearer $TOKEN"

# 状态（含扩展字段）
curl -s -H "$H" http://localhost:8899/admin/api/screen/status

# 媒体跳转 / 走带 / 推送
curl -s -X POST -H "$H" "http://localhost:8899/admin/api/screen/media-seek?type=music&current=62.5"
curl -s -X POST -H "$H" "http://localhost:8899/admin/api/screen/music-ctrl?action=next"
curl -s -X POST -H "$H" "http://localhost:8899/admin/api/screen/music?url=/media/raw/7&name=x"
curl -s -X POST -H "$H" "http://localhost:8899/admin/api/screen/photo-jump?index=3"
curl -s -X POST -H "$H" "http://localhost:8899/admin/api/screen/bullet-reset"

# 配置扩展（就地生效 + 旧值归一）
curl -s -H "$H" http://localhost:8899/admin/api/setting/public | grep -o '"musicMode":"[^"]*"'
curl -s -X POST -H "$H" -H 'Content-Type: application/json' \
  -d '{"screen":{"musicMode":"random","transitionMs":1200,"background":"petals"}}' \
  http://localhost:8899/admin/api/setting/public

# 二期：环节
curl -s -H "$H" http://localhost:8899/admin/api/cue/list
curl -s -X POST -H "$H" -H 'Content-Type: application/json' \
  -d '{"cue":{"list":[{"id":"ring","name":"交换戒指","musicId":"7","announce":"","keepBullet":false}]}}' \
  http://localhost:8899/admin/api/cue/save
curl -s -X POST -H "$H" "http://localhost:8899/admin/api/cue/start?id=ring"
curl -s -X POST -H "$H" http://localhost:8899/admin/api/cue/stop

# 未授权/越权
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8899/admin/api/screen/status   # 期望 401
```

### 10.3 WS 验证（Node 客户端）

```bash
# 管理台角色：订阅 code 20 / 17
node -e '
const WebSocket=require("ws");
const ws=new WebSocket("ws://localhost:8899/ws/weddingShow?role=admin");
ws.on("message",m=>{const j=JSON.parse(m);if([20,17,9].includes(j.code))console.log("admin<-",j.code);});
' &
# 大屏角色：收到 10/12/14，发上行 17
node -e '
const WebSocket=require("ws");
const ws=new WebSocket("ws://localhost:8899/ws/weddingShow");
ws.on("open",()=>setInterval(()=>ws.send(JSON.stringify({code:17,msg:"",data:{music:{name:"x",current:3,duration:180,playing:true,stopped:false,ts:Date.now()}}})),2000));
ws.on("message",m=>console.log("screen<-",JSON.parse(m).code));
' &
# 触发（应在 admin 端看到 17 转发，在 screen 端看到 10）
curl -s -X POST -H "$H" "http://localhost:8899/admin/api/screen/media-seek?type=music&current=30"
```
> 断言：管理台连接后 `status.online` 仍等于现场大屏台数（不带 admin）；大屏收到 code 10。

### 10.4 前端验证

```bash
cd web && npx tsc --noEmit          # 类型门（零错误）
npm run dev                          # 3000；勿用 next build（宿主 shim 拦 .next/trace）
# 控制台渲染（首屏 HTML 含卡片标题）
curl -s http://localhost:3000/admin | grep -o '大屏控制' | head -1
```

### 10.5 边界用例（手工，双端联调）

| 用例 | 步骤 | 期望 |
| --- | --- | --- |
| 空歌单 | 清空 `musicPlaylist` 且 `musicUrl` 空 | 进度条隐藏、走带按钮禁用 |
| 单曲 sequence | 歌单 1 首，点 ⏭ | 从头重播，不报错 |
| 播到末尾 | `musicMode=once` 让大屏播完 | 停住，进度条停在 duration |
| 暂停态拖动 | 先 ⏸ 再拖进度条 | 播放头变化但**不自动续播** |
| 密码门 + 走带 | 门未放行时点 ▶ | 大屏无响应、无声音 |
| code 20 降级 | 阻断 WS（关 devtools WS） | 5s 内切轮询，状态带仍刷新；恢复 WS 后回事件驱动 |

---

## 11. 待明确事项

| # | 事项 | 默认取值（本设计已按此落地） | 若否决的影响 |
| --- | --- | --- | --- |
| 1 | **code 20 归属期**：PRD §6 置二期；但一期已建 ADMIN_WATCH 通道，可否提前到一期？ | 按 PRD 置**二期**（一期用 HTTP status + 操作后回拉） | 提前到一期：SC1-BE-3 增量极小（+1 端点触发），可加速状态实时 |
| 2 | **`image/screen-batch` 端点数**：PRD 的 17 端点未计入，但 G7-1（P0）必须有写入口 | 新增为第 18 个端点（与 `media/screen-batch` 对称） | 若改口径：改用 `PublicScreen.photos[]` 存集合（改 Q3 决策，前端联动变） |
| 3 | **`media/duration` 归属期**：PRD 列在一期清单外的 media +2，但进度条一期即需时长 | 二期（一期用前端探测/`durationMs` 已有值；无值则进度条按百分比隐藏） | 若一期就要精确时长，提前到一期 |
| 4 | **video 字段命名**：PRD §3.3 名 vs 参考实现名不一致 | 采用**参考实现名**（行为等价优先），映射见 §4.1 | 若须照 PRD 名，需同步改大屏端与主仓库口径 |
| 5 | **`masterMute` 语义**：是「大屏音乐总开关」还是「音乐+视频一起」？ | 音乐 + 视频**一起**静默（《操作逻辑》§3 表述为「大屏音乐/视频正常出声」） | 若仅音乐，视频静音走 `videoVolume/videoMuted` |
| 6 | **照片墙集合口径**：`image.screen_enabled` 标记 vs `PublicScreen.photos[]` | `image` 表标记（Q3 定案），大屏照片墙 = `screen_enabled=true` 集合 | 若改 `photos[]`，`image/screen-batch` 端点作废，改 setting/public |
| 7 | **轮询降级间隔**：Q2 说 5s；参考实现为 15s | 5s（照 Q2） | 若嫌压力大改 15s（仅轮询态） |
| 8 | **控制器生命周期三期前的展示**：一期「控制器」项 | 静态显示 `ACTIVE`（照主理人裁决） | — |
| 9 | **`/screen/live-state` 端点**：参考实现有，本设计以 WS 上行（code 17/9）替代 | **不新增**（进度走 WS；降级轮询用 status） | 若 WS 不可达场景需进度，需补该端点（+1） |
| 10 | **环节派生字段 `musicId`**：参考实现 cue.list 用 `musicId`，本工程 media 主键为整型 id | 照参考用 `musicId` + 服务端解析 `musicUrl` | 若前端直接存 `musicUrl`，换曲后脏数据风险 |

---

*（本文档为增量架构设计；功能口径以《大屏控制操作逻辑.md》为准，鉴权与 HTTP 语义以本工程 JWT Bearer 口径为准。与 `docs/06-architecture-port.md` 不冲突的约定继续有效。）*
