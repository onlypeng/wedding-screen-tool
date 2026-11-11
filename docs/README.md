# 文档索引

功能说明见根目录 [README](../README.md)。这里是设计与决策记录（含「为什么这么做」）。

| 文档 | 内容 |
| --- | --- |
| [`01-prd.md`](01-prd.md) | 产品需求：四端能力、非目标、验收口径 |
| [`02-architecture.md`](02-architecture.md) | 总体架构：模块划分、数据流 |
| [`03-prd-admin.md`](03-prd-admin.md) · [`04-architecture-admin.md`](04-architecture-admin.md) | 管理台需求与架构 |
| [`05-prd-port.md`](05-prd-port.md) · [`06-architecture-port.md`](06-architecture-port.md) | 邀请函 / 大屏移植方案与同源转发 |
| [`07-prd-screen-console.md`](07-prd-screen-console.md) · [`08-architecture-screen-console.md`](08-architecture-screen-console.md) | 大屏控制台：卡片、状态带、环节编排、WS 协议 |
| [`09-prd-media-library.md`](09-prd-media-library.md) · [`11-architecture-media-library.md`](11-architecture-media-library.md) | 统一媒体库 |
| [`10-effects-fidelity-audit.md`](10-effects-fidelity-audit.md) | 特效测绘与踩坑复盘 |
| [`12-miniprogram-integration.md`](12-miniprogram-integration.md) | 小程序配置链路、头像直链 |
| [`13-miniprogram-ui-refactor.md`](13-miniprogram-ui-refactor.md) | 小程序界面重构 |
| [`14-miniprogram-interaction.md`](14-miniprogram-interaction.md) | 小程序与大屏的互动玩法 |
| [`15-wx-egress-proxy.md`](15-wx-egress-proxy.md) | 微信请求固定出口（家庭宽带动态 IP） |

## 改代码前先看这四条

1. 媒体地址只给站内相对路径（`/image/raw/{id}`），由 `next.config.mjs` 转发 —— 拼绝对地址会让手机裂图。
2. 新增后端路径要同步 `next.config.mjs` rewrites；公开接口还要改 4 份 yaml 的 `jwt.white-list`（只登记精确路径）。
3. 新增公开配置字段要一次改 8 处，见根目录 README。
4. 验收脚本禁用 `localhost`（会绕过 rewrites，测出来是假绿）。
