# 文档索引

> 项目现名 **婚礼大屏工具**。文档里的「WeddingShow / 婚庆项目」是早期代号，
> 内容仍然有效：它们记录了「为什么这么设计」，比代码注释更完整。

## 按阅读顺序

| # | 文档 | 讲什么 | 适合谁 |
| --- | --- | --- | --- |
| 1 | [`01-prd.md`](01-prd.md) | 总体产品需求：四端能力清单、非目标、验收口径 | 想先看「能做什么」 |
| 2 | [`02-architecture.md`](02-architecture.md) | 系统架构：模块划分、数据流、任务分解 | 接手项目的第一份 |
| 3 | [`03-prd-admin.md`](03-prd-admin.md) · [`04-architecture-admin.md`](04-architecture-admin.md) | 管理台的需求与架构（页签、状态、交互） | 改管理台 |
| 4 | [`05-prd-port.md`](05-prd-port.md) · [`06-architecture-port.md`](06-architecture-port.md) | 把邀请函/大屏从旧仓库迁到 Next.js + Spring Boot 的方案与坑 | 改邀请函、调试同源转发 |
| 5 | [`07-prd-screen-console.md`](07-prd-screen-console.md) · [`08-architecture-screen-console.md`](08-architecture-screen-console.md) | 大屏控制台：六张卡、状态带、环节编排、WS 协议 | 改大屏或控制台 |
| 6 | [`09-prd-media-library.md`](09-prd-media-library.md) · [`11-architecture-media-library.md`](11-architecture-media-library.md) | 统一媒体库：三子库、分组标签、缩略图管道 | 改媒体管理 |
| 7 | [`10-effects-fidelity-audit.md`](10-effects-fidelity-audit.md) | 特效保真测绘 + 逐条踩坑复盘（大屏切图、逐屏动画、字体、动效节奏） | 调动画、查「为什么这样写」 |
| 8 | [`12-miniprogram-integration.md`](12-miniprogram-integration.md) | 小程序与后端/管理台的配置链路、头像直链 | 改小程序接口 |
| 9 | [`13-miniprogram-ui-refactor.md`](13-miniprogram-ui-refactor.md) | 小程序界面重构（现代轻奢婚礼），功能不变 | 改小程序视觉 |
| 10 | [`14-miniprogram-interaction.md`](14-miniprogram-interaction.md) | 小程序去后台化 + 小程序与大屏的互动玩法 | 加互动玩法 |
| 11 | [`15-wx-egress-proxy.md`](15-wx-egress-proxy.md) | 家庭宽带动态 IP 场景下，给微信请求一条固定出口 | 部署、联调微信 |
| 12 | [`PRD-小程序界面重构.md`](PRD-小程序界面重构.md) | 小程序界面重构的原始 PRD（保留作设计依据） | 查设计来源 |

## 关键约定速查

- **媒体地址只给站内相对路径**：`/image/raw/{id}`、`/media/raw/{id}`，由 `next.config.mjs` 的 rewrites 转发。
  拼后端绝对地址会造成「本机正常、手机裂图」（水合不修正属性）。详见 [`10-effects-fidelity-audit.md`](10-effects-fidelity-audit.md)。
- **新增后端路径**必须同步 `next.config.mjs` rewrites；公开接口还要改 4 份 yaml 的 `jwt.white-list`，只登记精确路径。
- **新增公开配置字段**要一次改 8 处，详见根目录 README「配置分层」。
- **验收禁用 `localhost`**：`toViewerHost()` 会绕过 rewrites 直连 8899，测出来是假绿。

## 文档维护

- 改完功能后，把「为什么这么改」补到对应架构文档，把「踩了什么坑」补到 `10-effects-fidelity-audit.md`；
- 过期的 PRD 不要删，标注「已实现 / 已废弃」即可——历史决策比结论更值钱。
