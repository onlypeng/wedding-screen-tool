# 12 · 小程序与后端/管理台关联优化（site.mini 配置链路 + 头像直链 + 交互修复）

> 文档类型：增量设计文档（需求背景 + 架构契约 + 验收合编）
> 版本：v1.0
> 关联技能：wechat-miniprogram（小程序端规范）、zxh-springboot-patterns（后端分层规范）
> 状态：已实施（后端编译通过、34 条相关测试全绿、小程序 tsc 0 错）

---

## 1. 需求背景

原指令：「优化完善小程序与当前项目关联，优化交互」。

改造前小程序与本项目后端是**弱关联**：

| # | 问题 | 后果 |
| --- | --- | --- |
| 1 | 活动码写死 `activityCode = "timePrize"` | 管理台换活动后小程序查的还是旧活动 |
| 2 | 全部文案/配色写死在小程序源码 | 改一句话就要发版 |
| 3 | `<image>` 走整包 Base64 的 `/image/list` | 现场 25 张图实测 62 MB 流量 |
| 4 | 用户头像是 `wx.getUserProfile` 的本地临时路径（`wxfile://`） | 该 API 已被微信停用；临时路径随会话销毁，也**给不了大屏** |
| 5 | 一批交互缺陷（定时器泄漏 / NaN 倒计时 / 缺 catch / 连点重复提交 / 删除无确认 / `t-upload` 重复上传 / `wx.uploadFile` 误判成功…） | 见 §5 逐项 |

## 2. 改动总览

### 2.1 后端（`server/weddingServer`）

| 文件 | 改动 |
| --- | --- |
| `meta/SiteConfigProp.java` | 新增 `Mini` 配置组（`Act` 8 字段 + `Bul` 6 字段），默认值与 DTO 一致 |
| `dto/PublicConfigDto.java` | `MiniAct` 补 `okText` / `missedText` |
| `service/SitePublicConfigService.java` | `effective()` 插入 `miniConfig()`：逐字段 `isNotBlank` 过滤后才覆盖 |
| `resources/application.yaml` | 新增 `site.mini.activity.*` / `site.mini.bullet.*` 默认值 |
| `service/ImageService.java` | 新增 `GROUP_AVATAR` + `excludeAvatar()`（同时排除 `'avatar'` 与 NULL，保历史行）；抽出 `saveImageEntity()` |
| `controller/wx/WXLoginController.java` | 新增 `POST /wx/avatar`（2MB / MIME 校验 / 落 avatar 分组 / 写回 `user.avatar_url` / 删旧图） |
| `dto/WXUserInfoDto.java` | `avatarUrl`/`nickName` 从 `@NotBlank` 放宽为 `@Size`（省略 = 不改） |
| `service/wx/WXService.java` | `login()` 逐字段判空，两类都没传才 `return false` |

### 2.2 小程序（`miniprogram/miniprogram`）

| 文件 | 改动 |
| --- | --- |
| `utils/configApi.ts`（新建） | `/config/public`、`/config/screen-state` 拉取（短超时、静默失败） |
| `utils/siteConfig.ts`（新建） | 配置中心：`FALLBACK` 兜底 + 60s TTL 缓存 + 单飞 promise；导出 `activityCode()` / `miniActivity()` / `miniBullet()` / `brand()` / `bulletFeatureOn()` / `resolveUrl()` 等 |
| `utils/common.ts` | `getUserProfile` 单例 → `hasProfile()` / `saveNickName()` / `uploadAvatar()`（`wx.uploadFile` 手动看 `statusCode` + 解析 body） |
| `utils/request.ts` | `RequestConfig` 支持 `timeout` |
| `utils/bulletApi.ts` | 轮播数据改 `/image/screen-list`（元信息，非 Base64） |
| `utils/manage/imageManageApi.ts` | 列表改 `/image/screen-list`；`uploadImage` 改为永远 resolve 的 `{ok,msg}`（reject 会短路 `Promise.all`） |
| `pages/activity/*` | 全文案/配色/背景图走配置；`joinText` 逐字数组化；倒计时 NaN 兜底；参与防连点；开奖前先问真实状态；定时器清理 |
| `pages/bullet/*` | 弹幕开关轮询（15s）+ 关闭横幅；头像直链；分页到底判据；发送校验链 |
| `pages/mine/mine/*` | `open-type="chooseAvatar"` + `type="nickname"` 头像昵称填写能力；管理入口 tabBar 化 + 登录态守卫 |
| `pages/mine/imageManage/*` | `t-upload` 只传新图（`dispatched` 去重）；删除二次确认；缩略图 `/image/thumb/{id}?w=480` |
| `pages/mine/activityManage/activityManage.ts` | 活动码改走 `activityCode()`（先缓存查、配置到位复查） |
| `app.json` | tabBar 第三项「我的」（`img/user.png`），`selectedColor` 纯红 → 主题色 `#f2786d` |

## 3. 关键契约

### 3.1 `site.mini` 配置链路（公开配置「三处必改」铁律的实例）

新增配置字段必须同时改：

1. `PublicConfigDto.Mini`（对外下发模型）
2. `SiteConfigProp.Mini`（站点设置存储模型）
3. `SitePublicConfigService.effective()`（合并逻辑）

漏任何一处 → 管理台能存但 `/config/public` 不回，大屏/小程序永远拿默认值。

**空串语义**：`site.mini` 各字段「空串 = 用小程序内置的那份」。因此 `miniConfig()` 必须逐字段 `StringUtils.isNotBlank` 过滤后才覆盖 DTO 默认值——否则管理台没碰小程序栏就保存，会把全部文案冲成空白。`bgImage` 例外（`defaultString`，空串有「不要背景图」语义）。

小程序侧 `siteConfig.ts` 的 `FALLBACK` 与后端三处默认值**逐字段一致**（改默认值要四处同步）。

### 3.2 `POST /wx/avatar`

- 鉴权：`Authorization: Bearer <USER token>`（`AuthContext.getOpenid()`）
- 校验链：用户存在 → 未禁用 → 文件非空 → `contentType` 以 `image/` 开头 → ≤ 2MB
- 行为：落库到 `image` 表 `avatar` 分组 → 写回 `user.avatar_url = /image/raw/{id}` → 删旧头像图（失败不影响主流程）
- 响应：`{code:200, msg:"上传成功", data:"/image/raw/{id}"}`；业务失败走 `RGenerator.resCustom`（-1/-2/-6）

### 3.3 图片三直链（替代整包 Base64）

| 端点 | 用途 | 量级 |
| --- | --- | --- |
| `/image/screen-list` | 列表元信息（id/文件名/分组/大屏可用…） | 几 KB |
| `/image/raw/{id}` | 原图（大屏、头像、预览），可缓存 | 单张 |
| `/image/thumb/{id}?w=480` | 列表缩略图（管理格子） | 单张小图 |

`getImages()` 与 `screenListMeta()` 共用 `excludeAvatar()` 过滤——两个列表的**顺序有契约**（大屏按下标取张），不能各自实现。

### 3.4 微信头像/昵称能力更替

`wx.getUserProfile` 已停用 → 改用官方「头像昵称填写能力」：

- 头像：`<button open-type="chooseAvatar" bindchooseavatar>` → 拿到**本地临时路径** → 立即 `uploadAvatar()` 换服务端直链（临时路径既会失效也给不了大屏）
- 昵称：`<input type="nickname">` → `saveNickName()`
- 服务端 `WXUserInfoDto` 因此放宽为「省略 = 不改」，两类都没传才非法

### 3.5 `wx.uploadFile` 的坑

`success` 回调只代表 HTTP 往返通了（401/500 也进 success），且 `res.data` 是**字符串**。统一处理：先看 `statusCode`，再 `JSON.parse(body)` 看 `code`。`t-upload` 的 `e.detail.files` 是「当前全部文件」而非「本次新增」，遍历上传必须自带去重。

## 4. 配置字段清单（`screen.mini` 分组）

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `mini.activity.title` | 「甜蜜时刻 · 幸运抽奖」 | 活动页标题 |
| `mini.activity.joinText` | 「点击参与」 | 参与按钮（逐字跳动渲染） |
| `mini.activity.joinedText` | 「已参与，静候佳音~」 | 已参与按钮文案 |
| `mini.activity.winText` / `loseText` | 「恭喜中奖」/「差一点点」 | 开奖弹窗 |
| `mini.activity.okText` | 「好的」 | 中奖弹窗按钮 |
| `mini.activity.missedText` | 「哎呀，手速慢了~」 | 已开奖未参与的兜底文案 |
| `mini.activity.accent` | `#f2786d` | 主题强调色 |
| `mini.activity.bgImage` | （空） | 活动页背景图（空 = 内置 wedding.jpg） |
| `mini.activity.showPrizeList` | `true` | 是否展示奖品列表 |
| `mini.bullet.placeholder` / `sendText` | 「送上祝福」/「发送」 | 输入框 |
| `mini.bullet.emptyText` / `offText` | 「还没有弹幕」/「弹幕通道已关闭」 | 空态/关闭横幅 |
| `mini.bullet.accent` | `#f2786d` | 弹幕页强调色 |
| `mini.bullet.showSwiper` | `true` | 顶部轮播开关 |

另消费 `brand`（标题/新人名）、`features.sendBullet`（总开关，缺省 true）、`/config/screen-state` 的弹幕运行态开关（15s 轮询，司仪关闸宾客侧 15s 内感知）。

## 5. 交互修复清单

| # | 缺陷 | 修法 |
| --- | --- | --- |
| 1 | `setInterval` 未在 `onUnload/onHide` 清理 | 两个页面全部补齐，`onShow` 先停旧再起新 |
| 2 | 倒计时 NaN（日期解析失败永久 00:00） | `Number.isFinite` 兜底 |
| 3 | 缺 catch / 缺 Loading | 请求统一 Loading，错误 Toast + 重试入口 |
| 4 | 连点重复提交（参与/发弹幕/推送） | `joining`/`busy`/`pushing`/`saving` 状态位 + 2s 节流 |
| 5 | 列表到底无判据 | `hasMore = rows.length >= pageSize` + 底部提示 |
| 6 | 弹幕关闭时静默隐藏输入框 | `offText` 横幅明示原因 |
| 7 | `t-upload` 重复上传全部文件 | `dispatched` Set 只传无 `id` 的新图 |
| 8 | `wx.uploadFile` 把 200 当业务成功 | 见 §3.5 |
| 9 | 删除照片无确认 | `wx.showModal` 二次确认（本地图除外） |
| 10 | 管理入口 `navigateTo` 到 tabBar 页失败 | `switchTab` + 反馈 |
| 11 | 中奖名单查错活动 | 活动码走 `activityCode()`（§2.2） |

## 6. 验收记录

| 项 | 结果 |
| --- | --- |
| 后端编译 `mvn -o -q compile` | 0 错 |
| `WXLoginControllerTest`（login 语义 + /wx/avatar） | 6/6 通过 |
| `MediaControllerTest`（图片列表/分组过滤） | 14/14 通过 |
| `MediaLibraryControllerTest`（媒体库） | 14/14 通过 |
| 小程序 `tsc -p tsconfig.json --noEmit`（strict + noUnusedLocals） | 0 错（修掉 `bullet.ts` 未用 import） |
| 写死 `"timePrize"` 全局扫描 | 仅剩 `siteConfig.ts` FALLBACK 兜底（设计如此） |

**未覆盖**（需真机/开发者工具人工走查）：微信开发者工具真机预览、`chooseAvatar` 真机授权流程、现场大屏联调。

## 7. 后续建议

- 管理台「小程序文案」编辑器：`site.mini` 已具备存储与下发能力，管理台 UI 可后续补一个分组编辑卡（本次未做，改配置可暂用接口/数据库）。
- `imageManage` 批量上传失败重试按钮（当前是汇总提示后需重新选择）。
