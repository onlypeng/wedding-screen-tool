/** @type {import('next').NextConfig} */

// 开发期把「后端路径」代理到 Boot 端口（docs/06 §13.1 第 1 处）。
// 邀请函静态模板以同源相对路径请求 /config/public.js、/wxconfig/… ，
// 由这里转发到后端，避免跨域与 Cookie/Token 问题；生产同域反代同理。
// 本地兜底 8899：本机 8888 被主仓库后端占用；实际值以 NEXT_PUBLIC_API_BASE_URL 为准。
const API_BASE = (process.env.NEXT_PUBLIC_API_BASE_URL || 'http://localhost:8899').replace(/\/+$/, '');

const nextConfig = {
  reactStrictMode: true,
  // 多实例友好：默认 `.next`，可用 NEXT_DIST_DIR 隔离到 `.next-3100` 等。
  // 项目曾两次因两个 dev 进程共用同一个 `.next` 目录互相踩踏（构建产物/类型缓存打架）。
  distDir: process.env.NEXT_DIST_DIR || '.next',
  async rewrites() {
    return [
      // 公开配置（含解析期同步加载的 /config/public.js）
      { source: '/config/:path*', destination: `${API_BASE}/config/:path*` },
      // 曲库音频（/media/list、/media/raw/{id}）
      { source: '/media/:path*', destination: `${API_BASE}/media/:path*` },
      // 图片原图直链
      { source: '/image/raw/:path*', destination: `${API_BASE}/image/raw/:path*` },
      // 图片缩略图直链（上传图治理 P0-2：邀请函照片槽改走 thumb，宾客页
      // __SITE_API_BASE__ 同源时是空串 ⇒ 请求打同源 /image/thumb/**，
      // 没这条代理就是 404 裂图。管理台走绝对地址直连后端，此前一直没暴露。）
      { source: '/image/thumb/:path*', destination: `${API_BASE}/image/thumb/:path*` },
      /*
        ★★ 大屏照片墙的**列表接口**（2026-11-06 补，症状「大屏还是不能显示照片」）。

        `/image/raw` 与 `/image/thumb` 早就登记了，但**列表**这两条漏了：
        `ImagesCarousel` 先请求 `/image/screen-list`（元信息），失败再回退 `/image/list`。
        两者都是同源相对路径（`toViewerHost()` 把 8899 改写成同源）⇒ 没有 rewrite 时
        Next 返回 **404 HTML**，`res.json()` 抛错 → 落进 catch → 下一次回退也 404 →
        `applyList` 一次都没跑过 ⇒ **images 为空 ⇒ 大屏上只有动态背景、一张照片都不出现**。

        同样的「本机永远正常」：`LOCAL_HOSTNAMES`（localhost / 127.0.0.1）会提前返回直连 8899，
        所以用 127.0.0.1 打开管理台/大屏时照片照常显示，换成局域网 IP 或域名就全没了——
        这正是「大屏还是显示不出来」却一直复现不出来的原因。

        ⚠️ 这两条必须写在 `/image/raw`、`/image/thumb` 之后、且保持**精确路径**：
        写成 `/image/:path*` 会把将来任何 Next 侧的 `/image/*` 路由一起吞掉。
      */
      { source: '/image/screen-list', destination: `${API_BASE}/image/screen-list` },
      { source: '/image/list', destination: `${API_BASE}/image/list` },
      // 宾客头像直链（独立目录 ./data/avatar，不进媒体库；大屏弹幕 / 榜单按它取头像）
      { source: '/avatar/raw/:path*', destination: `${API_BASE}/avatar/raw/:path*` },
      // 管理台 API（同源部署模式下用；跨域直连走 NEXT_PUBLIC_API_BASE_URL）
      { source: '/admin/api/:path*', destination: `${API_BASE}/admin/api/:path*` },
      /*
        ★ 管理登录 / 保存设置（2026-11-05 补）。

        漏了这两条会「外网登录不了、内网一切正常」：
        `src/lib/config.ts` 的 `toViewerHost()` 会把 `http://localhost:8899`
        改写成**同源**（只保留协议 + 主机名，**端口被丢掉**）—— 它假设「同源请求由
        next.config 的 rewrites 在服务端转发」。于是外网访问时浏览器请求的是
        `https://ws.ylpxz.top/manage/login`，没有这条 rewrite 就是 Next 的 404 HTML，
        前端 `res.json()` 解析失败 → 登录页只显示「登录失败，请检查网络后重试」，
        而**后端日志里一条请求都没有**（请求根本没到 8899），极易误判成网络问题。
        本机打开会命中 `LOCAL_HOSTNAMES` 提前返回、直连 8899，所以从来复现不出来。
      */
      { source: '/manage/:path*', destination: `${API_BASE}/manage/:path*` },
      // 抽奖活动信息 / 中奖名单（同一个坑：外网 404，控制台拿不到名单）
      { source: '/activity/:path*', destination: `${API_BASE}/activity/:path*` },
      // 邀请函宾客端（RSVP 回执提交/回显/汇总）。H5 的 __SITE_API_BASE__
      // 同源时为空串，这些请求本来就打同源相对路径 —— 没这条代理会 404，
      // 表现为「提交回执没反应」，而后端其实是好的。
      //
      // ★ 必须是精确路径、不能写 `/invite/:path*`：`public/invite/{tpl}/` 是 8 套
      // 静态模板页的家，通配会把 `/invite/film` 这类目录索引路径也截到后端
      // （JwtAuthFilter 401，整张邀请函 H5 白屏）。与 jwt.white-list 同款哲学：
      // 端点一个个登记，不放通配面。
      { source: '/invite/rsvp', destination: `${API_BASE}/invite/rsvp` },
      { source: '/invite/rsvp/mine', destination: `${API_BASE}/invite/rsvp/mine` },
      { source: '/invite/rsvp/summary', destination: `${API_BASE}/invite/rsvp/summary` },
      // 访问口令校验（私密锁解锁）：同样是精确路径，理由同上（通配会劫持模板页）
      { source: '/invite/unlock', destination: `${API_BASE}/invite/unlock` },
      // 微信 H5 分享签名（邀请函模板 wx.js / 经典页 WxShare 都可能走同源）
      { source: '/wxconfig/:path*', destination: `${API_BASE}/wxconfig/:path*` },
      /*
        ★★ 互动玩法的**公开读**端点（2026-11-06 补）。

        漏这四条时，管理台「互动控制台」挂载那一刻拉的三款游戏状态全是 **404 HTML**：
        `adminApi.gameState()` 走的是同源相对路径（`/${kind}/state`），没有 rewrite 就打到
        Next 自己身上 —— 控制台于是永远显示默认态（后台明明开着「问答进行中」，台子上却是「未开始」）。
        同一类问题已经出现过一次（`/image/screen-list`），所以这里一并登记。

        ⚠️ 与图片那两条不同，这四组是**一组一组**的（/state /join /answer /report /pick 都在这条前缀下），
        逐条登记会漏；`src/app` 下没有任何 `quiz|catch|vote|shake` 路由，通配不会吞掉 Next 自己的页面。
      */
      { source: '/quiz/:path*', destination: `${API_BASE}/quiz/:path*` },
      { source: '/catch/:path*', destination: `${API_BASE}/catch/:path*` },
      { source: '/vote/:path*', destination: `${API_BASE}/vote/:path*` },
      { source: '/shake/:path*', destination: `${API_BASE}/shake/:path*` },
      /*
        大屏弹幕回放（公开读）：屏幕刷新 / 断线重连后补回最近几条，
        否则重连前那段时间的弹幕对这块屏永久丢失，屏上静止一片。
        与 jwt.white-list 逐条对齐——只登记这一条，不用 `/bullet/:path*`
        （其余 /bullet/* 都带 USER Token，通配会把鉴权面模糊掉）。
      */
      { source: '/bullet/recent', destination: `${API_BASE}/bullet/recent` },
      // 大屏 WebSocket 的 HTTP 入口（真正升级需由部署层反代，见 deploy-checklist.md）
      { source: '/ws/:path*', destination: `${API_BASE}/ws/:path*` },
    ];
  },
};

export default nextConfig;
