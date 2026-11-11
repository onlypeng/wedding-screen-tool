# 婚礼大屏工具

> 把「请柬 · 现场大屏 · 宾客互动 · 后台控制」收进一套系统的婚礼现场工具。

婚礼现场通常要同时跑好几摊：给亲友发的 H5 请柬、投影上的照片墙与弹幕、宾客扫码参与的抽奖/互动，
以及一个能把这些串起来的后台。**婚礼大屏工具**把四端做成一个仓库、一个后端、一套配置：

| 端 | 入口 | 说明 |
| --- | --- | --- |
| 💌 邀请函 | `/invitation` | 手机竖屏逐屏动画请柬，9 套模板，支持照片槽位、地图导航、微信分享、私密口令、出席回执 |
| 🖥 现场大屏 | `/screen` | 照片墙 + 弹幕 + 互动玩法，投到投影/电视上，由管理台实时控制 |
| 🎛 管理台 | `/admin` | 大屏控制台、统一媒体库、邀请函编辑器、小程序数据（抽奖 / 弹幕 / 用户） |
| 📱 小程序 | `miniprogram/` | 抽奖、发弹幕、摇一摇 / 答题 / 投票 / 接喜等现场玩法 |
| ⚙️ 后端 | `server/weddingServer/` | 配置中心、媒体库、图片管道、WebSocket 推送、JWT 鉴权、微信登录与分享签名 |

---

## 目录

- [功能一览](#功能一览)
- [技术栈](#技术栈)
- [仓库结构](#仓库结构)
- [快速开始](#快速开始)
- [配置分层](#配置分层)
- [两条必须遵守的约定](#两条必须遵守的约定)
- [验收脚本](#验收脚本)
- [常见问题](#常见问题)
- [文档索引](#文档索引)
- [许可证与来源](#许可证与来源)

---

## 功能一览

**邀请函（`/invitation`）**

- 7 屏纵向翻页（触摸 / 滚轮），逐元素入场 + 二次退场（`data-time` / `data-sec` / `data-sectime`）；
- 9 套模板：`classic`（React 逐屏）+ 8 套静态长页（`chinese / cream / film / forest / garden / ins / modern / night`）；
- 照片按「槽位」填充，支持焦点拖拽裁剪；每套模板独立照片组（切模板不互相覆盖）；
- 地点选点与一键导航（高德 / 百度双服务商，坐标系随服务商存）；
- 微信分享卡片、私密访问口令、一客一链接（`?to=称呼`）、出席回执（RSVP）。

**现场大屏（`/screen`）**

- 照片墙 4 模板（`full / frame / polaroid / kenburns`）+ 切换特效（淡入、滑动、翻页、百叶窗、擦除等）与随机模式；
- 动态背景（星空 / 爱心 / 花瓣 / 光斑 / 雪）与流星等氛围元素；
- 弹幕、摇一摇、答题、投票等互动玩法，由管理台开关；
- 断网占位、资源预取缓存、预览通道（`role=preview`，不占在线台数）。

**管理台（`/admin`）**

- 大屏控制台：预览 / 现场快捷 / 环节编排（cue）/ 图片 / 音乐 / 视频 六张实时卡；
- 统一媒体库：音乐、图片、视频三子库分离，分组与标签、批量操作、缩略图管道；
- 邀请函编辑器：模板、照片、文案、音乐、视频、地图六个页签 + 实时手机预览；
- 小程序数据：抽奖活动与中奖名单、弹幕审核、用户管理。

**小程序（`miniprogram/`）**

- 抽奖（参与 / 开奖 / 中奖名单）、弹幕发送（60 字、2 秒频控，服务端兜底）；
- 摇一摇 / 答题 / 投票 / 接喜等互动玩法；
- 头像是独立直链（`/avatar/raw/**`），不进媒体库。

---

## 技术栈

| 层 | 选型 |
| --- | --- |
| Web | Next.js 14（App Router）· React 18 · TypeScript · Tailwind CSS |
| 后端 | Java 17 · Spring Boot 3.1 · MyBatis · WebSocket · JWT |
| 数据库 | MySQL（生产）/ SQLite（本机调试 `profiles=test,sqlite`） |
| 小程序 | 原生微信小程序 · TypeScript |
| 验收 | Node 脚本 + Chrome DevTools Protocol（无头 Edge 驱动） |

---

## 仓库结构

```
wedding-screen-tool/
├── web/                        Next.js 单体（邀请函 / 大屏 / 管理台 / 静态邀请函模板）
│   ├── src/app/                路由：/invitation /screen /admin
│   ├── src/components/
│   │   ├── invitation/         经典逐屏（Section0..6 + 动画引擎）
│   │   ├── screen/             大屏渲染（照片墙、动态背景、弹幕、互动）
│   │   └── admin/              管理台（控制台 / 媒体库 / 邀请函编辑器 / 小程序）
│   ├── src/lib/                纯逻辑：配置、媒体地址、坐标换算、大屏控制台类型
│   ├── public/invite/          8 套静态邀请函模板 + 公共 JS/CSS
│   └── scripts/                验收脚本（verify-* / probe-* / shot-*）
├── server/weddingServer/       Spring Boot 后端
│   ├── src/main/java/.../      controller / service / mapper / dto / meta / security / ws
│   ├── src/main/resources/     application*.yaml（含公开配置的默认值）
│   └── src/test/resources/     sqlite profile 与建表脚本（调试库）
├── miniprogram/                原生微信小程序
├── docs/                       需求与架构文档（索引见 docs/README.md）
└── wedding_show.sql            MySQL 库结构与初始数据
```

---

## 快速开始

### 0. 环境

- Node.js ≥ 18、npm
- JDK 17、Maven 3.9
- 微信开发者工具（只有跑小程序时需要）

### 1. 后端（默认 8899）

```bash
cd server/weddingServer

# 首次：编译 + 生成依赖清单（cp.txt）
mvn -DskipTests test-compile
mvn -DskipTests dependency:build-classpath -Dmdep.outputFile=target/cp.txt

# 起本机调试后端（profiles=test,sqlite，首次启动自动建表并灌演示数据）
node run-debug-backend.cjs
```

- 就绪判定：`curl http://127.0.0.1:8899/config/public` 返回 `200`；
- 找不到 `java` 时脚本会直接提示两种解法：设 `JAVA_HOME`（推荐）或 `JAVA_BIN`；
  它按 `JAVA_BIN` → `JAVA_HOME/bin/java` → Windows 常见安装目录 → `PATH` 依次查找；
- 调试库是 SQLite（`target/` 下的文件），删掉即回到干净状态；
- 生产：`mvn -DskipTests package` 后 `java -jar`，用 `application-prod.yaml`（MySQL，结构见 `wedding_show.sql`）；
- 微信能力（小程序登录、公众号分享签名）需要真凭证，按下面任一种提供，**不进仓库**：
  - 环境变量：`WX_MINI_APPID` / `WX_MINI_APPSECRET`（可选 `WX_PUBLIC_APPID` / `WX_PUBLIC_APPSECRET`）；
  - 本地文件：`server/weddingServer/.local-secrets.json`（已 gitignore）。

### 2. 前端（默认 3000）

```bash
cd web
cp .env.example .env.local     # 按需改后端 / WS 地址
npm install
npm run dev
```

| 页面 | 地址 |
| --- | --- |
| 邀请函 | http://localhost:3000/invitation |
| 现场大屏 | http://localhost:3000/screen |
| 管理台 | http://localhost:3000/admin |

管理台密码来自后端配置：调试库默认 `test-admin-pwd`（见 `src/test/resources/application-test.yaml`）。

> 用手机或另一台设备访问时，**必须用局域网 IP**（如 `http://192.168.10.13:3000`），
> 不能用 `localhost` —— 原因见「两条必须遵守的约定」。

### 3. 小程序

用微信开发者工具打开 `miniprogram/` 目录：

1. `miniprogram/miniprogram/utils/baseUrl.ts` 改联调地址（真机需要 HTTPS 且已备案的域名，
   或在小程序里开启「不校验合法域名」调试模式）；
2. `project.config.json` 填自己的 `appid`；
3. 后端地址要能从手机访问（同一局域网 / 内网穿透 / 反向代理）。

---

## 配置分层

```
application.yaml              公共默认值（端口、JWT、公开配置的出厂值…）
application-test.yaml         test profile（调试密码、占位凭证…）
application-sqlite.yaml       sqlite 数据源 + schema/data 脚本位置
application-prod.yaml         生产 profile（MySQL、真实域名）
```

- 管理台里保存的任何设置都写进 `site_setting.public`（JSON），读取时由 `SitePublicConfigService`
  合并到出厂默认值之上；前端只认 `GET /config/public` 这一份「生效配置」。
- **新增公开配置字段要一次改 8 处**（后端 DTO / 配置 Prop / `effective()` / yaml 默认值 /
  小程序 `siteConfig.ts` / 管理台 `publicConfig.ts` / 前端类型 / 页面消费点），
  漏一处就会出现「后台能改、前端读不到」。

---

## 两条必须遵守的约定

### ① 媒体地址只给站内相对路径

照片 / 音乐 / 视频地址一律输出 `/image/raw/{id}`、`/media/raw/{id}` 这类**相对路径**，
由 `next.config.mjs` 的 rewrites 在服务端转发到后端（`/image/raw`、`/image/thumb`、`/media`、`/avatar/raw`）。

> 为什么不能拼后端绝对地址：服务端渲染时没有 `window`，拼出来是 `http://localhost:8899/...`，
> 而客户端水合时算的是当前域名。React 水合**不修正属性**，后续重渲染又会判定「没变」，
> 于是真实 DOM 永远停在 `localhost:8899` —— 本机打开一切正常，**手机打开全部裂图**。

### ② 新增后端路径要同步登记转发 + 白名单

- `web/next.config.mjs` 的 `rewrites`：漏一条就是「外网 404、本机正常」；
- 需要公开访问的接口还要同步 `jwt.white-list`（四个 yaml 各一份），并且**只登记精确路径**，
  不要写 `/invite/:path*` 这类通配 —— 会把 8 套静态模板页一起截走，整页 401 白屏。

---

## 验收脚本

`web/scripts/` 下共 100+ 个脚本，分三类：

| 前缀 | 数量 | 用途 |
| --- | --- | --- |
| `verify-*` | 72 | 端到端验收：把「已经修好的行为」钉住，改坏了立刻红 |
| `probe-*` | 36 | 排查探针：采样动画帧、量尺寸、抓网络、读像素 |
| `shot-*` | 11 | 截图脚本（改造前后对比、版式复核） |

```bash
cd web
node scripts/verify-invite-classic-fixes.mjs   # 单个跑
npm run verify:screen                          # 常用入口（见 package.json）
npm run verify:invite
```

运行前提：

1. 后端 8899、前端 3000 已启动；
2. **用局域网地址**（脚本会自动探测本机 IPv4），不要用 `localhost` ——
   `toViewerHost()` 对 `localhost` 会直连 8899、绕过 rewrites，测出来是「假绿」；
3. 脚本会自己拉起无头 Edge（不污染你的浏览器），产物落在 `web/.logs/`。

---

## 常见问题

| 现象 | 原因 / 处理 |
| --- | --- |
| 手机打开邀请函照片全裂、接口全挂 | 页面里出现了 `localhost:8899`：检查是否有人把媒体地址改回了绝对地址（见「约定 ①」） |
| 大屏一直「重连中」 | WebSocket 地址不对，或反向代理没做 upgrade（`/ws` 需要 Upgrade 头） |
| 地图能显示、搜不出地点 | 高德「Web 服务」Key 走不了 JS 插件搜索（`USERKEY_PLAT_NOMATCH`）；百度浏览器 AK 走不了 REST（`240`）。搜索/逆地理由后端 `/admin/api/map/**` 调 REST，前端失败再退回页内 JS |
| 邀请页白屏 + 控制台 `_rd` 报错 | 百度地图主脚本只在 `map.provider = baidu` 时注入，它内部的 `document.write` 会清空整页 |
| `next dev` 刚起来就退出 | `.next` 里文件较多时，Next 自清理会被 safe-delete 批量拦截；先把 `web/.next` 整体挪走再启动 |
| `mvn` 在 Git Bash 里卡住 | 用 PowerShell 跑 `mvn.cmd`（Git Bash 的 `cmd //c` 会挂住） |
| 8899 端口被占用 | 改 `web/.env.local` 与 `next.config.mjs` 的兜底端口 |
| 管理台改了照片、预览不变 | 预览走 `?__edit=1&__draft=…`；经典主题与静态模板都支持，若仍是旧图，检查是否改了别的模板的照片组 |

---

## 文档索引

`docs/` 下有 17 份 PRD 与架构文档（含大量「为什么这么改」的决策记录），完整索引见
[`docs/README.md`](docs/README.md)。最常看的几份：

- [`docs/02-architecture.md`](docs/02-architecture.md) —— 总体架构与任务分解
- [`docs/06-architecture-port.md`](docs/06-architecture-port.md) —— 邀请函 / 大屏移植与同源转发
- [`docs/08-architecture-screen-console.md`](docs/08-architecture-screen-console.md) —— 大屏控制台
- [`docs/11-architecture-media-library.md`](docs/11-architecture-media-library.md) —— 统一媒体库
- [`docs/10-effects-fidelity-audit.md`](docs/10-effects-fidelity-audit.md) —— 特效保真测绘（含踩坑复盘）

---

## 许可证与来源

- 许可证：[GPL-2.0](LICENSE)（沿用上游）。
- 邀请函的视觉与逐屏动画源自开源项目 **WeddingShow**（MSamor）。本项目在其基础上重构为
  「Web 单体（Next.js）+ 原生小程序 + 单一后端」，并补齐大屏控制台、统一媒体库、互动玩法、
  微信分享与大量稳定性修复。
- 仓库内的照片、音乐等素材仅用于演示，实际使用前请替换成自己的素材。
