## 👩‍❤️‍👨👩‍❤️‍👨WeddingShow-婚庆项目👩‍❤️‍👨👩‍❤️‍👨

> 2023年10月11日更新：我在2023年10月已完成婚礼，项目也在我的婚礼上使用过了，稳定无BUG，亲友们也在积极参与，也调动了大家的热情，也为婚礼添加了一些不同的元素。
>
> 开源本项目，欢迎大家fork，star
>
> 有BUG欢迎提issue

> ✨重构说明：项目已由「四端分仓」重构为「Web 单体（Next.js）+ 原生小程序 + 单一后端」的结构。
> 原独立的 `H5/`、`bigScreen/`、`activity-miniProgram/` 已分别合并进 `web/` 与 `miniprogram/`，并统一改用 **JWT（`Authorization: Bearer`）** 鉴权。

---

## 🗂 项目结构

| 文件夹                    | 语言/框架                | 项目说明                                                            |
| ------------------------- | ------------------------ | ------------------------------------------------------------------- |
| 🚀`web/`                   | Next.js 14 / React 18 / TS | Web 单体：`/invitation` 婚礼邀请函（H5）+ `/screen` 大屏（轮播弹幕） |
| 🚀`miniprogram/`           | 原生小程序 / TS          | 婚庆抽奖活动、发送弹幕、后台管理的小程序                            |
| 🚀`server/weddingServer/`  | Java 17 / Spring Boot 3  | 后台服务（含 JWT 鉴权、WebSocket 大屏推送）                         |
| 🚀`docs/`                  | Markdown                 | 需求文档（PRD）与系统架构设计文档                                   |
| 🚀`wedding_show.sql`       | MySQL                    | 数据库结构                                                          |

> 邀请函页面 fork 自 Github 开源项目，进行了部分优化修改，添加了微信分享卡片效果展示。

架构分层与 API 契约详见 [`docs/02-architecture.md`](docs/02-architecture.md)，需求详见 [`docs/01-prd.md`](docs/01-prd.md)。

---

### 🌈部署说明

## ✅Web 单体（`web/`，Next.js）

路由：`/` → 重定向到 `/invitation`；`/invitation` 婚礼邀请函；`/screen` 大屏轮播与弹幕；`/admin` 管理台（大屏控制台 + 统一媒体库）。

🥰启动说明（在 `web/` 目录下执行）：

```bash
npm install        # 安装依赖
npm run dev        # 开发模式（默认 http://localhost:3000）
npm run build      # 生产构建
npm run start      # 启动生产服务（默认 3000 端口）
```

🥰需要进行修改的地方：环境变量（复制 `.env.example` 为 `.env.local`）

```bash
# web/.env.local
NEXT_PUBLIC_API_BASE_URL=http://192.168.1.24:8888   # 后端 REST 地址，勿加 /api 前缀
NEXT_PUBLIC_WS_URL=ws://192.168.1.24:8888/ws/weddingShow  # 后端 WebSocket 地址
```

> 邀请函的微信分享卡片依赖后端 `getH5Config` 签名与公众号 JS 安全域名，需在后端配置 `share.*` 与公众号 `app-id/app-secret`（见后文后端配置），并在微信后台设置 JS 安全域名为你的部署地址。

### 🎛 管理台（`/admin`）

登录后进入管理台（沿用后端 `admin-password` / JWT 鉴权）。除活动、奖项、选手、弹幕、用户等既有页签外，提供两大核心操作台：

**统一媒体库（`媒体库` 页签）** —— 音乐 / 图片 / 视频**三子库严格分离**（音乐/视频走 `media`、图片走 `image`），共用同一套工具栏与批量内核：

- 上传（可多选、串行）、下载、单条编辑、删除（二次确认）；
- **分组**（单选归属，含 `全部分组` 兜底）与**标签**（多选 chips，需同时命中）筛选，搜索框可搜“名称 / 文件名 / 分组 / 标签”；
- 支持「新建分组 / 新建标签并就地应用到已勾选项」（未勾选时无法创建）；
- **批量模式**：全选当前可见项、批量编辑（分组 / 标签 / 是否进大屏）、批量下载、批量删除；
- 图片子库额外提供「一键推送刷新大屏」，通知大屏图片墙即时刷新。

**大屏控制台（`大屏控制` 页签）** —— 页头快捷 + 状态带 + **6 张实时卡片**：

- 页头快捷：⟳ 刷新状态、📋 复制大屏地址、📦 缓存大屏资源、🧹 清理缓存、🔒 大屏密码；右侧显示「实时通道正常 / 实时通道异常 · 5s 轮询中」；
- 6 张卡（网格，响应式 3 → 2 → 1 列）：**预览** → **现场快捷** → **环节编排（cue）** → **图片** → **音乐** → **视频**；预览卡内含 2×2 **状态带**（大屏连接 / 观众弹幕 / 控制器生命周期 / 活动）；
- **缓存同步与清理**：📦「缓存大屏资源」通知在线大屏预取照片墙 / 音乐 / 视频（幂等、只补差额），随后短时轮询显示进度（`同步中 n/N` → `完成 n/N`）；🧹「清理缓存」带二次确认，可勾选 **「连本机一起清理」**（不勾选=只清在线大屏；勾选=连管理台浏览器本机缓存一并清除——本机与大屏同源，缓存是同一份桶）。

### 🖥 大屏（`/screen`）

- **动态背景 6 预设**：`none / stars / hearts / petals / bokeh / snow`（未知值一律回落 `stars`，容错优先）；
- **照片墙 4 模板**：`full / frame / polaroid / kenburns`；**切换动画**：`fade / slide / cube / flip / coverflow + random`；
- **随机入场特效**：`random` 模式下为每张照片随机挑选入场动画（`fx-zoom / fx-slide-left / fx-slide-right / fx-rot / fx-blur / fx-drop / fx-flip / fx-heart`，相邻两张不重复）；
- **断网占位提示**：离线（WS 断连 >5s 或浏览器 `navigator.onLine === false`）且当前照片直链与 Base64 兜底都取不到时，显示「网络已断开 · 正在重连」占位层；恢复联网自动撤下并重新拉取。

### 💌 邀请函（`/invitation`）

- 7 屏纵向翻页（触摸 / 滚轮），逐屏入场动画；支持 **二次退场（`data-sec`）**：元素入场后停留 `data-sectime` 再切退场关键帧（`zoomOut` / `flipOutY` / `bounceOutUp` …；`flashing` / `pulseing` / `shake` 为循环退场），离屏/重进从 0 重放；
- 首屏加载花字为**打字机**逐字输出（`Typewriter`，复刻原 `Printer.print` 节奏，带闪烁光标）。

## ✅小程序（`miniprogram/`，原生微信小程序）

发弹幕，送祝福，参与抽奖~（弹幕是所有发布人都会显示）

> 📮 弹幕发送限制：单条**最多 60 字**，同一用户两次发送**间隔至少 2 秒**。小程序端做预校验，服务端（`BulletSendGuard`）**同样强制兜底**，客户端绕过校验也会被拒（超长/过频返回非 200 业务错误码）。

**🎯连续在 1s 内点击小程序“首页”的“开奖倒计时”文字 5 次可以进入管理后台，输入密码即可进行中奖人查看、用户禁用、禁止发送弹幕、轮播图修改操作。**

🥰启动说明：
1. 下载微信开发者工具
2. 申请 appid
3. 微信后台获取 appid 对应的 secret，填入后端 yaml（见后文）
4. 用微信开发者工具打开仓库根目录下的 **`miniprogram/`**（工程根，`project.config.json` 已配置 `miniprogramRoot: ./miniprogram/`）

> `miniprogram/miniprogram/miniprogram_npm/` 为已在旧工程构建好的 npm 产物（tdesign-miniprogram、dayjs），已随仓库提供，开箱可运行；如需重建，可在开发者工具中执行「工具 → 构建 npm」。

🥰需要修改的地方：接口地址 `miniprogram/miniprogram/utils/baseUrl.ts`（按小程序版本 `envVersion` 自动切换三环境）

```ts
const GDEnvs: Record<string, string> = {
    develop: 'http://192.168.1.24:8888', // 开发版
    trial: 'http://192.168.1.24:8888',   // 体验版
    release: 'https://XXXXX.com',        // 正式版（部署方替换）
}
```

## ✅后端（`server/weddingServer/`，Spring Boot 3）

🥰启动说明：
1. Maven 加载依赖
2. 启动 Spring Boot 项目
3. 默认端口 8888

> ⚠️ 若环境变量中存在 `SERVER_PORT`，Spring Boot 会覆盖 `server.port`，请显式指定端口启动：
> `java -jar weddingServer-0.0.1-SNAPSHOT.jar --server.port=8888`

🥰需要修改的地方：`application.yaml` 激活相应 profile

```yaml
spring:
  profiles:
    active: prod
```

以及对应 `application-{profile}.yaml` 中的参数（数据库、微信、分享、管理密码、JWT）：

```yaml
spring:
  datasource:
    #测试环境
    url: jdbc:mysql://localhost:3306/wedding_show?serverTimezone=GMT%2B8&characterEncoding=utf-8
    username: xxxxxx
    password: xxxxxx
    hikari:
      max-lifetime: 30000

# JWT 鉴权配置（secret 必须替换为强随机串，≥32 字节；请勿使用占位值上线）
jwt:
  secret: your-very-strong-random-secret-at-least-32-bytes
  user-expire: 604800   # 小程序用户 Token 有效期（秒）= 7 天
  admin-expire: 7200    # 管理端 Token 有效期（秒）= 2 小时

token:
  wechat:
    # 小程序配置
    mini-program:
      app-id: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
      app-secret: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
    # 公众号配置
    public-program:
      app-id: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
      app-secret: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# 分享 H5 配置（邀请函微信分享卡片四要素）
share:
  link: http://weddingshow.xxxxx.com/
  title: xx和xx婚礼邀请函~
  desc: 测试描述
  image-url: http://xxxx.xxxxx.com/logo.jpg

admin-password: xxxxx     # 小程序管理端登录密码
send-bullet-able: true    # 是否允许宾客发送弹幕
```

**DockerFile** 文件可以用于 docker 镜像打包。

### 🔐 JWT 鉴权说明

- 登录接口成功后返回 **Token**（放在统一响应体的 `data` 对象中）：
  - 小程序静默登录 `GET /wx/silentLogin` → `{ token, openid, role: "USER", expiresIn: 604800 }`
  - 管理端登录 `GET /manage/login` → `{ token, role: "ADMIN", expiresIn: 7200 }`
- 后续受保护请求统一在请求头携带：`Authorization: Bearer <token>`
- **小程序用户 Token 有效期 7 天，管理端 Token 有效期 2 小时；无 refresh，过期后重新登录**。
- Web 前端邀请函/大屏仅访问公开接口，无需 Token。
- 后端通过自定义 `JwtAuthFilter` + 可配置白名单实现鉴权（未使用 Spring Security）；未授权返回 `HTTP 401`。

### 🗄 数据库

- 建库脚本：`wedding_show.sql`。**注意：中奖领取状态依赖 `activity_win.is_get` 列**（已在脚本中补齐）。
- 小程序活动参数均可直接在数据库中配置，包括：

  ✨奖品列表配置　✨中奖人数配置　✨开奖时间　✨活动文字描述等

  **🎯修改位置：`activity`(活动) 和 `activity_prize`(活动奖品) 数据库表**

| 字段(activity)    | 说明                  |
| ----------------- | --------------------- |
| activity_name     | 活动名称              |
| activity_end_date | 活动结束时间,开奖时间 |
| win_num           | 中奖人数              |
| code              | timePrize ，抽奖code  |
| activity_desc     | 活动描述              |

| 字段(activity_prize) | 说明     |
| -------------------- | -------- |
| prize_name           | 奖品名称 |
| count                | 数量     |
| activity_id          | 活动id   |
| order                | 排序码   |

只需要一条活动(activity)数据，直接对应多个奖品(activity_prize)就行。(activity_prize)中的 activity_id 需要对应上 (activity) 的 id。

注意：前端获取活动的 code 默认写的是 **timePrize**，无需特别修改，保持默认就行。

---

### 🥰展示效果

<table>
  <tr>
    <td>
      <img decoding="async" src="http://static.wpaini.com/Snipaste_2023-06-30_13-52-57.png" width="100%">
    </td>
     <td>
      <img decoding="async" src="http://static.wpaini.com/bbe8e2f9fd81ee1f0a54ca79840aff0.jpg" width="100%">
     </td>
  </tr>
</table>

大屏效果：

<table>
  <tr>
      <img decoding="async" src="http://static.wpaini.com/Snipaste_2023-06-30_14-20-20.png" width="100%">
  </tr>
</table>

小程序效果：

<table>
  <tr>
      <td>
        <img decoding="async" src="http://static.wpaini.com/507e031f63a8621bb161e99df5b9e9b.jpg" width="100%">
      </td>
      <td>
        <img decoding="async" src="http://static.wpaini.com/be74c3b6dc719d13bd1b4cb16531564.jpg" width="100%">
      </td>
  </tr>
  <tr>
      <td>
        <img decoding="async" src="http://static.wpaini.com/7d130fd7cacbeadf227e0af93248cb7.jpg" width="100%">
      </td>
     <td>
        <img decoding="async" src="http://static.wpaini.com/e344c24843f35e1d2ac3bfebbeb4667.jpg" width="100%">
      </td>
  </tr>
</table>

后端截图：

<table>
  <tr>
      <img decoding="async" src="http://static.wpaini.com/Snipaste_2023-06-29_17-31-36.png" width="100%">
  </tr>
</table>

> 后记：这个项目开始是受到另一个开源项目的启发，想自己写一套自己用，感觉这样比较有意思。有需要的朋友可以拿去用，或者有更好的创意可以提建议或者PR

**如果以上说明看了之后依然觉得麻烦，可以给发邮件联系我，有偿帮忙部署**
