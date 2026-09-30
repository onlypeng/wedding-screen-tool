# WeddingShow Web（Next.js 单体前端）

将原 `H5/`（婚礼邀请函，原生 JS + fullpage）与 `bigScreen/`（大屏，Vue3 + Swiper + tsparticles）收敛为一个 Next.js 14（App Router）单体应用。

## 路由

| 路由 | 说明 |
| --- | --- |
| `/` | 重定向到 `/invitation` |
| `/invitation` | 婚礼邀请函（移动端，7 屏整页翻页） |
| `/screen` | 大屏（16:9，照片轮播 + 弹幕 + 星光背景） |
| `/admin` | 管理后台（中奖人 / 弹幕 / 轮播图 / 设置） |

## 技术栈

- Next.js 14.2.5（App Router）+ React 18 + TypeScript + Tailwind CSS 3.4
- 请求层：原生 `fetch`（`src/lib/request.ts`）
- 实时通信：原生 `WebSocket`（`src/lib/ws.ts`，5s 自动重连 + 订阅模型）
- **不引入** axios / swiper / fullpage / jquery / tsparticles / howler / animate.css 等旧库

## 环境变量

复制 `.env.example` 为 `.env.local`：

```
NEXT_PUBLIC_API_BASE_URL=http://localhost:8888
NEXT_PUBLIC_WS_URL=ws://localhost:8888/ws/weddingShow
```

## 开发与构建（Windows 请使用 PowerShell）

```bash
npm install
npm run dev        # http://localhost:3000
npx tsc --noEmit   # 类型检查
npm run build      # 生产构建
```

> 注意：在 Git Bash 中 `npm install` 可能缺少 `node_modules/.bin/*.cmd` wrapper，导致构建失败，请使用 PowerShell/cmd。

## 微信分享

`/invitation` 会动态注入 `https://res.wx.qq.com/open/js/jweixin-1.6.0.js`，并调用后端
`GET /wxconfig/getH5Config?url=<当前完整地址>` 获取签名与分享四要素（title/desc/imgUrl/link）。
真机分享需在公众号后台配置 JS 安全域名。

## 管理后台（`/admin`）

管理密码由后端 `admin-password` 配置项决定，登录后签发 ADMIN Token（有效期 2 小时，无 refresh，
过期后由页面统一 401 分流打回登录表单并提示「登录已过期」）。

| Tab | 功能 | 后端接口 |
| --- | --- | --- |
| 中奖人 | 名单 + 前端搜索 + 「已领取」开关（乐观更新，失败回滚） | `GET /activity/getActivityWinList`、`GET /manage/isget` |
| 弹幕管理 | 20/页加载更多；禁用需二次确认，解禁直接执行 | `GET /bullet/getBulletList`、`GET /bullet/banUserByBulletId` |
| 轮播图 | 九宫格（lazy + cover）、多选串行上传、删除确认、推送刷新大屏 | `GET /image/list`、`POST /image/upload`、`GET /image/deleteImage`、`GET /image/sendImgsToDisplay` |
| 设置 | 只读展示「允许发弹幕」总开关 | `GET /manage/setting` |

说明：

- 「推送刷新大屏」依赖大屏在线（`/screen` 的 WS 连接）；大屏未连接时后端返回 `code=-1`，页面会如实展示后端消息。
- 上传走 `multipart/form-data`（字段名 `file`），前端仅做 `accept="image/*"` 软限制，超过 20MB 仅提示不拦截（后端上限 100MB）。
- `GET /image/list` 返回全量 Base64 大图，页面已做懒加载 + 固定格子 cover + 切 Tab 即卸载的内存控制；如现场图片量大（>50 张），建议后续为后端增加分页/缩略图能力（独立需求）。
- 管理接口请求头统一携带 `Authorization: Bearer <adminToken>`，Token 读写收敛在 `src/lib/request.ts`。
