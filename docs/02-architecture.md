# WeddingShow 婚庆项目重构 · 系统架构设计与任务分解

> 文档类型：系统架构设计 + 任务分解（施工图）
> 版本：v1.0
> 作者：高见远（架构师）
> 上游输入：`docs/01-prd.md`（PRD v1.0，许清楚）
> 状态：待工程师施工

| 项目信息 | 内容 |
| --- | --- |
| Language | 中文 |
| 重构模式 | 原地重构覆盖旧代码（git worktree 干净，可回滚） |
| 目标目录 | `web/`（新单体 Next.js）、`miniprogram/`（新原生小程序）、`server/weddingServer/`（原地重构）、`docs/` |
| 移除目录 | `H5/`、`bigScreen/`、`activity-miniProgram/` |
| 接口契约 | 与 PRD 附录 A 完全一致，**不加 `/api` 前缀** |
| 数据库 | 沿用 `wedding_show.sql` 7 张表，**表结构不改** |

> ⚠️ **【已被取代 / 请以最新文档为准】** 本文件为**阶段一期（PORT-IN 移植）**的基线契约，仅作历史与基线参考。
> 以下内容**已被后续阶段取代**，请勿据此施工，以括注的最新文档为准：
>
> - **cue 环节编排端点**（`/admin/api/cue/list|save|start|stop`）→ 见 [`docs/08-architecture-screen-console.md`](08-architecture-screen-console.md)
> - **`GET /admin/api/screen/live-state`（大屏实时态快照）** → 见 [`docs/08`](08-architecture-screen-console.md)
> - **`POST /admin/api/screen/cache-sync` / `cache-clear`（缓存同步 / 清理）** → 见 [`docs/08`](08-architecture-screen-console.md)
> - **`ScreenStatusDto` 的 `photoIndex` / `cacheState` / `previews` 字段语义**（三期为真实值上报）→ 见 [`docs/08`](08-architecture-screen-console.md)
> - **统一媒体库三个 meta 接口**（`/admin/api/image/meta`、`/admin/api/image/rename`、`/admin/api/media/meta`）→ 见 [`docs/11-architecture-media-library.md`](11-architecture-media-library.md)
>
> 本文其余内容（框架选型、目录结构、数据模型、既有 API 契约、鉴权、WebSocket 基线）**仍然有效**。

---

## 0. 阅读导航

本文档是工程师的直接施工图，分为三段：

1. **第 1~11 节**：系统设计（选型、目录、数据模型、API 契约、鉴权、WebSocket、时序图）。
2. **第 12 节**：任务列表（`BE-*` / `FE-*` / `MP-*` 三条可独立交付工作流）。
3. **第 13~16 节**：依赖包清单、共享知识、实现注意事项、待明确事项。

配套文件（同目录）：
- `docs/class-diagram.mermaid`：类图（Domain / DTO / VO / 服务 / JWT 组件）。
- `docs/sequence-diagram.mermaid`：4 张关键时序图。

---

## 1. 实现方案与框架选型

### 1.1 难点分析

| # | 难点 | 应对策略 |
| --- | --- | --- |
| 1 | **两套前端技术栈割裂**（H5 原生 JS + jQuery/fullpage；bigScreen Vue3 + Swiper），请求层与类型定义无法复用 | 收敛为**单体 Next.js（App Router）**，`/invitation` 与 `/screen` 两个路由共用 `src/lib/` 与 `src/types/` |
| 2 | **明文 `openid` Header 鉴权**可被随意伪造 | 后端引入 **JWT**，身份一律从 Token 解析；彻底移除对 `openid` 请求头的依赖 |
| 3 | **明文 `admin-password` 比对**，管理端无会话 | `/manage/login` 校验密码后签发**管理 Token**（role=ADMIN，2h），管理接口全部受保护 |
| 4 | 翻页 / 打字机 / 星光动画依赖旧库（fullpage / jquery / tsparticles / swiper） | **不引入旧库**，用 CSS + React 自实现（PRD Q2）；视觉与交互等价 |
| 5 | 本机**无 MySQL**，无法跑真实后端集成测试 | 后端 test scope 引入 **H2 + MockMvc + Mockito**，核心逻辑（JWT、签名、响应封装、活动状态语义）单元/切片测试覆盖 |
| 6 | 大屏 WS 断线需现场可用 | `web/src/lib/ws.ts` 封装**5s 自动重连** + 订阅模型 + 连接状态角标 |
| 7 | Windows/Git Bash 下 npm 安装缺陷 | 明确用 PowerShell/cmd 安装与构建（见 §15） |

### 1.2 选型表

| 层 | 技术 | 版本 | 选型理由 |
| --- | --- | --- | --- |
| 前端框架 | **Next.js** | `14.x`（App Router） | 单体承载 `/invitation`+`/screen`；可静态导出或 Node 运行；首屏/H5 分享友好 |
| 前端 UI | **React** | `^18.2.0` | Next 内置；函数组件 + Hooks 自实现动画 |
| 语言 | **TypeScript** | `^5.3.x` | 类型安全；前后端共享契约类型 |
| 样式 | **Tailwind CSS** | `^3.4.x` | 原子化，避免为单页引入重型样式方案 |
| 请求层 | **原生 `fetch`** | — | 不引入 axios，最小化依赖（PRD Q2 精神） |
| 实时通信 | **原生 `WebSocket`** | — | 浏览器/大屏通用，封装重连 |
| 后端框架 | **Spring Boot** | `3.1.0` | 保持现状，降低迁移成本 |
| 后端语言 | **Java** | `17` | 保持现状 |
| ORM | **MyBatis-Plus** | `3.5.3.1` | 保持现状（驼峰↔下划线自动映射已配置） |
| 数据库 | **MySQL** | `8.x` | 保持现状（表结构不动） |
| 后端 WS | **spring-boot-starter-websocket** | 随 Boot | 保持 `/ws/weddingShow` 协议不变 |
| 鉴权 | **jjwt** | `0.12.6`（api+impl+jackson） | HS256 签发/校验；**不引入 spring-boot-starter-security**（见 §1.4） |
| 后端测试 | **H2 + spring-boot-starter-test + MockMvc + Mockito** | test scope | 无 MySQL 也能验证 |
| 小程序 | **原生微信小程序 + TypeScript** | — | 保持现状（PRD Q8） |
| 小程序 UI | **tdesign-miniprogram** | `^1.1.7` | 保持现状，避免 UI 重做 |
| 小程序时间 | **dayjs** | `^1.11.x` | 保持现状 |

### 1.3 Next.js App Router 目录约定

- 所有源码放在 `web/src/`：路由 `src/app/**`、共享层 `src/lib/**`、类型 `src/types/**`、组件 `src/components/**`、静态资源 `public/**`。
- `src/app/layout.tsx` 为根布局（`<html lang="zh-CN">`），`src/app/globals.css` 注入 Tailwind 指令。
- `/invitation` 与 `/screen` 均为**客户端组件**：各自 `page.tsx` 顶部加 `"use client"`；顶层 `export const metadata` 仅在 Server Component 可用，页面内分享配置通过 `useEffect` 调用 `lib/wx.ts` 完成，不用 metadata。
- 根 `/`（`src/app/page.tsx`）为无副作用重定向页，默认跳 `/invitation`（移动端优先）。
- 大屏 `/screen` 需要独占 16:9，`layout.tsx` 不注入全局容器 padding；各页面自行控制全屏容器。

### 1.4 后端关键决策：不用 Spring Security

**明确不使用 `spring-boot-starter-security`**。理由：Security 的自动配置（默认登录页、CSRF、`SecurityFilterChain` 默认拦截全部请求、`HttpSecurity` DSL）会带来不可控的全局行为，而本项目只需要「JWT 校验 + 可配置白名单」这一件事。

落地方式：
- 自定义 `OncePerRequestFilter` 子类 `JwtAuthFilter`，通过 `FilterRegistrationBean` 注册到 `/*`，`order` 设为较低优先级（在 CORS 之后）。
- 访问日志过滤器 `AccessLogFilter`（2026-10-24 新增，`wedding.access-log.enabled` 可关）：每个请求一行 `[access] 方法 URI 状态 耗时ms ua=...`，顺序在 JWT **之外层**（要记录鉴权短路后的 401）。静态/二进制资源（`/invite/{模板}/`、图片/媒体/头像直链、常见静态后缀）不记，防日志被图片冲爆；查询串里 `pwd/token/code/secret/key/ak` 的值打码——日志会进文件，不能变成第二个泄露面。
- 白名单通过 `JwtProp.whiteList` 配置（`List<String>`），在 Filter 内用 `AntPathMatcher` + 一条数字 id 正则匹配。
- 校验失败直接 `response.setStatus(401)` 并写出统一响应体，不进入 Controller。
- CORS 由既有 `CorsConfig`（`CorsFilter` Bean）处理，需补 `Authorization` 到 `addAllowedHeader`（当前已是 `*`，但仍显式放行并保持 `allowCredentials`）。

### 1.5 Tailwind 配置要点

- `tailwind.config.ts` 的 `content` 覆盖 `./src/**/*.{ts,tsx}`。
- 为主题色注入婚礼色板（`wedding-red #ff0000`、`wedding-pink #ffd9d9`、`bg-blue #e2ecf5`），保证与旧观感等价。
- `@font-face` 加载旧字体 `SanJiMengWaJianTi-2`（放 `public/font/`），在 `globals.css` 中声明 `font-family: wawa`。

### 1.6 部署形态与 CORS（PRD Q9）

- **前后端分离**：Next.js 独立部署（Node 运行或静态导出），Spring Boot 仅提供 REST API + WebSocket。
- 移除后端 `src/main/resources/static/` 下的 H5 静态托管（对应 PRD D33）。
- 前端通过 `NEXT_PUBLIC_API_BASE_URL`（HTTP）与 `NEXT_PUBLIC_WS_URL`（WS）指向后端。
- 后端 `CorsConfig`：`addAllowedOriginPattern("*")`、`addAllowedHeader("*")`（含 `Authorization`）、`addAllowedMethod("*")`、`allowCredentials(true)`。保持现状即可满足 Web 端与小程序（小程序原生 wx.request 不受 CORS 约束，但 Web 端需要）。

---

## 2. 目标目录结构（完整文件树）

> 图例：`[N]` 新增、`[M]` 修改、`[D]` 删除、`(keep)` 保持不变。

### 2.1 前端 `web/`（替代 `H5/` + `bigScreen/`）

```
web/
├── package.json                                   [N]
├── package-lock.json                              [N]（npm 生成）
├── next.config.mjs                                [N]
├── tsconfig.json                                  [N]
├── postcss.config.mjs                             [N]
├── tailwind.config.ts                             [N]
├── .env.example                                   [N]
├── .env.local                                     [N]（本地实参，git 忽略）
├── .gitignore                                     [N]
├── .eslintrc.json                                 [N]（next lint）
├── next-env.d.ts                                  [N]（next 生成）
├── README.md                                      [N]
├── public/
│   ├── photo/1.jpg … 18.jpg                       [N]（迁自 H5/public/photo/*）
│   ├── meta/bride.png,han.png,hun.png,...          [N]（迁自 H5/public/meta/*）
│   ├── font/SanJiMengWaJianTi-2.woff,.ttf          [N]（迁自 H5/public/font/*）
│   └── music/music.mp3                             [N]（迁自 H5/public/music/music.mp3）
└── src/
    ├── app/
    │   ├── layout.tsx                              [N]
    │   ├── globals.css                             [N]
    │   ├── page.tsx                                [N]（重定向 → /invitation）
    │   ├── invitation/page.tsx                     [N]
    │   └── screen/page.tsx                         [N]
    ├── components/
    │   ├── invitation/
    │   │   ├── InvitationPager.tsx                 [N]（整屏翻页容器）
    │   │   ├── Typewriter.tsx                      [N]（打字机）
    │   │   ├── MusicPlayer.tsx                     [N]（背景音乐开关）
    │   │   ├── WxShare.tsx                         [N]（微信 JS-SDK 初始化 + 分享）
    │   │   └── sections/Section0…Section6.tsx      [N]（7 屏）
    │   └── screen/
    │       ├── PhotoCarousel.tsx                   [N]
    │       ├── BulletLayer.tsx                     [N]
    │       ├── StarsBackground.tsx                 [N]
    │       ├── MusicPlayer.tsx                     [N]（默认关闭）
    │       └── ConnectionBadge.tsx                 [N]（WS 连接角标，P1-5）
    ├── lib/
    │   ├── config.ts                               [N]（读取 NEXT_PUBLIC_* 环境变量）
    │   ├── request.ts                              [N]（fetch 封装，返回 ResEntity<T>）
    │   ├── ws.ts                                   [N]（WebSocket 封装 + 5s 重连 + 订阅）
    │   └── wx.ts                                   [N]（jweixin 动态加载 + config + 分享）
    └── types/
        ├── models.ts                               [N]（实体类型）
        └── api.ts                                  [N]（ResEntity / 接口响应类型）
```

### 2.2 小程序 `miniprogram/`（替代 `activity-miniProgram/`）

> 新项目根即 `miniprogram/`（微信开发者工具直接打开此目录），其下再放 `miniprogram/` 源码目录（与原项目结构一致，`app.json`/`pages` 位于 `miniprogram/miniprogram/`）。

```
miniprogram/
├── package.json                                   [N]
├── tsconfig.json                                  [N]
├── .eslintrc.js                                   [N]
├── project.config.json                            [N]
├── project.private.config.json                    [N]
├── typings/                                       [N]（迁自旧 typings/，vendored）
│   ├── index.d.ts                                 [N]（IAppOption，改存 token）
│   └── types/**                                   [N]
└── miniprogram/
    ├── app.ts                                     [N]
    ├── app.json                                   [N]
    ├── app.wxss                                   [N]（迁自 app.scss 编译或直接改写）
    ├── sitemap.json                               [N]
    ├── img/*                                      [N]（迁自旧 img/）
    ├── utils/
    │   ├── baseUrl.ts                             [N]（三环境切换，迁自 base.ts）
    │   ├── request.ts                             [N]（统一封装，注入 Authorization）
    │   ├── token.ts                               [N]（Token 存储/读取/清除）
    │   ├── auth.ts                                [N]（Token 就绪等待，替代 requestByOpenid）
    │   ├── loginApi.ts                            [N]
    │   ├── activityApi.ts                         [N]
    │   ├── bulletApi.ts                           [N]
    │   ├── util.ts                                [N]（formatTime）
    │   └── manage/
    │       ├── activityManageApi.ts               [N]
    │       ├── bulletManageApi.ts                 [N]
    │       └── imageManageApi.ts                  [N]
    └── pages/
        ├── activity/{activity.ts,.json,.wxml,.wxss}   [N]
        ├── bullet/{bullet.ts,.json,.wxml,.wxss}       [N]
        ├── mine/{mine.ts,.json,.wxml,.wxss}           [N]
        ├── manage/{manage.ts,.json,.wxml,.wxss}       [N]
        └── mine/
            ├── activityManage/*                       [N]
            ├── bulletManage/*                         [N]
            └── imageManage/*                          [N]
```

**小程序目录相对旧项目的变化**：
- 删除 `utils/requestByOpenid.ts`，改为 `utils/auth.ts`（等待 Token 而非 openid）。
- `utils/request.ts` 的默认 header 由 `openid` 改为 `Authorization: Bearer <token>`；新增 HTTP 401 处理（清 Token → 重新静默登录）。
- `app.ts` 的 `globalData` 由 `openid/openidPromise` 改为 `token/tokenPromise/userInfo`。
- 页面 `.scss` 统一改写为 `.wxss`（原生小程序不编译 scss；如需 scss 需额外构建链，本次直接出 wxss，避免新增构建步骤）。

### 2.3 后端 `server/weddingServer/`（原地重构）

```
server/weddingServer/
├── pom.xml                                        [M]（新增 jjwt×3、H2、保留 test starter）
├── Dockerfile                                     (keep)
├── mvnw / mvnw.cmd / .mvn/**                       (keep)
└── src/
    ├── main/
    │   ├── java/vip/maosi/weddingServer/
    │   │   ├── WeddingServerApplication.java       (keep)
    │   │   ├── config/
    │   │   │   ├── CorsConfig.java                 [M]（显式放行 Authorization）
    │   │   │   ├── FilterConfig.java               [N]（注册 JwtAuthFilter）
    │   │   │   ├── JacksonConfig.java              (keep)
    │   │   │   ├── CustomSerializerProvider.java   (keep)
    │   │   │   ├── MybatisPlusConfig.java          (keep)
    │   │   │   └── WebSocketConfig.java            (keep)
    │   │   ├── security/
    │   │   │   ├── JwtProp.java                    [N]（jwt.secret / user-expire / admin-expire / white-list）
    │   │   │   ├── JwtTokenService.java            [N]（签发/解析/校验）
    │   │   │   ├── AuthContext.java                [N]（ThreadLocal 持有 subject/role/uid）
    │   │   │   └── JwtAuthFilter.java              [N]（OncePerRequestFilter + 白名单）
    │   │   ├── controller/
    │   │   │   ├── ActivityController.java         [M]（去 openid header，从 Token 取身份）
    │   │   │   ├── BulletController.java           [M]（同上）
    │   │   │   ├── ImageController.java            [M]（仅注解/无身份改动，靠白名单+角色）
    │   │   │   ├── ManageController.java           [M]（login 签发 Token；isget 需 ADMIN）
    │   │   │   └── wx/
    │   │   │       ├── WXLoginController.java      [M]（silentLogin/login 返回 Token；getUserInfo 从 Token）
    │   │   │       └── WXH5ConfigController.java   (keep)
    │   │   ├── service/
    │   │   │   ├── ActivityService.java            (keep，签名保持)
    │   │   │   ├── ActivityJoinService.java        (keep)
    │   │   │   ├── ActivityPrizeService.java       (keep)
    │   │   │   ├── ActivityWinService.java         (keep)
    │   │   │   ├── BulletService.java              (keep)
    │   │   │   ├── ImageService.java               (keep)
    │   │   │   ├── UserService.java                (keep)
    │   │   │   └── wx/{WXService,WeAccessTokens,WeJsApiTicket,WeMsgCheck}.java (keep)
    │   │   ├── domain/{Activity,ActivityJoin,ActivityPrize,ActivityWin,Bullet,Image,User}.java (keep)
    │   │   ├── mapper/*.java                        (keep)
    │   │   ├── dto/
    │   │   │   ├── LoginVo.java                    [N]（token/openid/role/expiresIn）
    │   │   │   ├── ActivityInfoDto.java            (keep)
    │   │   │   ├── ActivityWinUser.java            (keep)
    │   │   │   ├── BulletDto.java                  (keep)
    │   │   │   ├── BulletManageDto.java            (keep)
    │   │   │   ├── WXUserInfoDto.java              (keep)
    │   │   │   └── ParamWeMessageCheck.java, ResponseWeMessageCheck.java, WeContentCheckResult.java, WeContentScene.java (keep)
    │   │   ├── meta/{AdminPasswordConfigProp,SessionKeys,ShareConfigProp,TokenProp,WeddingShowBigScreenStates}.java (keep)
    │   │   ├── response/
    │   │   │   ├── ResEntity.java                  (keep)
    │   │   │   ├── RGenerator.java                 [M]（+ resUnauthorized 便捷方法，可选）
    │   │   │   └── DefinedCode.java                [M]（明确 UNAUTHORIZED=401 语义）
    │   │   ├── error/GlobalErrorHandler.java        (keep)
    │   │   ├── handler/WeddingShowBulletHandler.java (keep)
    │   │   ├── http/HttpClient.java                 (keep)
    │   │   ├── tasks/{WeAccessTokenTask,WeTicketTask}.java (keep)
    │   │   └── util/{CommUtils,JsonUtils,SessionManagerUtils,SignUtils}.java (keep)
    │   └── resources/
    │       ├── application.yaml                     [M]（+ jwt 段；端口 8888 保持）
    │       ├── application-dev.yaml                 [M]（+ jwt.secret/expire；DB 占位）
    │       ├── application-prod.yaml                [N]（线上配置模板）
    │       ├── mapperxml/*.xml                       (keep)
    │       └── static/MP_verify_*.txt               [D]（连同 static 目录移除，见 D33）
    └── test/
        ├── java/vip/maosi/weddingServer/
        │   ├── security/JwtTokenServiceTest.java    [N]
        │   ├── security/JwtAuthFilterTest.java      [N]（MockMvc：无/伪/合法 Token）
        │   ├── controller/ActivityControllerTest.java [N]（MockMvc，Mock Service）
        │   ├── controller/BulletControllerTest.java   [N]
        │   ├── controller/ManageControllerTest.java   [N]（login 签发 Token / isget 权限）
        │   ├── controller/WXLoginControllerTest.java  [N]（silentLogin 返回 Token）
        │   └── support/TestSecurityHelper.java      [N]（生成合法 Token 工具）
        └── resources/application-test.yaml          [N]（H2 内存库，schema 由 test 提供）
```

### 2.4 旧目录移除计划

| 目录 | 处置 | 命令 |
| --- | --- | --- |
| `H5/` | 内容迁至 `web/` 后移除 | `git rm -r H5` |
| `bigScreen/` | 内容迁至 `web/` 后移除 | `git rm -r bigScreen` |
| `activity-miniProgram/` | 内容迁至 `miniprogram/` 后移除 | `git rm -r activity-miniProgram` |

> 严禁 `rm -rf`。必须用 `git rm -r` 让删除进入暂存区，保证可回滚、可审计（见 §15）。

---

## 3. 数据模型

### 3.1 表 ↔ 后端 Domain ↔ 前端/小程序 TS 类型

> 命名约定：数据库列为**下划线**，Java/TS 字段为**驼峰**。MyBatis-Plus 已启用驼峰映射（`map-underscore-to-camel-case` 默认 true）。**保持表结构不变**。

#### 3.1.1 `user`
| DB 列 | 类型 | Domain `User` | TS `User` |
| --- | --- | --- | --- |
| id | int | `Integer id` | `id: number` |
| openid | varchar | `String openid` | `openid: string` |
| sign_date | datetime | `Date signDate` | `signDate: string` |
| avatar_url | varchar | `String avatarUrl` | `avatarUrl: string` |
| nick_name | varchar | `String nickName` | `nickName: string` |
| last_login_date | datetime | `Date lastLoginDate` | `lastLoginDate: string` |
| gender | varchar | `String gender` | `gender?: string` |
| province | varchar | `String province` | `province?: string` |
| country | varchar | `String country` | `country?: string` |
| city | varchar | `String city` | `city?: string` |
| ban | tinyint(1) | `Boolean ban` | `ban?: boolean` |
| ban_date | datetime | `Date banDate` | `banDate?: string` |

#### 3.1.2 `activity`
| DB 列 | Domain `Activity` | TS `Activity` |
| --- | --- | --- |
| id | `Integer id` | `id: number` |
| activity_name | `String activityName` | `activityName: string` |
| activity_end_date | `Date activityEndDate` | `activityEndDate: string` |
| win_num | `Integer winNum` | `winNum: number` |
| code | `String code` | `code: string` |
| activity_desc | `String activityDesc` | `activityDesc: string` |

#### 3.1.3 `activity_prize`
| DB 列 | Domain `ActivityPrize` | TS `ActivityPrize` |
| --- | --- | --- |
| id | `Integer id` | `id: number` |
| prize_name | `String prizeName` | `prizeName: string` |
| count | `Integer count` | `count: number` |
| activity_id | `Integer activityId` | `activityId: number` |
| order | `String order` | `order: string` |

#### 3.1.4 `activity_join`
| DB 列 | Domain `ActivityJoin` | TS `ActivityJoin` |
| --- | --- | --- |
| id | `Integer id` | `id: number` |
| uid | `Integer uid` | `uid: number` |
| activity_id | `Integer activityId` | `activityId: number` |
| date | `Date date` | `date: string` |

#### 3.1.5 `activity_win`
| DB 列 | Domain `ActivityWin` | TS `ActivityWin` |
| --- | --- | --- |
| id | `Integer id` | `id: number` |
| uid | `Integer uid` | `uid: number` |
| activity_id | `Integer activityId` | `activityId: number` |
| activity_prize_id | `Integer activityPrizeId` | `activityPrizeId: number` |
| date | `Date date` | `date: string` |
| memo | `String memo` | `memo?: string` |
| **is_get** | `Boolean isGet` | `isGet?: boolean` |

> ✅ **契约差异已消除（原 §16-1 / §12-1）**：仓库原 `wedding_show.sql` 的 `activity_win` **未声明 `is_get` 列**，而 `ActivityWin` Domain 与 `/manage/isget` 逻辑依赖它。本次重构已在 `wedding_show.sql` 中补齐该列（`is_get tinyint(1) NULL DEFAULT NULL COMMENT '是否已领取'`，位于 `memo` 之后），Domain 与表结构现已一致，全新库可直接部署。

#### 3.1.6 `bullet`
| DB 列 | Domain `Bullet` | TS `Bullet` |
| --- | --- | --- |
| id | `Integer id` | `id: number` |
| date | `Date date` | `date: string` |
| text | `String text` | `text: string` |
| uid | `Integer uid` | `uid: number` |

#### 3.1.7 `image`
| DB 列 | Domain `Image` | TS `Image` |
| --- | --- | --- |
| id | `Integer id` | `id: number` |
| filename | `String filename` | `filename: string` |
| file_type | `String fileType` | `fileType: string` |
| file_size | `Long fileSize`（`bigint`） | `fileSize: number` |
| file_data | `byte[] fileData`（`longblob`，序列化为 Base64 字符串） | `fileData: string`（Base64） |

> `fileData` 为 `byte[]`，Jackson 默认 Base64 编码为字符串；前端拼接 `data:${fileType};base64,${fileData}` 展示（与旧项目一致）。

### 3.2 DTO / VO 与 TS 类型对应

| 后端 DTO | 字段 | 前端/小程序 TS | 说明 |
| --- | --- | --- | --- |
| `ActivityInfoDto`（extends `Activity`） | 活动字段 + `List<ActivityPrize> prizeList` | `ActivityInfo` | 字段名须与旧 JSON 完全一致：`prizeList` |
| `ActivityWinUser` | `userName/avatarUrl/openid/prizeName/prizeNum/isGet` | `ActivityWinUser` | 中奖人列表项，保持不变 |
| `BulletDto` | `nickName/url/text` | `BulletPayload` | WS 广播载荷与落库响应 |
| `BulletManageDto`（extends `Bullet`） | `id/date/text/uid` + `isUserBan/nickName/avatarUrl` | `BulletManageItem` | 字段名须与旧 JSON 完全一致：`isUserBan` |
| `WXUserInfoDto` | `avatarUrl/nickName/gender/province/country/city` | `WxUserInfo` | 请求体 |
| `LoginVo`（新增） | `token/openid/role/expiresIn` | `LoginResult` | 登录响应 |

### 3.3 前端 TS 类型定义（片段）

`web/src/types/models.ts`：

```ts
export interface User {
  id: number; openid: string; signDate: string; avatarUrl: string;
  nickName: string; lastLoginDate: string; gender?: string;
  province?: string; country?: string; city?: string;
  ban?: boolean; banDate?: string;
}
export interface ActivityPrize { id: number; prizeName: string; count: number; activityId: number; order: string; }
export interface Activity {
  id: number; activityName: string; activityEndDate: string;
  winNum: number; code: string; activityDesc: string;
}
export interface ActivityInfo extends Activity { prizeList: ActivityPrize[]; }
export interface ActivityWinUser {
  userName: string; avatarUrl: string; openid: string;
  prizeName: string; prizeNum: number; isGet: boolean;
}
export interface Bullet { id: number; date: string; text: string; uid: number; }
export interface BulletManageItem extends Bullet { isUserBan: boolean; nickName: string; avatarUrl: string; }
export interface BulletPayload { nickName: string; url: string; text: string; }
export interface ImageItem { id: number; filename: string; fileType: string; fileSize: number; fileData: string; }
export interface LoginResult { token: string; openid?: string; role: 'USER' | 'ADMIN'; expiresIn: number; }
```

`web/src/types/api.ts`：

```ts
export interface ResEntity<T = unknown> { code: number; msg: string; data: T; }
/** getActivityStatus 的业务码（HTTP 200 下的 body.code） */
export type ActivityStatusCode = 0 | 1 | 2 | 3;
/** WS 消息 */
export interface WsMessage<T = unknown> { code: number; msg: string; data: T | null; }
```

小程序 `miniprogram/utils/request.ts` 复用同一 `ResEntity` 结构（`MyAwesomeData<T>` 改名 `ResEntity<T>` 保持语义）。

---

## 4. API 契约（21 项）

> 通用规则：
> - **统一响应体**：`{ "code": <int>, "msg": <string>, "data": <T|null> }`；**成功码恒为 200**（`DefinedCode.SUCCESS`）。
> - **鉴权**：`Authorization: Bearer <token>` 请求头。标注「USER Token」需 role=USER 合法 Token；「ADMIN Token」需 role=ADMIN 合法 Token。
> - **时间格式**：`yyyy-MM-dd HH:mm:ss`，时区 GMT+8。
> - **空值序列化**：`String` 的 null → `""`；`List` 的 null → `[]`（由 `CustomSerializerProvider` 保证）。
> - **错误响应**：HTTP 状态码与 body.code 并存；**未授权** HTTP 401 + body `{"code":401,"msg":"未登录或登录已过期，请重新登录","data":null}`。
> - 路径**不加 `/api` 前缀**（PRD Q11）。

### 4.1 活动模块

#### A-1 `GET /activity/getActivityPrizes?code`
- **鉴权**：公开
- **请求**：`code`（默认业务值 `timePrize`）
- **成功响应**：
```json
{
  "code": 200, "msg": "成功",
  "data": {
    "id": 1, "activityName": "抽奖活动", "activityEndDate": "2023-10-03 12:00:00",
    "winNum": 3, "code": "timePrize", "activityDesc": "新婚快乐",
    "prizeList": [
      { "id": 1, "prizeName": "一等奖", "count": 1, "activityId": 1, "order": "1" },
      { "id": 2, "prizeName": "二等奖", "count": 2, "activityId": 1, "order": "2" }
    ]
  }
}
```
- **失败**：`{"code":-1,"msg":"没有活动信息","data":null}`

#### A-2 `GET /activity/joinActivity?code`
- **鉴权**：USER Token（身份取自 Token.subject=openid）
- **副作用**：加入成功自动发送默认弹幕「新婚快乐~」（内部调用 `sendBullet`）
- **成功**：`{"code":200,"msg":"成功","data":"加入成功"}`
- **失败**：`-1`「用户不存在」/「活动不存在」/「活动已截止」/「已加入活动」；`-2`「加入失败」

#### A-3 `GET /activity/getActivityStatus?code`（⚠️ 特殊：业务码）
- **鉴权**：USER Token
- **说明**：**HTTP 200** 下的 **`data.code`/`code` 语义码** = `0/1/2/3`，**不是 HTTP 码**。前端/小程序必须读 **body.code** 区分业务状态，而非 HTTP 状态。
  - `0` 未加入当前活动（`data=null`）
  - `1` 已加入、未开奖（`data=null`）
  - `2` 已中奖（`data` = `ActivityPrize`，含 `prizeName`）
  - `3` 未中奖（`data=null`）
- **成功响应（已中奖）**：
```json
{ "code": 2, "msg": "恭喜你，已中奖！",
  "data": { "id": 1, "prizeName": "一等奖", "count": 1, "activityId": 1, "order": "1" } }
```
- **成功响应（未加入）**：`{"code":0,"msg":"未加入当前活动","data":null}`
- **失败（用户/活动不存在）**：`{"code":-1,"msg":"用户不存在","data":null}`
- **前端约定**：`request()` 对于此接口**不得**把 `code!==200` 当成错误抛出（消费方直接读 body.code；类型见 §3.3 `ActivityStatusCode`）。
- **开奖逻辑**：首次出现「已加入 && 已过结束时间 && win 表为空」时，`synchronized` 内按奖品数量做**加权随机分配**（`getRandomValue` 随机取并移除，避免重复中奖），落库 `activity_win`，再判定本人是否中奖。算法保持不变。

#### A-4 `GET /activity/getActivityWinList?code`
- **鉴权**：公开
- **成功**：`{"code":200,"msg":"成功","data":[{"userName":"张三","avatarUrl":"http://...","openid":"oXXXX","prizeName":"一等奖","prizeNum":1,"isGet":false}]}`

### 4.2 弹幕模块

#### B-1 `GET /bullet/getBulletsByOpenid?pageNum&pageSize`
- **鉴权**：USER Token
- **成功**：返回 MyBatis-Plus `Page<Bullet>`：
```json
{ "code":200,"msg":"成功","data":{ "records":[{"id":1,"date":"2023-10-03 12:00:00","text":"新婚快乐~","uid":1}],
  "total":1,"size":10,"current":1,"pages":1 } }
```
- **失败**：`{"code":-1,"msg":"用户不存在"}`

#### B-2 `GET /bullet/getBulletList?pageNum&pageSize&flag`
- **鉴权**：公开
- **成功**：`data` 为 `BulletManageDto[]`（注意字段名）：`[{"id":1,"date":"...","text":"新婚快乐~","uid":1,"isUserBan":false,"nickName":"张三","avatarUrl":"http://..."}]`
- **flag 语义**：`flag=1` 过滤已禁用用户（宾客弹幕页）；`flag=0` 或省略返回全部（管理端）

#### B-3 `GET /bullet/banUserByBulletId?bulletId&isBan`
- **鉴权**：**ADMIN Token**
- **成功**：`{"code":200,"msg":"成功","data":"禁用成功"}` 或 `"启用成功"`
- **失败**：`-1`「用户不存在」/「已禁用」/「禁用失败」

#### B-4 `GET /bullet/sendBullet?text`
- **鉴权**：USER Token
- **副作用**：落库 + WS 广播 `{code:1,msg:"发送弹幕",data:"<BulletDto JSON 字符串>"}`
- **成功**：`{"code":200,"msg":"成功","data":"发送成功"}`
- **失败**：`-1`「用户不存在」；`-3`「用户已禁用」；`-2`「发送失败」

### 4.3 图片模块

#### C-1 `POST /image/upload`（multipart，字段 `file`）
- **鉴权**：**ADMIN Token**
- **成功**：`{"code":200,"msg":"成功","data":"上传成功"}`
- **失败**：`{"code":-1,"msg":"上传失败"}`

#### C-2 `GET /image/{id}`
- **鉴权**：公开（白名单按数字 id 正则放行）
- **成功**：`data` 为 `Image`（含 Base64 `fileData`）

#### C-3 `GET /image/list`
- **鉴权**：公开
- **成功**：`data` 为 `Image[]`

#### C-4 `GET /image/deleteImage?id`
- **鉴权**：**ADMIN Token**
- **成功**：`{"code":200,"data":{...}}`；失败 `{"code":-2,"msg":"删除失败"}`

#### C-5 `GET /image/sendImgsToDisplay`
- **鉴权**：**ADMIN Token**
- **副作用**：WS 广播 `{code:2,msg:"更新图片",data:null}`
- **成功**：`{"code":200,"data":"通知成功"}`；失败会话为空时 `{"code":-1,"msg":"sessions为空,发送失败"}`

### 4.4 管理模块

#### D-1 `POST /manage/login`（body `{pwd}`；2026-10-23 起，原 GET 查询串传口令已废弃）
- **鉴权**：公开
- **成功（签发管理 Token）**：
```json
{ "code": 200, "msg": "登录成功",
  "data": { "token": "eyJ...", "role": "ADMIN", "expiresIn": 7200 } }
```
- **失败**：`{"code":-3,"msg":"密码错误","data":null}`

#### D-2 `GET /manage/setting`
- **鉴权**：公开
- **成功**：`data` = `boolean`（`sendBulletAble`），示例 `{"code":200,"msg":"成功","data":true}`

#### D-3 `GET /manage/isget?openid&state`
- **鉴权**：**ADMIN Token**
- **说明**：`openid` 是被操作**中奖人**的业务标识（非调用者身份）；调用者身份由 ADMIN Token 决定。
- **成功**：`{"code":200,"data":true}`；失败 `{"code":-1,"msg":"设置失败"}`

### 4.5 微信模块

#### E-1 `GET /wx/silentLogin?code`
- **鉴权**：公开
- **成功（签发用户 Token）**：
```json
{ "code": 200, "msg": "静默登录成功",
  "data": { "token": "eyJ...", "openid": "oXXXX", "role": "USER", "expiresIn": 604800 } }
```
- **失败**：`{"code":-1,"msg":"静默登录失败，请重试"}`

> 决策：Token 放在 **`data` 对象**（而非新增顶层字段），前端读取 `res.data.token`，最易解析且可扩展（后续加字段不破坏结构）。

#### E-2 `POST /wx/login`
- **鉴权**：USER Token
- **请求体**：`{"avatarUrl":"http://...","nickName":"张三","gender":"1","province":"四川","country":"中国","city":"成都"}`
- **成功**：`{"code":200,"msg":"登录成功","data":null}`；失败 `{"code":-1,"msg":"登录失败,请重试"}`

#### E-3 `GET /wx/getUserInfo`
- **鉴权**：USER Token
- **成功**：`data` 为 `User`；失败 `{"code":-1,"msg":"获取失败,请重试"}`

#### E-4 `GET /wxconfig/getH5Config?url`
- **鉴权**：公开
- **成功**：`data` 为签名字典 + 分享四要素：
```json
{ "code":200,"msg":"成功",
  "data": { "url":"https://.../invitation","appid":"wx....","nonceStr":"...","timestamp":"1696000000",
            "signature":"...","link":"https://.../invitation","title":"魏鹏&陈林 婚礼邀请函",
            "desc":"诚挚邀请您参加","imgUrl":"https://.../share.png" } }
```
- **失败**：`{"code":-1,"msg":"完整url不能为空"}`

### 4.6 WebSocket

#### W-1 `WS /ws/weddingShow`
- **鉴权**：无（PRD Q6，只读展示）
- **连接建立**：服务端立即推送 `{"code":200,"msg":"连接成功","data":null}`
- **广播**：弹幕 `{"code":1,"msg":"发送弹幕","data":"{\"nickName\":\"张三\",\"url\":\"http://...\",\"text\":\"新婚快乐~\"}"}`；图片 `{"code":2,"msg":"更新图片","data":null}`

### 4.7 鉴权要求汇总

| 接口 | 鉴权 |
| --- | --- |
| `/wx/silentLogin`、`/wxconfig/getH5Config` | 公开 |
| `/activity/getActivityPrizes`、`/activity/getActivityWinList` | 公开 |
| `/bullet/getBulletList`、`/image/list`、`/image/{id}` | 公开 |
| `/manage/login`、`/manage/setting` | 公开 |
| `/ws/weddingShow` | 公开（WS） |
| `/wx/login`、`/wx/getUserInfo` | USER Token |
| `/activity/joinActivity`、`/activity/getActivityStatus` | USER Token |
| `/bullet/getBulletsByOpenid`、`/bullet/sendBullet` | USER Token |
| `/manage/isget`、`/bullet/banUserByBulletId` | ADMIN Token |
| `/image/upload`、`/image/deleteImage`、`/image/sendImgsToDisplay` | ADMIN Token |

---

## 5. 鉴权设计

### 5.1 JWT 载荷

| Claim | 值 | 说明 |
| --- | --- | --- |
| `sub`（subject） | USER：`openid`；ADMIN：字面量 `admin` | 身份标识 |
| `role` | `USER` / `ADMIN` | 角色 |
| `uid` | 用户自增 id（仅 USER） | 便于业务直接取用户 |
| `iat` | 签发时间 | |
| `exp` | 过期时间 | 见 §5.2 |

签名算法：**HS256**，密钥来自 `jwt.secret`。

### 5.2 配置项（`application*.yaml`）

```yaml
jwt:
  # 生产必须替换为强随机串（≥32 字节）
  secret: change-me-please-32bytes-min-secret
  # 小程序用户 Token 有效期（秒）：7 天
  user-expire: 604800
  # 管理端 Token 有效期（秒）：2 小时
  admin-expire: 7200
  # 白名单（无需 Token 的路径，Ant 风格；另有一条数字 id 正则）
  white-list:
    - /wx/silentLogin
    - /wxconfig/getH5Config
    - /activity/getActivityPrizes
    - /activity/getActivityWinList
    - /bullet/getBulletList
    - /image/list
    - /manage/login
    - /manage/setting
    - /ws/weddingShow
    - /error
    - /favicon.ico
```

> 过期策略（PRD Q1）：小程序 7d、管理端 2h，**不做 refresh token**；过期后小程序自动重新静默登录，管理端回到登录页。

### 5.3 `JwtAuthFilter` 执行流程

```
请求进入
  │
  ├─ 是否 CORS 预检(OPTIONS)? ──是──▶ 直接放行(交给 CorsFilter)
  │
  ├─ 路径是否命中白名单? ──是──▶ 放行(无身份)
  │        （AntPathMatcher 匹配 jwt.white-list + 正则 ^/image/\d+$）
  │
  ├─ 读取 Authorization 头
  │     ├─ 缺失/格式非 "Bearer x" ──▶ 401 统一响应
  │     ├─ 解析+校验失败/过期/签名错 ──▶ 401 统一响应
  │     └─ 校验通过 ──▶ 写入 AuthContext(subject, role, uid)
  │
  ├─ 路径需要 ADMIN 角色?（/manage/isget、/bullet/banUserByBulletId、/image/upload|deleteImage|sendImgsToDisplay）且 role!=ADMIN ──▶ 403 统一响应
  │
  ▼
try { filterChain.doFilter(...) } finally { AuthContext.clear(); }
```

- 未授权统一响应：HTTP **401**，body `{"code":401,"msg":"未登录或登录已过期，请重新登录","data":null}`，`Content-Type: application/json;charset=UTF-8`。
- 越权统一响应：HTTP **403**，body `{"code":403,"msg":"无权访问","data":null}`。

### 5.4 白名单清单（明确）

**公开（免 Token），共 12 条 + 1 条正则：**
1. `/wx/silentLogin`
2. `/wxconfig/getH5Config`
3. `/activity/getActivityPrizes`
4. `/activity/getActivityWinList`
5. `/bullet/getBulletList`
6. `/image/list`
7. `/image/{id}`（正则 `^/image/\d+$`，仅数字 id 放行，避免误放行 `/image/upload` 等）
8. `/manage/login`
9. `/manage/setting`
10. `/ws/weddingShow`（WebSocket 握手）
11. `/error`
12. `/favicon.ico`

**外加规则**：所有 `OPTIONS` 预检请求放行（CORS）。

**管理接口（需 ADMIN Token，不在白名单）：** `/manage/isget`、`/bullet/banUserByBulletId`、`/image/upload`、`/image/deleteImage`、`/image/sendImgsToDisplay`。

**用户接口（需 USER Token，不在白名单）：** `/wx/login`、`/wx/getUserInfo`、`/activity/joinActivity`、`/activity/getActivityStatus`、`/bullet/getBulletsByOpenid`、`/bullet/sendBullet`。

### 5.5 身份获取（替代 openid Header）

- 新增 `AuthContext`（`ThreadLocal<AuthInfo>`），由 `JwtAuthFilter` 写入、`finally` 清理。
- Controller 中删除全部 `request.getHeader("openid")`，改为 `AuthContext.getOpenid()` / `AuthContext.getRole()` / `AuthContext.getUid()`。
- 涉及改动：`ActivityController.joinActivity/getActivityStatus`、`BulletController.sendBullet/getBulletsByOpenid`、`WXLoginController.login/getUserInfo`、`ManageController`（`isget` 走 ADMIN Token，不再依赖登录态 openid）。

### 5.6 Token 存储与重登策略

| 端 | 存储 | 读取 | 失效处理 |
| --- | --- | --- | --- |
| 小程序（USER） | `wx.setStorageSync('token', token)`；同时存 `globalData.token` | `wx.getStorageSync('token')` | 收到 HTTP 401 → 清 Token → 重新 `silentLogin` → 重试一次 |
| 小程序管理（ADMIN） | `wx.setStorageSync('adminToken', token)` | 同上 | 401 → 清除并跳回 `pages/mine` 登录页 |
| 大屏 `/screen` | 无需 Token（公开读接口） | — | — |
| 邀请函 `/invitation` | 无需 Token | — | — |

> 小程序全局只需**一个** `token`（USER）即可覆盖宾客链路；管理链路单独用 `adminToken`，两者互不影响。`request()` 根据 `useAdminToken` 配置选择注入哪一个。

---

## 6. WebSocket 设计

### 6.1 端点与协议（不变）

- 端点：`/ws/weddingShow`（`WebSocketConfig.registerWebSocketHandlers`，`setAllowedOrigins("*")`）。
- 连接成功：服务端推送 `{"code":200,"msg":"连接成功","data":null}`。
- 弹幕广播（code=1）：
```json
{ "code": 1, "msg": "发送弹幕",
  "data": "{\"nickName\":\"张三\",\"url\":\"http://avatar\",\"text\":\"新婚快乐~\"}" }
```
- 图片刷新（code=2）：
```json
{ "code": 2, "msg": "更新图片", "data": null }
```

### 6.2 前端封装 `web/src/lib/ws.ts`

设计要点：
- 单例连接（`getSocket()`），首次订阅时惰性建立。
- **重连策略**：`onclose`/`onerror` → `setTimeout(connect, 5000)`（PRD B6 等价，5s）。
- **订阅模型**：`subscribe(handler)` 返回取消函数；内部维护 `Set<handler>`，收到消息 `JSON.parse` 后广播给所有 handler。
- **状态回调**：`onStatusChange(cb)` 通知 `connecting|open|closed`，供 `ConnectionBadge` 展示（P1-5）。
- 页面卸载时 `unsubscribe`，但**不主动关闭**共享连接（大屏单页可忽略；如需可提供 `dispose()`）。
- 消息分发：`code===1` → 解析 `data` 二次 JSON → 交给弹幕组件；`code===2` → 通知轮播组件重拉 `/image/list`。

### 6.3 连接状态角标（P1-5）

`ConnectionBadge` 固定于大屏右上角，显示「已连接 / 重连中…」；`open` 绿点、`connecting` 黄点、`closed` 红点。纯展示，不影响主流程。

---

## 7. 时序图

> 见 `docs/sequence-diagram.mermaid`。以下为 4 张关键时序图 + 前端组件调用流程。

### ① 小程序静默登录 → 签发 Token → 携带 Token 拉取用户信息

```mermaid
sequenceDiagram
  participant MP as 小程序 app.ts
  participant API as WeddingServer
  participant WX as 微信 jscode2session
  participant DB as MySQL
  MP->>MP: wx.login() 获取 code
  MP->>API: GET /wx/silentLogin?code
  API->>WX: jscode2session(appid,secret,code)
  WX-->>API: openid
  API->>DB: 查询/创建 user（记录 last_login_date）
  DB-->>API: user
  API->>API: JwtTokenService.sign(sub=openid, role=USER, uid)
  API-->>MP: {code:200,data:{token,openid,role,expiresIn}}
  MP->>MP: setStorageSync('token'); globalData.token=token
  MP->>API: GET /wx/getUserInfo (Authorization: Bearer token)
  API->>API: JwtAuthFilter 校验 → AuthContext(openid)
  API->>DB: 按 openid 查 user
  DB-->>API: user
  API-->>MP: {code:200,data:User}
```

### ② 宾客参与抽奖（含开奖同步块与加权随机）

```mermaid
sequenceDiagram
  participant MP as 小程序 activity 页
  participant API as ActivityController
  participant SVC as ActivityService
  participant DB as MySQL
  MP->>API: GET /activity/joinActivity?code (Bearer USER)
  API->>SVC: joinActivity(openid, code)
  SVC->>DB: 查 activity / user / 是否已加入
  alt 未加入且未截止
    SVC->>DB: INSERT activity_join
    SVC-->>API: (0,"加入成功")
    API->>API: sendBullet(openid,"新婚快乐~") 广播
    API-->>MP: {code:200,data:"加入成功"}
  else 已加入/已截止
    SVC-->>API: (-1, 原因)
    API-->>MP: {code:-1,msg:原因}
  end
  MP->>API: GET /activity/getActivityStatus?code (Bearer USER)
  API->>SVC: getActivityStatus(openid, code)
  SVC->>DB: 查 join 存在性 + 活动是否截止
  alt 已加入且已截止且 win 表为空
    SVC->>SVC: synchronized(obj) 加权随机分配
    loop 每个奖品 × count
      SVC->>SVC: getRandomValue(joins) 随机取并移除
      SVC->>DB: INSERT activity_win
    end
  end
  SVC->>DB: 查本人是否在 activity_win
  SVC-->>API: (code∈{0,1,2,3}, prize, msg)
  API-->>MP: {code:0/1/2/3, msg, data}
  MP->>MP: 依据 body.code 渲染 4 态
```

### ③ 发送弹幕 → 落库 → WS 广播 → 大屏滚动

```mermaid
sequenceDiagram
  participant MP as 小程序 bullet 页
  participant API as BulletController
  participant DB as MySQL
  participant SM as SessionManagerUtils
  participant WS as WS 会话集合
  participant SCR as 大屏 /screen
  MP->>API: GET /bullet/sendBullet?text (Bearer USER)
  API->>API: AuthContext 取 openid → 查 user，校验是否禁用
  alt 未被禁用
    API->>DB: INSERT bullet
    API->>SM: sendMessageToAll(WEDDING_SHOW, "发送弹幕", BulletDtoJson, code=1)
    SM->>WS: 遍历 session 发送 {code:1,msg,data}
    WS-->>SCR: WS onmessage(code=1)
    SCR->>SCR: JSON.parse(data) → 随机 7 轨道，向左滚动
    API-->>MP: {code:200,data:"发送成功"}
  else 已禁用
    API-->>MP: {code:-3,msg:"用户已禁用"}
  end
```

### ④ 管理员上传图片 → 推送刷新 → 大屏重拉列表

```mermaid
sequenceDiagram
  participant MP as 小程序 imageManage 页
  participant API as ImageController
  participant DB as MySQL
  participant SM as SessionManagerUtils
  participant SCR as 大屏 /screen
  MP->>API: POST /image/upload (Bearer ADMIN, multipart)
  API->>API: JwtAuthFilter 校验 role=ADMIN
  API->>DB: INSERT image(longblob)
  API-->>MP: {code:200,data:"上传成功"}
  MP->>API: GET /image/sendImgsToDisplay (Bearer ADMIN)
  API->>SM: sendMessageToAll(WEDDING_SHOW,"更新图片",null,code=2)
  SM-->>SCR: {code:2}
  SCR->>API: GET /image/list
  API->>DB: SELECT image
  API-->>SCR: {code:200,data:Image[]}
  SCR->>SCR: 重建 Base64 列表，fade 5s 轮播
```

### 前端组件树 / 调用流程（简述）

**`/invitation`（`src/app/invitation/page.tsx`，"use client"）**
```
InvitationPage
├── MusicPlayer            （首个用户手势后 play，右上角开关）
├── WxShare                （useEffect 加载 jweixin → getH5Config → wx.config → 分享四要素）
└── InvitationPager        （整屏纵向翻页容器，CSS scroll-snap / transform 切换）
    ├── Section0  ← Typewriter（品牌花字 + 上滑提示）
    ├── Section1  （主标题/新人姓名 + 入场动画）
    ├── Section2  （日期/农历/竖排字 + 装饰元素）
    ├── Section3  （打字机文案）
    ├── Section4  （照片墙渐入）
    ├── Section5  （新娘/新郎装饰 + 地址时间）
    └── Section6  （祝福语 + 文明婚礼提示）
```
调用：`page.tsx` → `lib/request.ts`（`getH5Config`）→ `lib/wx.ts`（jsapi 配置 + 分享）。

**`/screen`（`src/app/screen/page.tsx`，"use client"）**
```
ScreenPage
├── StarsBackground        （CSS/canvas 星光，z-index 最低）
├── PhotoCarousel          （拉 /image/list → Base64 数组 → fade 5s 循环）
│       └── 订阅 ws code=2 → 重新拉取
├── BulletLayer            （订阅 ws code=1 → 7 轨道随机 top，向左滚动）
├── ConnectionBadge        （ws.onStatusChange → 角标）
└── MusicPlayer            （默认关闭，开关保留）
```
调用：`page.tsx` mount → `lib/request.getImageList()` 与 `lib/ws.subscribe()`。

---

## 8. 任务列表（施工顺序）

> 三条工作流：**`BE-*` 后端（先做，契约基线）→ `FE-*` 前端 → `MP-*` 小程序**。
> 每个任务含：涉及文件、依赖、验收标准。工程师据此即可施工，无需再读 PRD。
> 依赖关系：`BE-1 → BE-2 → BE-3`；`FE-1`/`MP-1` 可在 `BE-1` 后启动；`FE-2,FE-3` 依赖 `FE-1`；`MP-2,MP-3` 依赖 `MP-1`；联调验收依赖 `BE-3`。

### BE-1 后端基础设施与依赖（P0）
- **涉及文件**：
  - `server/weddingServer/pom.xml` [M]：新增 `jjwt-api/impl/jackson:0.12.6`；新增 `com.h2database:h2`(test)、`spring-boot-starter-test`(test，已存在)。保留全部既有依赖。
  - `server/weddingServer/src/main/resources/application.yaml` [M]：新增 `jwt` 段（secret/user-expire/admin-expire/white-list），保持 `server.port=8888`。
  - `server/weddingServer/src/main/resources/application-dev.yaml` [M]：补 `jwt` 配置与 DB 占位。
  - `server/weddingServer/src/main/resources/application-prod.yaml` [N]：线上模板（占位）。
  - `server/weddingServer/src/test/resources/application-test.yaml` [N]：H2 内存库 + `jwt` 测试值。
  - `server/weddingServer/.gitignore` [M]（如需要）：忽略 target/。
- **依赖**：无
- **验收**：`mvn -q -DskipTests package` 成功；`mvn -q test` 上下文加载通过（H2）；`application.yaml` 含完整 `jwt` 段。

### BE-2 JWT 鉴权体系（P0）
- **涉及文件**：
  - `security/JwtProp.java` [N]、`security/JwtTokenService.java` [N]、`security/AuthContext.java` [N]、`security/JwtAuthFilter.java` [N]
  - `config/FilterConfig.java` [N]（`FilterRegistrationBean` 注册，放行 OPTIONS）
  - `config/CorsConfig.java` [M]（显式 `addAllowedHeader("Authorization")`）
  - `response/DefinedCode.java` [M]、`response/RGenerator.java` [M]（`resUnauthorized`/`resForbidden`）
  - `src/test/java/.../security/JwtTokenServiceTest.java` [N]、`JwtAuthFilterTest.java` [N]、`support/TestSecurityHelper.java` [N]
- **依赖**：BE-1
- **验收**：
  - `JwtTokenServiceTest`：签发→解析往返、过期 Token 抛异常、错误密钥校验失败。
  - `JwtAuthFilterTest`（MockMvc）：无 Token→401；伪 Token→401；合法 Token→通过；白名单路径无 Token→通过；ADMIN 路径带 USER Token→403。
  - 未授权响应体为 `{code:401,msg,data:null}`，Content-Type JSON。
  - 白名单 12 条 + `/image/\d+` 正则生效。

### BE-3 接口鉴权改造与契约回归（P0）
- **涉及文件**：
  - `dto/LoginVo.java` [N]
  - `controller/wx/WXLoginController.java` [M]（silentLogin 返回 `LoginVo`；login/getUserInfo 从 `AuthContext`）
  - `controller/ManageController.java` [M]（login 签发 ADMIN Token；isget 保持不变、由 Filter 保护）
  - `controller/ActivityController.java` [M]（join/status 从 `AuthContext`，移除 openid header）
  - `controller/BulletController.java` [M]（sendBullet/getBulletsByOpenid 从 `AuthContext`）
  - `controller/ImageController.java` [M]（无身份逻辑改动，仅确认受保护）
  - `src/test/java/.../controller/{ActivityControllerTest,BulletControllerTest,ManageControllerTest,WXLoginControllerTest}.java` [N]
- **依赖**：BE-2
- **验收**：
  - 21 项接口契约与 §4 一致（路径/参数/响应字段名，尤其 `prizeList`、`nickName/avatarUrl/isUserBan`、`getActivityStatus` 的 code 0/1/2/3）。
  - 受保护接口无/伪 Token → 401；合法 Token → 200（S3）。
  - `joinActivity` 成功后触发默认弹幕广播（Mockito 验证）。
  - `mvn -q test` 全绿；`mvn -q -DskipTests package` 成功；Dockerfile 可构建（Q10）。

### FE-1 Next.js 基础设施 + 共享层（P0）
- **涉及文件**：
  - `web/package.json` [N]、`next.config.mjs` [N]、`tsconfig.json` [N]、`postcss.config.mjs` [N]、`tailwind.config.ts` [N]、`.env.example` [N]、`.gitignore` [N]、`.eslintrc.json` [N]、`README.md` [N]
  - `web/src/app/layout.tsx` [N]、`web/src/app/globals.css` [N]、`web/src/app/page.tsx` [N]
  - `web/src/lib/config.ts` [N]、`web/src/lib/request.ts` [N]、`web/src/lib/ws.ts` [N]、`web/src/lib/wx.ts` [N]
  - `web/src/types/models.ts` [N]、`web/src/types/api.ts` [N]
  - `web/public/**` [N]（photo/meta/font/music 资产迁移）
- **依赖**：BE-1（契约已定）
- **验收**：
  - `npx tsc --noEmit` 通过；`next build` 通过。
  - `request.ts` 返回 `ResEntity<T>`，支持 `Authorization` 注入与 401 回调；`ws.ts` 5s 重连 + 订阅 + 状态回调。
  - `globals.css` 含 Tailwind 指令与 `wawa` 字体声明。

### FE-2 邀请函路由 `/invitation`（P0）
- **涉及文件**：
  - `web/src/app/invitation/page.tsx` [N]
  - `web/src/components/invitation/{InvitationPager,Typewriter,MusicPlayer,WxShare}.tsx` [N]
  - `web/src/components/invitation/sections/Section0..Section6.tsx` [N]
- **依赖**：FE-1
- **验收**：
  - 7 屏可连续翻页、无白屏/错位（P0-1.1）；打字机与入场动画触发（P0-1.3）；音乐首个手势后播放且可开关（P0-1.2）。
  - 微信分享四要素（标题/描述/图片/链接）经 `getH5Config` 配置生效（P0-1.4，S6）。

### FE-3 大屏路由 `/screen`（P0）
- **涉及文件**：
  - `web/src/app/screen/page.tsx` [N]
  - `web/src/components/screen/{PhotoCarousel,BulletLayer,StarsBackground,MusicPlayer,ConnectionBadge}.tsx` [N]
- **依赖**：FE-1（联调依赖 BE-3）
- **验收**：
  - 照片 fade 5s 循环（P0-2.1）；弹幕 ≤5s 出现并 7 轨道滚动（P0-2.2）；星光背景持续（P0-2.3）。
  - WS 断开 5s 内自动重连并再收消息（P0-2.4，S4）；code=1/2 正确处理（P0-2.5）；角标显示连接状态（P1-5）。

### MP-1 小程序基础设施 + 请求/鉴权层（P0）
- **涉及文件**：
  - `miniprogram/package.json` [N]、`tsconfig.json` [N]、`.eslintrc.js` [N]、`project.config.json` [N]、`project.private.config.json` [N]、`typings/**` [N]
  - `miniprogram/miniprogram/app.ts` [N]、`app.json` [N]、`app.wxss` [N]、`sitemap.json` [N]
  - `miniprogram/miniprogram/utils/{baseUrl,request,token,auth,util}.ts` [N]
  - `miniprogram/miniprogram/utils/{loginApi,activityApi,bulletApi}.ts` [N]、`utils/manage/{activityManageApi,bulletManageApi,imageManageApi}.ts` [N]
  - `miniprogram/miniprogram/img/**` [N]
- **依赖**：BE-1
- **验收**：
  - `tsc --noEmit -p miniprogram/tsconfig.json` 0 error（P0-6.3）。
  - `request.ts` 注入 `Authorization: Bearer`；401 → 清 Token → 重新静默登录 → 重试一次（P0-5.3、P1-4）。
  - `app.ts` 静默登录存 `token`，`auth.ts` 提供 Token 就绪等待（替代 `requestByOpenid`）（P0-5.1、C34）。

### MP-2 活动页 + 弹幕页（P0）
- **涉及文件**：
  - `miniprogram/miniprogram/pages/activity/{activity.ts,.json,.wxml,.wxss}` [N]
  - `miniprogram/miniprogram/pages/bullet/{bullet.ts,.json,.wxml,.wxss}` [N]
- **依赖**：MP-1（联调依赖 BE-3）
- **验收**：
  - 活动页：名称/倒计时/奖品/描述/参与按钮/中奖弹窗/4 态/缩放动画/连点 5 次隐藏入口（P0-5.4、C5~C13）。
  - 弹幕页：发送（默认「新婚快乐~」）、分页 20、下拉刷新、上拉加载、顶部轮播、图片预览、setting 展示（P0-5.5、C14~C21）。
  - 4 态依据 `body.code` 0/1/2/3 渲染（C11）。

### MP-3 管理端页面（P0）
- **涉及文件**：
  - `miniprogram/miniprogram/pages/mine/{mine.ts,.json,.wxml,.wxss}` [N]
  - `miniprogram/miniprogram/pages/manage/{manage.ts,.json,.wxml,.wxss}` [N]
  - `miniprogram/miniprogram/pages/mine/activityManage/*`、`bulletManage/*`、`imageManage/*` [N]
- **依赖**：MP-1（联调依赖 BE-3）
- **验收**：
  - 登录页密码登录 → 存 `adminToken` → 跳管理首页（P0-5.6、C22）；密码错误提示「密码错误」。
  - 管理首页三子页跳转（P0-5.7、C23）。
  - 中奖人管理（列表+搜索+isget 开关）；弹幕管理（分页 flag=0 + 禁用/启用）；轮播图管理（列表/上传/删除/推送）（P0-5.8~5.10、C24~C31）。
  - 管理接口均携带 `adminToken`。

### 收尾（贯穿各任务）
- 旧目录 `H5/`、`bigScreen/`、`activity-miniProgram/` 用 `git rm -r` 移除（P0-6.2）。
- 根 `README.md` 更新部署说明（P2-4，可选）。

---

## 9. 依赖包清单

### 9.1 后端 `pom.xml`（新增）

```xml
<!-- JWT（0.12.6 三件套） -->
<dependency>
  <groupId>io.jsonwebtoken</groupId><artifactId>jjwt-api</artifactId><version>0.12.6</version>
</dependency>
<dependency>
  <groupId>io.jsonwebtoken</groupId><artifactId>jjwt-impl</artifactId><version>0.12.6</version><scope>runtime</scope>
</dependency>
<dependency>
  <groupId>io.jsonwebtoken</groupId><artifactId>jjwt-jackson</artifactId><version>0.12.6</version><scope>runtime</scope>
</dependency>
<!-- H2（test，无 MySQL 也能验证） -->
<dependency>
  <groupId>com.h2database</groupId><artifactId>h2</artifactId><scope>test</scope>
</dependency>
```
> `spring-boot-starter-test`（含 JUnit5/MockMvc/Mockito）已存在，无需新增。**不新增 `spring-boot-starter-security`。**

### 9.2 前端 `web/package.json`（最小化）

```jsonc
{
  "dependencies": {
    "next": "14.2.5",
    "react": "^18.2.0",
    "react-dom": "^18.2.0"
  },
  "devDependencies": {
    "typescript": "^5.3.3",
    "tailwindcss": "^3.4.4",
    "postcss": "^8.4.38",
    "autoprefixer": "^10.4.19",
    "@types/react": "^18.2.79",
    "@types/react-dom": "^18.2.25",
    "@types/node": "^20.12.7",
    "eslint": "^8.57.0",
    "eslint-config-next": "14.2.5"
  }
}
```
> 说明：**不引入** axios / swiper / fullpage / jquery / tsparticles / howler / animate.css。请求用 `fetch`，WS 用原生 `WebSocket`，动画用 CSS + React。`jweixin-1.6.0.js` 通过 `<script>` 动态注入（不入 npm 依赖）。

### 9.3 小程序 `miniprogram/package.json`

```jsonc
{
  "dependencies": {
    "tdesign-miniprogram": "^1.1.7",
    "dayjs": "^1.11.10"
  },
  "devDependencies": {}
}
```
> 决策：**不新增 `miniprogram-api-typings`**，改为**沿用旧项目 vendored 的 `typings/`**（已随仓库存在），避免 npm 网络/安装脆弱性（配合 §15 的 Windows 安装注意事项）。若团队更偏好标准 typings，可选加 `miniprogram-api-typings@^3.12.2` 作为 devDependency，但非必需。

---

## 10. 共享知识（跨文件约定）

1. **统一响应体**：`{ code, msg, data }`；成功码恒为 `200`。`code<0` 为业务失败。**例外**：`getActivityStatus` 成功时 `code∈{0,1,2,3}` 为业务语义码（HTTP 200）。
2. **错误码语义**：`200` 成功；`400` 通用失败；`401` 未授权（登录失效）；`403` 无权访问；`404` 资源不存在；`500` 服务器错误；业务负码：`-1` 通用失败/用户不存在、`-2` 操作失败、`-3` 密码错误或用户已禁用、`-300` 参数校验失败、`-4` 内容不合规（预留）。
3. **时间格式**：统一 `yyyy-MM-dd HH:mm:ss`，时区 **GMT+8**（后端 Jackson 已配置；前端直接用字符串，不做时区换算）。
4. **路由约定**：`/invitation`（移动端）、`/screen`（16:9 大屏）、`/`（重定向 `/invitation`）。小程序分包：无（页面少，`app.json` pages 平铺）。
5. **命名约定**：DB 列下划线 → Java/TS 驼峰；DTO 字段名必须与旧 JSON 完全一致（`prizeList`/`nickName`/`avatarUrl`/`isUserBan`）。
6. **环境变量**：`NEXT_PUBLIC_API_BASE_URL`（如 `http://localhost:8888`）、`NEXT_PUBLIC_WS_URL`（如 `ws://localhost:8888/ws/weddingShow`）。小程序三环境：`baseUrl.ts` 按 `envVersion` 切换 `develop/trial/release`。
7. **鉴权头**：`Authorization: Bearer <token>`；CORS 放行 `Authorization`。
8. **TypeScript 类型共享**：Web 内 `src/types/` 单一真源；小程序复制同构 `ResEntity<T>`（无法跨工程直接引用，保持字段一致即可）。
9. **代码风格**：Web 用 ESLint（`next/core-web-vitals`）+ 2 空格；Java 沿用现有风格（Lombok + `@Accessors(chain=true)`）；小程序沿用 `noUnusedLocals/noImplicitAny` 严格模式。
10. **构建脚本可重复执行**：所有脚本（含迁移、构建）需幂等，可反复运行不产生副作用。

---

## 11. 实现注意事项（Windows / 环境）

1. **npm 安装与构建用 PowerShell/cmd**：Git Bash 下 `npm install` 生成的 `node_modules/.bin` **缺少 `.cmd` wrapper**，且可能缺 `@rollup/rollup-win32-x64-msvc` 原生包（Next/构建会报 `Cannot find module @rollup/rollup-win32-x64-msvc`）。
   - 做法：在 **PowerShell** 中执行 `npm install`；如仍缺原生包，执行 `npm i @rollup/rollup-win32-x64-msvc --save-dev --ignore-scripts` 或 `npm install --force`。
   - 不要用 `rm -rf node_modules`，如需重装用 `Remove-Item -Recurse -Force node_modules`（PowerShell）。
2. **环境变量污染规避**：Spring Boot 会把环境变量 `SERVER_PORT` 映射到 `server.port`。启动时**显式传参**覆盖：`java -jar app.jar --server.port=8888`；或 `mvn spring-boot:run -Dspring-boot.run.arguments=--server.port=8888`。文档与脚本统一显式指定 `8888`。
3. **删除旧目录必须用 `git rm -r <dir>`**（不要 `rm -rf`），保证删除进入暂存区、可回滚、可审计。
4. **构建/测试脚本幂等**：`mvn -q test`、`mvn -q -DskipTests package`、`npm run build`、`npx tsc --noEmit` 均可重复执行。
5. **无 MySQL 验证路径**：后端单测使用 H2（`application-test.yaml`）；`@SpringBootTest` 上下文需能加载（`@MockBean` 掉需要 DB 的依赖，或用 `@WebMvcTest` 切片 + Mock Service）。前端 `next build`、`tsc --noEmit` 必须通过；小程序 `tsc --noEmit` 通过。
6. **微信 JS-SDK**：`/invitation` 需**动态注入** `https://res.wx.qq.com/open/js/jweixin-1.6.0.js`；`wx.config` 参数来自 `getH5Config`。真机分享需公众号后台配置 JS 安全域名（PRD Q7，部署方提供）。
7. **`static/` 移除**：后端 `resources/static/` 连同验证文件一并删除（D33）；前端静态资源归 `web/public/`。
8. **图片上传 size**：后端 `multipart` 限制保持 `max-file-size:100MB / max-request-size:1000MB`；小程序上传用 `wx.uploadFile`，`name='file'`，注意注入 `Authorization` 头。

---

## 12. 待明确事项

| # | 事项 | 现状/风险 | 建议默认值 |
| --- | --- | --- | --- |
| 1 | ~~**`activity_win.is_get` 列缺失**~~ **（已解决）** | 仓库原 `wedding_show.sql` 未声明 `is_get`，但 Domain 与 `/manage/isget` 依赖它 | **本次已在 `wedding_show.sql` 补齐该列**（`is_get tinyint(1) NULL DEFAULT NULL COMMENT '是否已领取'`）。Domain 未改动，表结构与代码现一致，全新库可直接部署（无需再手工 `ALTER TABLE`） |
| 2 | 登录 Token 放 `data` 还是新增顶层字段 | 需保证前端易解析 | **放 `data` 对象**：`{token, openid?, role, expiresIn}` |
| 3 | 小程序是否保留 `activityApi.getBulletsByOpenid` | 新契约下仍可用（USER Token） | **保留**（弹幕页未直接调用，但契约保留） |
| 4 | 大屏是否显示连接角标 | P1-5 要求 | **显示**（`ConnectionBadge`，右上角） |
| 5 | 小程序 scss→wxss 转换方式 | 原生小程序不编译 scss | **直接产出 `.wxss`**，不引入额外构建链 |
| 6 | `application-prod.yaml` 是否需要 | 原项目 `active: prod` 但无该文件 | **创建模板文件**，密钥占位，实际值由部署方注入 |
| 7 | 小程序 `typings` 来源 | 旧项目 vendored | **沿用 vendored `typings/`**，不新增 npm 包 |
| 8 | 根 `README.md` 更新 | P2-4 可选 | 收尾任务中更新（低优先级） |

---

## 附录：任务依赖图

```mermaid
graph TD
  BE1[BE-1 后端基础设施与依赖] --> BE2[BE-2 JWT 鉴权体系]
  BE2 --> BE3[BE-3 接口鉴权改造与契约回归]

  BE1 --> FE1[FE-1 Next.js 基础设施+共享层]
  FE1 --> FE2[FE-2 邀请函 /invitation]
  FE1 --> FE3[FE-3 大屏 /screen]

  BE1 --> MP1[MP-1 小程序基础设施+请求鉴权层]
  MP1 --> MP2[MP-2 活动页+弹幕页]
  MP1 --> MP3[MP-3 管理端页面]

  BE3 -. 联调验收 .-> FE2
  BE3 -. 联调验收 .-> FE3
  BE3 -. 联调验收 .-> MP2
  BE3 -. 联调验收 .-> MP3

  classDef be fill:#e8f0ff,stroke:#4a6cff;
  classDef fe fill:#e9f7ef,stroke:#27ae60;
  classDef mp fill:#fdf3e8,stroke:#e67e22;
  class BE1,BE2,BE3 be;
  class FE1,FE2,FE3 fe;
  class MP1,MP2,MP3 mp;
```

---

*（本文档为架构设计 + 施工任务分解，不含业务代码实现。）*
