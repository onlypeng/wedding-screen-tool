# 婚礼大屏工具

婚礼现场一体化工具：**邀请函 · 现场大屏 · 管理台 · 小程序**，一个后端、一套配置。

![现场大屏](docs/images/screen.jpg)

---

## 邀请函

手机竖屏请柬，逐屏动画翻页，9 套模板，宾客扫码即看。

<img src="docs/images/invitation-cover.jpg" width="250" align="top"> <img src="docs/images/invitation-page.jpg" width="250" align="top">

- 逐屏入场 / 二次退场动画，触摸滑动翻页
- 9 套模板：经典逐屏 + 8 套长页（中式 / 奶油 / 胶片 / 森系 / 花园 / ins / 现代 / 夜色）
- 照片按槽位填充，支持焦点裁剪；每套模板独立照片组，切换不互相覆盖
- 地点地图选点 + 一键导航（高德 / 百度）
- 微信分享卡片、私密访问口令、一客一链接（`?to=称呼`）
- 宾客在线提交出席回执（人数 + 祝福）

## 现场大屏

投到投影或电视，由管理台实时控制。

- 照片墙 4 种版式（全屏 / 相框 / 拍立得 / 慢推），十余种切换特效 + 随机模式
- 动态背景（星空 / 爱心 / 花瓣 / 光斑 / 雪）与流星等氛围元素
- 弹幕、摇一摇、答题、投票等互动玩法，随时开关
- 环节编排：按顺序串起照片 / 音乐 / 视频 / 互动，一键推进
- 断网占位、资源预取、预览通道（不占在线台数）

## 管理台

大屏控制 + 内容编辑 + 数据看板，一个后台搞定。

### 概览

婚礼现场的数字面板：出席回执与人数、照片墙上墙数、曲库与视频库，以及活动、参与、中奖、弹幕、用户统计。

![概览](docs/images/admin-overview.jpg)

### 大屏控制台

六张实时卡：预览、现场快捷、环节编排、图片、音乐、视频。

![大屏控制台](docs/images/admin-screen.jpg)

### 邀请函编辑

模板、照片、文案、音乐、视频、地图六个页签，右侧 390×844 实时预览。

![邀请函编辑](docs/images/admin-invite.jpg)

### 出席回执

汇总统计、按意向筛选、导出 CSV；后台只读，不代宾客修改。

![出席回执](docs/images/admin-rsvp.jpg)

### 媒体库

音乐 / 图片 / 视频三个子库，分组、标签、批量操作、自动缩略图。

![媒体库](docs/images/admin-media.jpg)

### 小程序数据

抽奖活动与中奖名单、弹幕审核、用户管理。

![抽奖活动](docs/images/admin-activity.jpg)

## 小程序

原生微信小程序，宾客在现场用手机参与。

- 抽奖：参与、开奖、中奖名单与核销
- 发弹幕：60 字上限、2 秒频控（服务端兜底）
- 摇一摇 / 答题 / 投票 / 接喜等互动玩法
- 「我的」页查看自己的中奖与互动记录

---

## 技术栈

| 层 | 选型 |
| --- | --- |
| Web | Next.js 14 · React 18 · TypeScript · Tailwind CSS |
| 后端 | Java 17 · Spring Boot 3.1 · MyBatis · WebSocket · JWT |
| 数据库 | MySQL（生产）/ SQLite（本机调试） |
| 小程序 | 原生微信小程序 · TypeScript |

## 启动

```bash
# 后端（8899）
cd server/weddingServer
mvn -DskipTests test-compile && mvn -DskipTests dependency:build-classpath -Dmdep.outputFile=target/cp.txt
node run-debug-backend.cjs

# 前端（3000）
cd web && npm install && npm run dev
```

| 页面 | 地址 |
| --- | --- |
| 邀请函 | `http://<局域网IP>:3000/invitation` |
| 现场大屏 | `http://<局域网IP>:3000/screen` |
| 管理台 | `http://<局域网IP>:3000/admin`（调试密码 `test-admin-pwd`） |

> 手机 / 其它设备访问请用局域网 IP，不要用 `localhost`。

## 文档

架构与决策记录见 [`docs/README.md`](docs/README.md)。

## 许可证

[GPL-2.0](LICENSE)。邀请函视觉与逐屏动画源自开源项目 WeddingShow（MSamor），已重构为 Web + 小程序 + 单一后端。仓库内素材仅作演示，使用前请替换。
