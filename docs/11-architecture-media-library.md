# 11 · 统一「媒体库」增量架构设计与任务分解

> 文档类型：增量架构设计（只描述本轮变更）
> 版本：v1.0
> 作者：高见远（架构师）
> 上游输入：`docs/09-prd-media-library.md`（产品经理 · 许清楚，27 项能力 / 3 新接口 / 1 DDL）
> 参考实现（只读）：主仓库 `frontend/admin/js/admin.js` `V3.13 · 媒体库` 段
> 落点：后端 `ImageController`/`AdminController`/`ImageService` + 前端 `web/src/components/admin/MediaLibraryTab.tsx`（三子 Tab）
> 约束：中文 · 零新增 npm/Maven 依赖 · 21 项 C 端契约不得破坏 · `/admin` 现有能力不减少
> 状态：待工程师实现

---

# Part A · 系统设计

## 1. 实现思路

### 1.1 需求难点分析

| 难点 | 分析 | 决策 |
| --- | --- | --- |
| **D1 存储路线** | 图片在 `image`（longblob），音视频在 `media`（落盘）。物理合表（路线 B）需 BLOB 迁移 + 兼容层，风险高；用户诉求是「一个库 + 三个选项 + 库内操作」，是**界面与操作统一**，非物理合表 | **路线 A（UI 聚合）**：UI 汇聚三处，存储不动，仅给 `image` 补 `group_name`/`tags` 与 `media` 同构（PRD §3 已论证，本文确认） |
| **D2 图片缺元信息列** | `image` 表无 `group_name`/`tags`；`ImageService` 无 `updateMeta`/`rename` | DDL 幂等补列 + Domain/DTO 扩展 + Service 补两个方法 |
| **D3 新写接口路径** | PRD 字面给 `/image/meta`、`/media/meta`、`/image/rename`。但 **`/media/meta` 已被公开 `GET` 占用**，而 `JwtAuthFilter` 是**按路径（不分方法）**匹配 ADMIN 的（`ADMIN_PATHS` 用 `AntPathMatcher`）。若把 `/media/meta` 加进 ADMIN，公开 `GET /media/meta` 会被连带要求 ADMIN → **破坏契约** | **新写接口统一挂 `/admin/api/**`**（已由 `/admin/api/**` 规则自动 ADMIN 保护）：`POST /admin/api/image/meta`、`POST /admin/api/image/rename`、`POST /admin/api/media/meta`。零 `JwtAuthFilter` 改动，且与既有 admin 图片写接口同族（见 §1.4 裁决） |
| **D4 筛选位置** | 婚礼量级几百条 | **前端筛选**（点击即时，与参考实现一致）。图片走分页端点取大 `pageSize`（如 500），媒体走全量 `/media/list` |
| **D5 分组/标签治理** | 是否需要注册表 | **不建表**：自由文本，池由当前库全量数据聚合派生（首次输入即创建，无人使用即消失），与参考实现一致 |
| **D6 批量操作** | 是否新增批量端点 | **不新增**：前端循环调用既有单条接口；「设大屏可用」复用既有 `image/screen-batch`、`media/screen-batch`（量小、失败定位清晰） |
| **D7 下载** | raw 接口是公开读的；`<a href>` 无法可靠设定下载文件名 | `fetch → Blob → objectURL → <a download>`（复用 `adminApi.ts` 既有 `triggerDownload`）。批量 = 依次触发多个下载（**不打包 zip**，零新增依赖） |
| **D8 Tab 收敛** | 「曲库」「图片墙」与新媒体库重叠 | 按 PRD §5 默认：移除两个旧 Tab，合并进「媒体库」→ Tab 10→9（**待主理人确认 Q5**） |
| **D9 图片与媒体的「名」不对称** | `media` 有 `name`（展示名）+`filename`；`image` 只有 `filename` | 本轮图片「改名」= 改 `filename`（与 PRD Q10 默认一致）；是否给 `image` 加 `name` 列列入待明确 |

### 1.2 框架与库（零新增）

| 层 | 选型 | 说明 |
| --- | --- | --- |
| 后端 | Spring Boot 3.1.0 + MyBatis-Plus 3.5.3.1（既有） | 复用 `Wrappers.lambdaUpdate/ lambdaQuery`；不引入新依赖 |
| 前端 | Next.js 14 App Router + React + Tailwind（既有） | 复用既有 `Modal`/`ConfirmDialog`/`ListStates`/`Toast`/`useToast`；**不引入** swiper / 虚拟滚动等 |
| 组件模式 | 容器/展示分离 + 纯函数内核 | 列表内核（筛选/池/派生）抽为**纯函数模块**，三子 Tab 与挑选弹窗共用，避免筛选逻辑漂移 |

### 1.3 三个新接口契约（本文核心交付 ①）

> 鉴权：`Authorization: Bearer <adminToken>`（ADMIN）。统一响应体 `ResEntity{code,msg,data}`，成功码 **200**。未带 Token → HTTP 401；USER Token → HTTP 403（由 `JwtAuthFilter` 的 `/admin/api/**` 规则拦截）。

#### 契约 C-1 · `POST /admin/api/image/meta` — 改图片分组/标签/大屏可用

| 项 | 内容 |
| --- | --- |
| 路径 | `POST /admin/api/image/meta` |
| 鉴权 | ADMIN |
| 入参（form/query） | `id`(Integer, 必填)、`groupName`(String, 选填)、`tags`(String, 选填)、`screenEnabled`(Boolean, 选填) |
| 语义 | **省略 = 这项不动；空串 = 清空**（`groupName`/`tags`）；`screenEnabled` 缺省则不触碰 |
| 出参 | `ResEntity<ImageMetaDto>`（返回更新后的元信息） |
| 成功 | `{code:200, msg:"已更新", data:{...ImageMetaDto}}` |
| 失败 | `id` 不存在 → `{code:-1, msg:"图片不存在"}` |
| 落库 | `ImageService.updateMeta(id, groupName, tags, screenEnabled)`（新增，只 set 点名列，绝不回写 `file_data`） |

#### 契约 C-2 · `POST /admin/api/image/rename` — 改图片文件名

| 项 | 内容 |
| --- | --- |
| 路径 | `POST /admin/api/image/rename` |
| 鉴权 | ADMIN |
| 入参 | `id`(Integer, 必填)、`filename`(String, 必填, 非空) |
| 出参 | `ResEntity<ImageMetaDto>` |
| 成功 | `{code:200, msg:"已改名", data:{...}}` |
| 失败 | `filename` 空 → `{code:-1, msg:"文件名不能为空"}`；`id` 不存在 → `{code:-1, msg:"图片不存在"}` |
| 落库 | `ImageService.rename(id, filename)`（新增） |
| 注意 | 只改**展示文件名**；`/image/raw/{id}` 地址不变（引用它的照片槽位不受影响） |

#### 契约 C-3 · `POST /admin/api/media/meta` — 改媒体分组/标签/大屏可用

| 项 | 内容 |
| --- | --- |
| 路径 | `POST /admin/api/media/meta` |
| 鉴权 | ADMIN |
| 入参 | `id`(Integer, 必填)、`groupName`(String, 选填)、`tags`(String, 选填)、`screenEnabled`(Boolean, 选填) |
| 语义 | 同 C-1（省略=不动，空串=清空） |
| 出参 | `ResEntity<MediaMetaDto>` |
| 成功 | `{code:200, msg:"已更新", data:{...MediaMetaDto}}` |
| 失败 | `id` 不存在 → `{code:-1, msg:"资源不存在"}` |
| 落库 | **`MediaService.updateMeta(id, groupName, tags, screenEnabled)` 已存在**，Controller 直接调用 + `toMeta(getById(id))` 回参 |

#### 1.3.1 与既有端点的关系（不新增、不破坏）

| 既有端点 | 处置 |
| --- | --- |
| `POST /media/rename`（改展示名） | **保持不变**（媒体有 `name`+`filename` 双名） |
| `GET /media/meta?id=`（公开读） | **保持不变**（C 端/大屏按 url 精确引用） |
| `GET /admin/api/image/list?page=&size=` | **保持不变**，仅 `ImageMetaDto` 增 `groupName`/`tags` 两个字段（加法，非破坏） |
| `POST /admin/api/image/screen-batch`、`POST /media/screen-batch` | **保持不变**，媒体库批量「设大屏可用」复用 |
| `POST /admin/api/image/upload`、`POST /media/upload`、`POST /admin/api/image/delete`、`POST /media/delete` | **保持不变**，媒体库上传/删除复用 |

> **路径裁决说明（重要）**：PRD 的 B2/B3/B7 写的是 `/image/meta`、`/media/meta`、`/image/rename`。本文**改挂 `/admin/api/` 前缀**，原因是 **D3**（`/media/meta` 公开 GET 冲突 + `/admin/api/**` 已自动 ADMIN）。三接口的**入参名、语义、响应形状**完全按 PRD，仅前缀调整。此偏离已登记为待明确 **Q1** 供主理人确认；若不采纳，回退方案见 §5。

### 1.4 `image` 表幂等 DDL（本文核心交付 ②）

新增两列（与 `media` 表同构同名同义）：

```sql
`group_name` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT '' COMMENT '分组（空串=未分组）',
`tags`       varchar(500) CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci NULL DEFAULT '' COMMENT '标签（逗号分隔）',
```

**① 新库（`wedding_show.sql` 的 `image` CREATE TABLE，随建表直接带出）**

```sql
CREATE TABLE `image`  (
  `id` int(0) NOT NULL AUTO_INCREMENT,
  `filename` varchar(255) ... NOT NULL,
  `file_type` varchar(100) ... NOT NULL,
  `file_size` bigint(0) NOT NULL,
  `file_data` longblob NOT NULL,
  `screen_enabled` tinyint(1) NULL DEFAULT 0 COMMENT '是否进大屏照片墙轮播',
  `group_name` varchar(255) ... NULL DEFAULT '' COMMENT '分组（空串=未分组）',   -- 本轮新增
  `tags` varchar(500) ... NULL DEFAULT '' COMMENT '标签（逗号分隔）',           -- 本轮新增
  PRIMARY KEY (`id`) USING BTREE
) ENGINE = InnoDB ...;
```

**② 老库（MySQL 8，`wedding_show.sql` 尾部新增幂等迁移块）**

> ⚠️ **MySQL 8 不支持 `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`**（那是 MariaDB 语法）。沿用既有 `image.screen_enabled` 的 **information_schema 保护 + 动态 SQL** 模式，检查 `group_name` 是否存在，不存在则一次 `ADD` 两列。

```sql
-- 老库幂等迁移：image.group_name / image.tags（本轮新增）
SET @col_exists := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'image' AND COLUMN_NAME = 'group_name'
);
SET @ddl := IF(@col_exists = 0,
  'ALTER TABLE `image` ADD COLUMN `group_name` varchar(255) NULL DEFAULT '''' COMMENT ''分组（空串=未分组）'', ADD COLUMN `tags` varchar(500) NULL DEFAULT '''' COMMENT ''标签（逗号分隔）''',
  'SELECT 1');
PREPARE stmt FROM @ddl;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
```

**③ H2（`server/weddingServer/src/test/resources/schema-h2.sql`）**

H2 **支持** `ADD COLUMN IF NOT EXISTS`；在 `image` 建表语句加两列，并在文件尾部追加兜底（供老 H2 文件）： 

```sql
-- 建表内新增两列（新库直接带出）
`group_name` VARCHAR(255) DEFAULT '',
`tags` VARCHAR(500) DEFAULT '',

-- 尾部兜底（H2 支持 IF NOT EXISTS）
ALTER TABLE `image` ADD COLUMN IF NOT EXISTS `group_name` VARCHAR(255) DEFAULT '';
ALTER TABLE `image` ADD COLUMN IF NOT EXISTS `tags` VARCHAR(500) DEFAULT '';
```

**幂等性验收**：`schema-h2.sql` 连跑两次不报错；`wedding_show.sql` 在已含两列的库上重跑不报错（动态 SQL 走 `SELECT 1`）。

---

## 2. 文件清单

> `[改]` = 修改既有文件；`[新]` = 新建。所有路径相对仓库根。

### 2.1 后端

| 文件 | 动作 | 说明 |
| --- | --- | --- |
| `wedding_show.sql` | `[改]` | `image` CREATE 增两列 + 尾部 info_schema 动态 SQL 迁移块 |
| `server/weddingServer/src/test/resources/schema-h2.sql` | `[改]` | `image` CREATE 增两列 + 尾部 `ADD COLUMN IF NOT EXISTS` 兜底 |
| `…/domain/Image.java` | `[改]` | 增 `groupName`(=`group_name`)、`tags` 字段 + `COL_GROUP_NAME`/`COL_TAGS` 常量 |
| `…/dto/ImageMetaDto.java` | `[改]` | 增 `groupName`、`tags` 字段（与 `MediaMetaDto` 对齐） |
| `…/service/ImageService.java` | `[改]` | 增 `updateMeta(id, groupName, tags, screenEnabled)`、`rename(id, filename)`；`getImages()` 列表接口保留 |
| `…/service/AdminQueryService.java` | `[改]` | `imagePage` 的 `select(...)` 增 `groupName`/`tags`，DTO 映射增两字段 |
| `…/controller/AdminController.java` | `[改]` | 增 3 端点：`/image/meta`、`/image/rename`、`/media/meta`；`@Autowired MediaService mediaService;` |
| `…/service/MediaService.java` | 不动 | `updateMeta` 已存在，复用 |
| `…/security/JwtAuthFilter.java` | **不动** | 新接口挂 `/admin/api/**`，已被 ADMIN 规则覆盖 |
| `…/test/…/controller/MediaLibraryControllerTest.java` | `[新]` | 3 端点鉴权/语义/幂等测试 |

### 2.2 前端

| 文件 | 动作 | 说明 |
| --- | --- | --- |
| `web/src/types/models.ts` | `[改]` | `ImageMetaDto` 增 `groupName`/`tags` |
| `web/src/lib/adminApi.ts` | `[改]` | 增 `updateImageMeta`/`renameImage`/`updateMediaMeta`/`downloadImage`/`downloadMedia` |
| `web/src/components/admin/MediaLibraryTab.tsx` | `[新]` | 媒体库壳：三子 Tab + 工具栏 + 批量条 |
| `web/src/components/admin/media-lib/mediaLibraryFilter.ts` | `[新]` | **纯函数内核**：筛选（关键词/分组/标签多命中）、分组池/标签池派生、选择集维护 |
| `web/src/components/admin/media-lib/mediaLibraryTypes.ts` | `[新]` | 前端类型：`MediaKind`、`MediaRow`（统一行视图）、`MediaFilters`、编辑/批量 payload |
| `web/src/components/admin/media-lib/useMediaLibrary.ts` | `[新]` | 状态自包含 hook：按 kind 加载、上传、增删改、选择集、池、筛选，供三子 Tab 共用 |
| `web/src/components/admin/media-lib/MediaLibraryToolbar.tsx` | `[新]` | 上传/新建分组/新建标签/批量管理/搜索 + 分组下拉 + 标签 chips |
| `web/src/components/admin/media-lib/MediaBatchBar.tsx` | `[新]` | 批量操作条（下载/删除/设分组/设标签/设大屏可用） |
| `web/src/components/admin/media-lib/MediaEditModal.tsx` | `[新]` | 单条编辑（名/分组/标签） |
| `web/src/components/admin/media-lib/MediaBatchModal.tsx` | `[新]` | 批量设置（分组/标签[追加\|覆盖]/大屏可用三态） |
| `web/src/components/admin/media-lib/MediaGroupInput.tsx` | `[新]` | 分组**下拉选择**（`<select>`：未分组 / 已有分组 / ＋新建分组…） |
| `web/src/components/admin/media-lib/MediaTagInput.tsx` | `[新]` | 标签**下拉添加**（已选 chips + `<select>` 选一项即加 + ＋新建标签…） |
| `web/src/components/admin/media-lib/MusicLibraryPane.tsx` | `[新]` | 音乐子 Tab（行列表 + 试听） |
| `web/src/components/admin/media-lib/ImageLibraryPane.tsx` | `[新]` | 图片子 Tab（网格 + 预览） |
| `web/src/components/admin/media-lib/VideoLibraryPane.tsx` | `[新]` | 视频子 Tab（网格 + 首帧预览，缩略走公共 `admin/VideoThumb`） |
| `web/src/components/admin/AdminShell.tsx` | `[改]` | Tab 注册：移除 `images`/`media`，增 `mediaLibrary`（**待确认 Q5**） |
| `web/src/components/admin/screen/MediaPickerModal.tsx` | `[改]` | 复用 `mediaLibraryFilter` 内核，去掉重复筛选逻辑 + 支持分组/标签筛选 |
| `web/src/components/admin/MediaTab.tsx` / `ImagesTab.tsx` | 删除或降级为快捷入口 | 能力并入媒体库（**待确认 Q5**） |

---

## 3. 数据结构与接口（本文核心交付 ③ · 组件结构）

### 3.1 类图（后端领域/服务/控制器 + 前端媒体库组件）

```mermaid
classDiagram
    class Image {
        +Integer id
        +String filename
        +String fileType
        +Long fileSize
        +byte[] fileData
        +Boolean screenEnabled
        +String groupName   %% 新增
        +String tags        %% 新增
        +COL_GROUP_NAME
        +COL_TAGS
    }
    class Media {
        +Integer id
        +String name
        +String filename
        +String fileType
        +Long fileSize
        +String mediaKind
        +String groupName
        +String tags
        +Boolean screenEnabled
        +Long durationMs
        +Date createDate
    }
    class ImageMetaDto {
        +Integer id
        +String filename
        +String fileType
        +Long fileSize
        +String url
        +Boolean screenEnabled
        +String groupName   %% 新增
        +String tags        %% 新增
    }
    class MediaMetaDto {
        +Integer id
        +String name
        +String filename
        +String fileType
        +Long fileSize
        +String mediaKind
        +String url
        +String groupName
        +String tags
        +Boolean screenEnabled
        +Long durationMs
    }
    class ImageService {
        +saveImage(file)
        +getImage(id)
        +getImages()
        +setScreenEnabled(ids, enabled)
        +updateMeta(id, groupName, tags, screenEnabled)  %% 新增
        +rename(id, filename)                            %% 新增
    }
    class MediaService {
        +listMeta(kind, screenOnly)
        +toMeta(media)
        +rename(id, name)
        +updateMeta(id, groupName, tags, screenEnabled)
        +setScreenEnabled(ids, enabled)
        +saveAudio(...)
    }
    class AdminQueryService {
        +imagePage(page, size)
    }
    class AdminController {
        +imageList(page, size)
        +imageUpload(file)
        +imageDelete(id)
        +imageScreenBatch(ids, enabled)
        +imageMeta(id, groupName, tags, screenEnabled)    %% 新增 C-1
        +imageRename(id, filename)                         %% 新增 C-2
        +mediaMeta(id, groupName, tags, screenEnabled)    %% 新增 C-3
    }

    ImageMetaDto --> Image : 映射
    MediaMetaDto --> Media : 映射
    ImageService --> Image : 持久化
    MediaService --> Media : 持久化
    AdminQueryService --> ImageService : 分页
    AdminController --> ImageService
    AdminController --> MediaService
    AdminController --> AdminQueryService

    %% ---------- 前端 ----------
    class MediaLibraryTab {
        +kind: audio|image|video
        +filters: MediaFilters
        +selection: Set~number~
        +batchMode: boolean
    }
    class useMediaLibrary {
        +rows: MediaRow[]
        +pool: {groups, tags}
        +load(kind)
        +upload(files)
        +saveOne(id, payload)
        +saveBatch(ids, payload)
        +removeOne(id)
        +removeBatch(ids)
    }
    class mediaLibraryFilter {
        <<pure>>
        +filterRows(rows, filters)
        +derivePools(rows)
        +toggleSelection(set, id)
        +pruneSelection(set, rows)
    }
    class MediaEditModal
    class MediaBatchModal
    class MediaGroupInput
    class MediaTagInput
    class MusicLibraryPane
    class ImageLibraryPane
    class VideoLibraryPane
    class MediaPickerModal {
        +kind
        +reuse kernel
    }

    MediaLibraryTab --> useMediaLibrary
    MediaLibraryTab --> MediaLibraryToolbar
    MediaLibraryTab --> MediaBatchBar
    MediaLibraryTab --> MusicLibraryPane
    MediaLibraryTab --> ImageLibraryPane
    MediaLibraryTab --> VideoLibraryPane
    useMediaLibrary --> mediaLibraryFilter
    MediaLibraryTab --> MediaEditModal
    MediaLibraryTab --> MediaBatchModal
    MediaEditModal --> MediaGroupInput
    MediaEditModal --> MediaTagInput
    MediaBatchModal --> MediaGroupInput
    MediaBatchModal --> MediaTagInput
    MediaPickerModal --> mediaLibraryFilter
```

### 3.2 统一行视图（前端 `MediaRow`，把三类型归一给同一内核）

| 字段 | audio | image | video | 说明 |
| --- | --- | --- | --- | --- |
| `id` | ✓ | ✓ | ✓ | |
| `kind` | `audio` | `image` | `video` | 子 Tab 归属 |
| `displayName` | `name \|\| filename` | `filename` | `name \|\| filename` | 列表主标题 |
| `filename` | ✓ | ✓ | ✓ | 副标题 |
| `groupName` | ✓ | ✓（新增） | ✓ | 分组（单选） |
| `tags: string[]` | ✓（split `,`） | ✓（新增） | ✓（split `,`） | 标签（多） |
| `screenEnabled` | ✓ | ✓ | ✓ | 大屏可用角标 |
| `url` | `/media/raw/{id}` | `/image/raw/{id}` | `/media/raw/{id}` | 直链 |
| `meta` | `durationMs` | `fileSize` | `durationMs` | 卡片副信息 |

### 3.3 前端三子 Tab 组件结构（树）

```
AdminShell（Tab: 概览 / 媒体库 / 邀请函 / 大屏控制 / 互动游戏 / 小程序）
                                    └─ MiniTab：功能开关 / 抽奖活动 / 弹幕管理 / 用户（原四个平铺入口已收进「小程序」）
└─ MediaLibraryTab                       ← 壳：管 kind / filters / selection / batchMode
   ├─ MediaLibraryToolbar                ← 上传 / 新建分组 / 新建标签 / 批量管理 / 搜索 / 分组下拉 / 标签 chips
   ├─ MediaBatchBar        (batchMode)   ← 已选 N [全选本筛选/清空] | 下载 设分组 设标签 设大屏可用 批量删除
   ├─ MusicLibraryPane     (kind=audio)  ← 行列表：试听(单实例 <audio controls>) 名 时长 分组/标签 大屏可用 操作
   ├─ ImageLibraryPane     (kind=image)  ← 网格：缩略(/image/raw) 勾选角标 分组/标签角标 悬浮⋯(预览/下载/编辑/删除) + Pager
   └─ VideoLibraryPane     (kind=video)  ← 网格：首帧(VideoThumb，不播放) 时长 分组/标签 操作（预览播放，手机不自动播）
   ├─ MediaEditModal       (单条)        ← 名 / 分组(MediaGroupInput) / 标签(MediaTagInput)
   └─ MediaBatchModal      (批量)        ← 分组(留空=不改) / 标签(追加|覆盖) / 大屏可用(设|取消|不改)

共用内核：useMediaLibrary（状态） → mediaLibraryFilter（纯函数）
复用者：admin/screen/MediaPickerModal（控制台挑选弹窗，同一内核 + 分组/标签筛选）
```

### 3.4 状态与筛选语义

- **三子 Tab 筛选互相独立**：`filters` 按 `kind` 分桶保存（`{audio, image, video}`），切换不串（验收 C8）。
- **分组池 / 标签池**：由**当前库全量**（不受筛选影响）派生（验收 C20）。
- **关键词**：匹配 `displayName / filename / groupName / tags`，不区分大小写（验收 C6）。
- **分组筛选**：单选 `全部 / <g>`；**标签筛选**：chips 多选，**需同时命中**（验收 C7）。
- **「全选」= 选中当前筛选结果**（验收 C22），非整库。
- **批量标签语义**：默认**追加**，另给「覆盖」；**批量分组** = 覆盖（单选）；**留空 = 不改**（防误抹，验收 C19/Q4）。
- **选择集**：按 `id` 记，刷新后对 `rows` 取交集剪枝（失效 id 自动剔除，验收 C24）。

---

### 3.5 宾客头像不进媒体库（`AvatarService`）

- **存储**：落盘 `./data/avatar/{uid}.bin` + `{uid}.type`（Content-Type 单独记一份 —— 微信头像
  jpg / png / webp 都有，按扩展名猜 MIME 猜错就是裂图）。直链 `/avatar/raw/{uid}`，**公开读**
  （4 份 `jwt.white-list` 已同步，漏一份就是满屏裂头像）。
- **为什么单开一份**：媒体库的语义是「婚礼方自己的照片资产」。头像混进去有两个后果 ——
  现场挑图时一屏自拍夹在婚礼照片中间（慢且容易选错）；换一次头像多一行、永不清空。
- **历史数据**：早期头像复用 `image` 表（`group_name='avatar'`）。相册类查询早就排除它，
  但媒体库分页此前自己拼构造器，没排除 ⇒「相册里看不到、媒体库里看得到」。
  现在所有「给人看的图片列表」一律从 `ImageService.queryExcludingAvatar()` 起手，
  不各拼一份（规则漂移 = 某处又漏）。历史行不主动清理：用户下次换头像时
  `WXLoginController#uploadAvatar` 顺手删掉自己那一行。
- **换头像 = 覆盖写**同一对文件（`uid` 即文件名），不堆垃圾；但直链不变，
  所以缓存只给 60 秒（给长了就是「我换了头像，别人看到的还是旧的」）。

## 4. 程序调用流程

### 4.1 加载 + 子 Tab 切换 + 前端筛选

```mermaid
sequenceDiagram
    participant Admin as 管理员
    participant Tab as MediaLibraryTab
    participant Hook as useMediaLibrary
    participant API as adminApi.ts
    participant BE as AdminController/MediaController

    Admin->>Tab: 打开「媒体库」/ 切换子 Tab
    Tab->>Hook: setKind(audio|image|video)
    Hook->>API: getMediaList(kind) 或 getImagePage(1, 500)
    API->>BE: GET /media/list?kind=  |  GET /admin/api/image/list?page=1&size=500
    BE-->>API: ResEntity<MediaMetaDto[]> | PageResultDto<ImageMetaDto>
    API-->>Hook: rows（归一为 MediaRow[]）
    Hook->>Hook: derivePools(rows) → {groups, tags}
    Hook-->>Tab: rows + pool + selection
    Admin->>Tab: 输入关键词 / 选分组 / 点标签 chips
    Tab->>Hook: setFilters({keyword, group, tags})
    Hook->>Hook: filterRows(rows, filters)  ← 纯函数，前端即时
    Hook-->>Tab: 过滤后的可见行
    Admin->>Tab: 点「全选」→ toggleSelection(可见行)
```

### 4.2 编辑单条（改名 / 改分组 / 改标签）

```mermaid
sequenceDiagram
    participant Admin as 管理员
    participant Tab as MediaLibraryTab
    participant Modal as MediaEditModal
    participant API as adminApi.ts
    participant ImgSvc as ImageService
    participant MedSvc as MediaService

    Admin->>Tab: 某行「编辑」
    Tab->>Modal: open(row)
    Admin->>Modal: 改名 / 选分组 / 加标签 → 保存
    alt kind = image
        Modal->>API: updateImageMeta(id, {groupName,tags,screenEnabled})  [C-1]
        API->>ImgSvc: POST /admin/api/image/meta
        opt 同时改了文件名
            Modal->>API: renameImage(id, filename)                      [C-2]
            API->>ImgSvc: POST /admin/api/image/rename
        end
    else kind = audio | video
        Modal->>API: updateMediaMeta(id, {groupName,tags,screenEnabled}) [C-3]
        API->>MedSvc: POST /admin/api/media/meta
    end
    API-->>Modal: ResEntity<*MetaDto>
    Modal->>Tab: 关闭 + 局部刷新该行（或整表 reload）
    Tab->>Tab: derivePools(rows) 重建池（新分组/标签即时入池）
```

### 4.3 批量操作（多选 → 批量下载 / 删除 / 设分组 / 设标签 / 设大屏可用）

```mermaid
sequenceDiagram
    participant Admin as 管理员
    participant Bar as MediaBatchBar
    participant Modal as MediaBatchModal
    participant Hook as useMediaLibrary
    participant API as adminApi.ts

    Admin->>Bar: 进入批量模式 → 勾选若干 → 点「设标签」(追加)
    Bar->>Modal: open(selectedIds)
    Admin->>Modal: 选分组 / 填标签 / 大屏可用三态 → 应用
    Modal->>Hook: saveBatch(ids, {groupName?, tags?, tagsMode: append|replace, screenEnabled?})
    loop 每条 id（循环单条接口，失败可定位）
        Hook->>API: updateMediaMeta / updateImageMeta
    end
    Hook->>API: setMediaScreenBatch(ids,enabled) 或 setImageScreenBatch(ids,enabled)
    Note over Hook,API: 「留空=不改」的字段前端不下发，避免误抹
    Hook->>Hook: reload + pruneSelection

    Admin->>Bar: 点「批量下载」
    loop 每条选中项
        Hook->>API: downloadMedia(url,name) / downloadImage(url,name)
        Note over API: fetch → Blob → objectURL → <a download>（不打包 zip）
    end

    Admin->>Bar: 点「批量删除」→ 二次确认（显示数量）
    loop 每条 id
        Hook->>API: deleteMedia(id) / deleteImage(id)
    end
    Hook->>Hook: reload + pruneSelection（剔除已删 id，验收 C16/C24）
```

### 4.4 图库挑选弹窗（控制台复用内核）

```mermaid
sequenceDiagram
    participant Ctrl as 控制台卡片
    participant Picker as MediaPickerModal
    participant Kernel as mediaLibraryFilter
    participant API as adminApi.ts

    Ctrl->>Picker: open(kind, selectedIds)
    Picker->>API: getMediaList(kind) / getImagePage(1,200)
    API-->>Picker: rows
    Picker->>Kernel: filterRows(rows, {keyword, group, tags})
    Kernel-->>Picker: 过滤后可见项（含分组/标签筛选）
    Picker-->>Ctrl: onConfirm({ids} | {items})
    Note over Picker: 与媒体库 Tab 共用同一筛选/池内核，杜绝两套逻辑漂移
```

---

## 5. 待明确（Architect open questions）

| # | 问题 | 本文暂定 | 备选 / 影响 |
| --- | --- | --- | --- |
| **Q1** | 3 新接口路径：`/admin/api/*` 还是 PRD 字面 `/image/meta`、`/media/meta`、`/image/rename`？ | **`/admin/api/image/meta`、`/admin/api/image/rename`、`/admin/api/media/meta`**（避开 `/media/meta` 公开 GET 的路径冲突 + 零 Filter 改动） | 若坚持 PRD 字面路径：媒体 meta 须改名（如 `/media/meta-save`，因 `/media/meta` 被公开 GET 占用），并在 `ADMIN_PATHS` 增 `/image/rename`；**请主理人裁决** |
| **Q2** | 图片是否新增 `name`（展示名）列，与 `media` 对称？ | 本轮**不加**：图片「改名」改 `filename`（PRD Q10 默认） | 若加列需再补 1 列 DDL + DTO + 改名改 `name`，工作量 +1 |
| **Q3** | 「新建分组/标签」是否支持「创建并立即应用于选中项」？ | **两步都支持**（仅入池 + 创建并应用），与 PRD Q3 一致 | 无 |
| **Q4** | 旧「曲库」「图片墙」Tab 删除还是保留为快捷入口？ | 按 PRD §5 默认**删除合并**，Tab 10→9 | 若保留快捷入口 = 两个按钮跳到媒体库对应子 Tab；**请主理人裁决** |
| **Q5** | 批量下载是否允许浏览器多文件下载？ | **允许**（依次触发，不打包 zip） | 浏览器可能弹「允许多文件下载」；如需单包，另立 zip 专项（违背零依赖） |
| **Q6** | 图片库一次性取全量（`size` 上限）取多少？ | 500（婚礼量级足够） | 单库 >500 张时补后端 `keyword/group/tag` 参数（PRD Q7 触发条件 >2000 条） |
| **Q7** | 删除「正在被大屏/邀请函使用」的资源是否硬拦截？ | **不硬拦**，仅二次确认提示风险（与既有 `MediaTab` 一致） | 若需硬拦，后端加引用检查（增复杂度） |

---

# Part B · 任务分解

## 6. 所需第三方依赖包

```
无新增（后端 Maven / 前端 npm 均为 0）
- 后端：Spring Boot 3.1.0、MyBatis-Plus 3.5.3.1（既有，仅用 lambdaUpdate/lambdaQuery）
- 前端：Next.js 14 + React + Tailwind（既有）；复用 Modal/ConfirmDialog/ListStates/Toast/useToast
- 明确不引入：swiper、react-virtual、jszip、file-saver、任何 tag/select 组件库
```

## 7. 任务清单（按依赖排序，5 个任务）

> 硬约束：≤5 个任务；每个任务 ≥3 个相关文件；按功能模块分组、不按单文件拆。
> 说明：本任务为**增量**（非全新项目），"项目基础设施"一级不存在，故第一个任务取**后端数据与接口地基**。

### T01 · 后端元信息能力（DDL + Domain/DTO + 3 接口）

- **源文件**：`wedding_show.sql`、`server/…/test/resources/schema-h2.sql`、`…/domain/Image.java`、`…/dto/ImageMetaDto.java`、`…/service/ImageService.java`、`…/service/AdminQueryService.java`、`…/controller/AdminController.java`、`…/test/…/MediaLibraryControllerTest.java`
- **内容**：
  1. `image` 表幂等补 `group_name`/`tags`（生产 info_schema 动态 SQL + H2 `IF NOT EXISTS`）；
  2. `Image` 加两字段 + 常量；`ImageMetaDto` 加两字段；
  3. `ImageService.updateMeta(id,groupName,tags,screenEnabled)`、`ImageService.rename(id,filename)`；
  4. `AdminQueryService.imagePage` 选取/映射新列；
  5. `AdminController` 增 3 端点（`/image/meta`、`/image/rename`、`/media/meta`）+ 注入 `MediaService`；
  6. 新增 `MediaLibraryControllerTest`（鉴权 401/403、省略=不动、空串=清空、改名、DDL 幂等）。
- **依赖**：无
- **优先级**：P0

### T02 · 前端数据层（类型 + api + 纯函数内核）

- **源文件**：`web/src/types/models.ts`、`web/src/lib/adminApi.ts`、`web/src/components/admin/media-lib/mediaLibraryFilter.ts`、`web/src/components/admin/media-lib/mediaLibraryTypes.ts`
- **内容**：
  1. `ImageMetaDto` 补 `groupName`/`tags`；
  2. `adminApi`：`updateImageMeta`/`renameImage`/`updateMediaMeta` + `downloadImage`/`downloadMedia`（复用 `triggerDownload`）；复用既有 `getImagePage`/`getMediaList`/`upload*`/`delete*`/`set*ScreenBatch`；
  3. `mediaLibraryFilter.ts` 纯函数：`filterRows`/`derivePools`/`toggleSelection`/`pruneSelection`；
  4. `mediaLibraryTypes.ts`：`MediaKind`/`MediaRow`/`MediaFilters`/编辑与批量 payload。
- **依赖**：T01（类型/接口对齐）
- **优先级**：P0

### T03 · 媒体库壳 + 三子 Tab 基础能力（上传/列表/搜索/筛选/下载/预览/删除/试听）

- **源文件**：`MediaLibraryTab.tsx`、`media-lib/useMediaLibrary.ts`、`media-lib/MediaLibraryToolbar.tsx`、`media-lib/MusicLibraryPane.tsx`、`media-lib/ImageLibraryPane.tsx`、`media-lib/VideoLibraryPane.tsx`、`AdminShell.tsx`
- **内容**：
  1. 三子 Tab + 工具栏（上传[单/多选/串行]/搜索/分组下拉/标签 chips/新建分组/新建标签/批量管理入口）；
  2. 各 Pane 展示与类型专属能力：音乐=试听、图片=放大预览、视频=首帧预览（`admin/VideoThumb`：seek 取帧、任何设备都不播）；
  3. 单条下载 + 单条删除（二次确认）；
  4. `AdminShell` 注册「媒体库」Tab（移除 `images`/`media`，**依赖 Q4 确认**）。
- **依赖**：T02
- **优先级**：P0

### T04 · 整理与批量能力（分组/标签创建设置 + 多选批量操作）

- **源文件**：`media-lib/MediaGroupInput.tsx`、`media-lib/MediaTagInput.tsx`、`media-lib/MediaEditModal.tsx`、`media-lib/MediaBatchModal.tsx`、`media-lib/MediaBatchBar.tsx`
- **内容**：
  1. 可创建的分组（单选）/标签（多，逗号分隔新建）输入组件；
  2. 单条编辑弹窗（名/分组/标签一处改完）；
  3. 批量设置弹窗（分组留空=不改；标签追加|覆盖；大屏可用 设/取消/不改）；
  4. 批量操作条（全选本筛选/清空/下载/设分组/设标签/设大屏可用/批量删除+二次确认）。
- **依赖**：T03
- **优先级**：P0（部分 P1）

### T05 · 集成与回归（挑选弹窗复用内核 + 契约回归 + 构建）

- **源文件**：`admin/screen/MediaPickerModal.tsx`、`AdminShell.tsx`（收尾确认）、删除/降级 `MediaTab.tsx`、`ImagesTab.tsx`、`docs/11` 附验证清单
- **内容**：
  1. `MediaPickerModal` 改用 `mediaLibraryFilter` 内核 + 支持分组/标签筛选（与控制台数据实时一致）；
  2. 移除/降级旧「曲库」「图片墙」Tab（能力已并入）；
  3. `npx tsc --noEmit` + `next build`（0 error）+ `mvn -q test`；
  4. 21 项 C 端契约回归脚本走查（`/image/list`、`/image/raw/{id}`、`/image/upload`、`/media/list`、`/media/raw/{id}`、`GET /media/meta` 行为不变）。
- **依赖**：T04
- **优先级**：P0

## 8. 共享知识（跨任务约定）

```
- 统一响应体 {code,msg,data}，成功码 200；业务负码不抛异常，由前端读 code 判断
- 鉴权：新写接口全部挂 /admin/api/**（自动 ADMIN 保护）；未带 Token→HTTP 401，USER Token→HTTP 403
- 「省略=不动，空串=清空」是 meta 接口的铁律（groupName/tags）；screenEnabled 缺省不触碰
- 只 set 点名列，绝不整实体回写（image 的 file_data 是整图 BLOB，回写=内存灾难）
- image 与 media 的元信息列同名同义（group_name/tags），为将来合表留平滑路径
- 分组/标签为自由文本，无注册表；池由当前库全量数据派生（derivePools）
- 「全选」= 当前筛选结果；选择集按 id 记，刷新后取交集剪枝
- 前端筛选（婚礼量级）；图片一次取 size=500，媒体全量
- 下载一律 fetch→Blob→objectURL→<a download>，禁止裸 <a href>；批量不打包 zip
- 图片「改名」= 改 filename（image 无 name 列）；媒体「改名」= 改 name（既有 /media/rename）
- 大屏可用标记：image 用 /admin/api/image/screen-batch，media 用 /media/screen-batch
- 回归红线：21 项 C 端契约不得变；/admin 现有能力不减少；零新增依赖
```

## 9. 任务依赖图

```mermaid
graph TD
    T01[T01 后端元信息能力<br/>DDL + Domain/DTO + 3 接口] --> T02[T02 前端数据层<br/>类型 + api + 纯函数内核]
    T02 --> T03[T03 媒体库壳 + 三子 Tab<br/>上传/列表/筛选/下载/删除]
    T03 --> T04[T04 整理与批量<br/>分组/标签 + 多选批量]
    T04 --> T05[T05 集成与回归<br/>挑选弹窗复用 + 契约回归 + 构建]
```

## 10. 验证方式（本文核心交付 ④）

### 10.1 后端自动化

| 手段 | 覆盖 | 命令 |
| --- | --- | --- |
| 单测 `MediaLibraryControllerTest` | C-1/C-2/C-3 鉴权（401 无 Token / 403 USER Token）、省略=不动、空串=清空、改名、`id` 不存在报错 | `mvn -q -Dtest=MediaLibraryControllerTest test` |
| DDL 幂等 | `schema-h2.sql` 连跑两次不报错；`wedding_show.sql` 重跑走 `SELECT 1` | 见 10.3 |
| 既有回归 | `AdminControllerTest`、`MediaControllerTest` 全绿 | `mvn -q test` |

### 10.2 前端验收（对应 PRD SC-M1~M6）

| 编号 | 验收 | 方式 |
| --- | --- | --- |
| SC-M1 | 三个子 Tab 各自只出本类型 | 上传 1 mp3 → 仅音乐 Tab 可见（交叉核对 C25） |
| SC-M2 | 上传/下载/查找/改名/改分组标签/删除（含批量二次确认） | 手工走查 |
| SC-M3 | 创建分组/标签（首次输入即入池）；分组单选、标签多命中筛选 | 手工走查 C17/C18/C19/C20 |
| SC-M4 | 多选批量（下载/删除/改分组/改标签/设大屏可用）；全选=当前筛选 | 手工走查 C21~C24 |
| SC-M5 | 全管理接口 ADMIN JWT；21 项 C 端契约回归 | `curl` 契约脚本 + QA |
| SC-M6 | `next build` 0 error；`package.json` 无新增依赖 | `next build` + `git diff package.json` |

### 10.3 关键命令

```bash
# 前端类型与构建
cd web && npx tsc --noEmit && npm run build

# 后端测试
cd server/weddingServer && mvn -q test

# DDL 幂等（H2 演示库）
# 以 --spring.sql.init.mode=always 启动两次，第二次不报错即通过

# 契约回归（示例）
curl -s "$API/image/list"                      # 公开读，行为不变
curl -s "$API/image/raw/1" -o /dev/null -w '%{http_code}\n'
curl -s "$API/media/list?kind=audio"           # 公开读，行为不变
curl -s "$API/media/meta?id=1"                  # 公开 GET，行为不变
curl -s -H "Authorization: Bearer $USER_TOKEN" -X POST "$API/admin/api/image/meta?id=1&groupName=x"  # 期望 403
curl -s -H "Authorization: Bearer $ADMIN_TOKEN" -X POST "$API/admin/api/media/meta?id=1&tags=a,b"     # 期望 200
```

### 10.4 回归红线（不得触碰）

- 后端 8899 / 前端 3000 **不得 kill**；
- 21 项 C 端契约（`/image/*`、`/media/*` 公开读/上传/删除行为）全部保持；
- `/admin` 既有 10 Tab 能力**不减少**（合并进媒体库，而非删除能力）；
- **零新增 npm / Maven 依赖**；
- 不改动 `media` 表既有列语义，不迁移 `image` 数据（路线 A）。

---

## 附：视频缩略「不会自动播放」（2026-11-08 三轮才定案）

媒体库网格与大屏控制视频卡都只该看到**一张静止的首帧**，播放是另一个显式动作。
前三轮的处理演进（前两轮在鸿蒙上都不够）：

| 轮次 | 做法 | 结果 |
| --- | --- | --- |
| 一 | `<video src=...#t=0.5>` 取首帧 | iOS 上 `#t=` 是「从这秒开始**播**」的媒体片段语义，一屏格子同时开播 |
| 二 | 去 `#t=`，`loadedmetadata` 里 `currentTime=0.1`；`autoPlay={false}`；`onPlay`/`onPlaying` 立刻 `pause()`；`onTimeUpdate` 漂移兜底 | 普通浏览器好了；**鸿蒙（ArkWeb）照样自己播**，还会带出系统播放器浮窗把操作面板盖住 |
| 三（现方案） | **页面上不留 `video`**：临时造离屏 `<video>` 拍首帧 → `toDataURL('image/jpeg')` → 立刻 `pause()` + 摘 src + `load()` + 移除容器，React 只渲染 `<img>` | 结构上不可能自动播（无 `video` 可播）；系统浮窗/控件屏蔽一并消失；首帧仍是真帧 |

实现：`web/src/components/admin/VideoThumb.tsx`（媒体库网格 + 大屏控制选片格共用）。要点：

- 离屏宿主 `position:fixed;left:-10000px;opacity:0` + `data-video-capture="1"`（验收脚本据此把它排除在「页面上的 video」之外）；
- 取帧**限流并发 2**，单段超时 8s，成功结果进模块级缓存（StrictMode 双跑 / 切页签重挂只拍一次）；
- `readyState >= 2` 且 `videoWidth === 0` ⇒ **立刻判失败**（音频文件、本机缺解码器的编码如 HEVC 永远拿不到画面，白占队列）；失败只显示 🎬 占位，**绝不回退成 `<video>`**；
- 预览弹窗（媒体库放大层 / 控制台 `MediaPreviewModal`）拆掉 `autoPlay` 属性，改成 effect 里 `play()` + `isTouchDevice()`（`lib/touchDevice.ts`，`(hover:none) and (pointer:coarse)` 为准，UA 兜底含 `OpenHarmony` / `ArkWeb`）：桌面照旧自动播、手机不播，控件（`controls`）保留可手播。

★ 不要用「render 里算 `isTouchDevice()` 再传给 `autoPlay`」：`autoPlay` 在服务端渲染时就落地，水合前浏览器已经起播。
验收 `verify-video-no-autoplay.mjs`（10 项，鸿蒙 UA + 手机视口跑一遍，再切桌面确认预览仍会自动播）。

## 2026-11-14 · 标签 / 分组：下拉选择 + 词表 + 管理弹窗

**用户诉求**：「标签和分组管理包括增删改查，文件选择标签和分组通过下拉列表选择，
并提供添加新标签和分组入口」。

### 一、选择器改成真下拉（`<select>`）

原来是 `<input list>` + `<datalist>`：候选面板各家浏览器长得不一样，有的只在输入后才出现、
有的连箭头都没有 —— 现场没人知道「点哪儿能看到已有分组」。现在：

| 组件 | 形态 | 说明 |
| --- | --- | --- |
| `MediaGroupInput` | `<select>`：未分组 / 已有分组… / **＋ 新建分组…** | 选「＋新建」就地展开输入框，确认即写词表并选中 |
| `MediaTagInput` | 已选 chips + `<select>`：**＋ 从列表选择标签…** / 未选标签… / **＋ 新建标签…** | 选一项即加一枚 chip；下拉自动回到占位项 |

★ 多标签没有用 `<select multiple>`（要按 Ctrl 点，现场不会用），而是「一次选一个」。
★ 「新建」哨兵值用 `__media_new__` 而不是 `\u0000xxx`：控制字符在 `<option value>` 里会被部分浏览器吞掉，
退化成 `value=""`（＝未分组/占位项）。

### 二、词表（D5 的补充，不是推翻）

D5 仍然是「不建表、自由文本、池由数据聚合派生」。但那条规则有个洞：**新建一个还没挂到任何
文件上的名字无处存放** —— 下拉里看不到它，「先建好再挑」这条路走不通。

补一层**本机词表** `media-lib/mediaTaxonomy.ts`（`localStorage: wedding.media.taxonomy.v1`）：
- 池 = 数据派生 ∪ 词表（`mediaLibraryFilter.mergePools`，纯函数、引用稳定）；
- 改名 / 删除**同时**改文件与词表；文件改失败时不动词表（不让两边各说各话）；
- 换台电脑只是少掉「还没被用过的名字」，已被使用的照旧从数据派生；
- 词表条目在管理弹窗里显示「0 项 · 未使用」，可随时删掉。

### 三、管理窗口 `MediaTaxonomyModal`：**只看和搜**，写操作全走独立表单

版式：下划线页签（标签 / 分组）→ 一行工具条（搜索 + 「＋ 新建X」）→ 三列表格
（名称 / 使用 / 操作）。**列表里没有任何输入框**。

| 操作 | 形态 | 标签 | 分组 |
| --- | --- | --- | --- |
| 查 | 表格内搜索 | 名称包含，不区分大小写 | 同 |
| 增 | 独立窗口 `TaxonomyCreateDialog` | 填名称 → 写词表（0 项 · 未使用），**立刻出现在选择下拉里** | 同 |
| 改 | 独立窗口 `TaxonomyRenameDialog` | 原名只读回显 + 新名称 → 逐条 patch `tags`；窗口里写明「本库有 N 项资源在用」 | 同 → patch `groupName` |
| 删 | 独立窗口 `TaxonomyDeleteDialog` | 二次确认 + 后果说明 → 逐条移除该标签 | 逐条置空 `groupName`（资源变未分组，资源本身不删） |

**为什么不做行内编辑**：行内输入会把表格变成「半表格半表单」——同一个列表里既有只读行又有
输入行，眼睛每次都要重新找位置；删除的二次确认挤在行尾还会把行撑变形、窄屏直接换两排；
「会影响多少项资源」这类后果说明，行内根本没有位置写。

作用范围刻意是**当前子 Tab 的全部行**（不是筛选后的可见行）：改名应该一次改完。
钩子新增 `applyGroupEdit(from, to)`，与 `applyTagEdit` 同一套循环。
三个弹窗都复用 `Modal`（已支持嵌套：`modalStack` 保证 Esc 只关最上层）。

### 四、工具条去掉了两个展开式面板

原来是「新建分组 / 新建标签」两个按钮 + 就地展开的输入面板（要选好资源再「创建并应用」）。
它们有两个问题：① 把工具栏撑成两块、属于**展开/折叠**布局（管理台已明令禁止）；
② 与「批量管理 → 批量设置」窗口做的是同一件事，等于两个入口。

现在工具栏只剩：**＋ 上传 · 标签 · 分组 · 批量管理 ·（图片页）治理存量超大图** + 搜索 + 分组下拉。
给资源批量设分组/加标签走「批量管理 → 批量设置」（窗口表单，两段可分别勾选）；创建/改名/删除走
「标签 · 分组」（窗口 + 独立表单）。

### 验收

`web/scripts/verify-media-taxonomy.mjs`（**33 项**，会真写库并自动还原）：
停在图片页 → 新建标签/分组（走独立窗口）→ 筛选下拉能看到新分组 → 编辑弹窗两个字段都是 `<select>`
→ 就地新建并立即选中 → 保存后按标签反查图片表确认落库 → 重开弹窗值回填 → 管理窗口条数变 1
→ 重命名 / 删除各自弹独立表单（带影响面说明）→ 改完资源同步 → 分组删除后资源变未分组。

★ 踩过的坑：子 Tab 按钮文案带 emoji，`textContent === '图片'` 匹配不到，脚本会**停在音乐页**继续跑 ——
保存写进 `media` 表、断言查 `image` 表，两条都红且看着像「保存没生效」。现在用 `includes` 匹配，
并额外断言「只有图片页才有的『治理存量超大图』按钮存在」。
