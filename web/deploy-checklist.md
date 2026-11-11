# 移植部署 Checklist（PORT-IN-1 交付）

> 依据 `docs/06-architecture-port.md` §13.1：**每新增一条后端路径，必须在下面 4 处同步登记，缺一处即生产白屏 / 404。**
> 本轮涉及的 7 类后端路径：`/config/**`、`/media/**`、`/image/raw/**`、`/image/thumb/**`、`/avatar/raw/**`、`/admin/api/**`、`/ws/**`（另含邀请函用到的 `/wxconfig/**`）。
> `/image/thumb/**` 是缩略图直读（`ImageService.thumbBytes`，上传图治理 P0-2 起邀请函照片槽改走它）：宾客页同源相对路径请求，Next rewrites 与 Nginx 都要登记；管理台走绝对地址直连后端，不受代理影响。
> `/avatar/raw/**` 是宾客头像直读（`AvatarService`，落盘 `./data/avatar`，**不进媒体库**）：大屏弹幕与榜单、小程序「我的」都按它取头像，两端都没有 USER Token。
> **三期新增端点（cue 环节编排、媒体/图片 meta）见 §7——它们全部落在既有 `/admin/api/**` 前缀内，4 处代理无需新增，但按规则在此登记。**

---

## 0. 本轮新增路径登记表（勾选即完成）

| # | 登记位置 | 说明 | 状态 |
| --- | --- | --- | --- |
| 1 | `web/next.config.mjs` 的 `rewrites` | 开发期代理：把 9 类路径转发到 Boot（含 `/avatar/raw/**`、`/image/thumb/**`、`/invite/rsvp*` + `/invite/unlock` 四条精确路径，`NEXT_PUBLIC_API_BASE_URL`） | ☑ 已加（见文件内 rewrite 清单） |
| 2 | 生产反向代理（Nginx / 部署脚本） | 同域反代时把 9 类路径转发 Boot（`/invite/` 用三条 `location =` 精确匹配，**不前缀通配**，否则模板页 401） | ☐ 待部署时按下方 §3 配置 |
| 3 | `web/src/lib/config.ts` 的 `API_BASE_URL` / `WS_URL` | 跨域直连模式下前端拼 URL 的来源（`NEXT_PUBLIC_*`） | ☑ 既有，未改 |
| 4 | 部署文档 / README 环境说明 | 交给下次部署的人（即本文件） | ☑ 本文件 |

**任何新增后端路径的 PR 必须勾选以上 4 项。**

---

## 1. 运行前提

| 项 | 值 | 说明 |
| --- | --- | --- |
| 后端端口 | `8888` | `server/weddingServer/src/main/resources/application.yaml` → `server.port` |
| 前端（Next） | `3000` | `next dev -p 3000` / 生产 `next start` |
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:8888` | 跨域直连时使用；同域反代可留空/相对 |
| `NEXT_PUBLIC_WS_URL` | `ws://localhost:8888/ws/weddingShow` | 大屏 WebSocket |
| 百度地图 AK | `SITE_MAP_BAIDU_AK` | 未配置 → 邀请函地图区降级为说明文案（不白屏） |

### 1.1 微信凭证（小程序 + 公众号）与公众号后台配置

| 配置项 | 环境变量 | 作用 | 未配的后果 |
| --- | --- | --- | --- |
| `token.wechat.mini-program.app-id` / `app-secret` | `WX_MINI_APPID` / `WX_MINI_APPSECRET` | 小程序 `code2session` 换 openid | 小程序静默登录失败（`code:-2`），后续所有需 Token 的接口连锁 401 |
| `token.wechat.public-program.app-id` / `app-secret` | `WX_PUBLIC_APPID` / `WX_PUBLIC_APPSECRET` | 公众号 access_token → jsapi_ticket → 邀请函分享签名 | `/wxconfig/getH5Config` 签名无效，分享卡片降级成无标题无图的裸链接 |
| `share.link` / `title` / `desc` / `image-url` | `SITE_SHARE_*` | 分享卡片四要素的 **yaml 默认值** | 见下：现场改文案**不用**再动这些，走管理台 |

> **分享文案（标题/描述/链接/封面图）现在在管理台「邀请函」页底部的「微信分享卡片」里改**，
> 保存即生效（`/config/public` 最长 1 秒下发新值），不必重启、不必上服务器改环境变量。
> `SITE_SHARE_*` / yaml 只作为初始默认值；`link` 必须是 HTTPS 完整地址且与 JS 安全域名同域。

本地调试真值写 `server/weddingServer/.local-secrets.json`（已 gitignore），由 `run-debug-backend.cjs`
以**命令行参数**注入（优先级高于 yaml）；生产用上表环境变量。

**光配凭证不够，公众号后台还要做两件事**：

1. **IP 白名单**：开发 → 基本配置 → IP白名单 → 填**服务器公网出口 IP**。
   本机调试当前出口 `218.11.248.23`；**宽带重拨 / 换网络会变**，变了要重填。
   没配的表现：日志 `微信获取 accessToken 失败：errcode=40164 errmsg=invalid ip ... not in whitelist`。
2. **JS 接口安全域名**：设置 → 公众号设置 → 功能设置 → JS接口安全域名 → 填 H5 页面所在域名。
   本项目邀请函 H5 域名是 **`ws.ylpxz.top`**（反代前端 3000）；后端 API 域名是 `wsapi.ylpxz.top`
   （反代 8899）。**别填错成 API 域名** —— 填错了校验文件放对地方也过不了。
   没配 ⇒ `wx.config` 注入失败，分享文案不生效。
   - 保存时微信会给一个 `MP_verify_XXXX.txt`，要求放在**域名根目录**并匿名可下载。
     本项目放在 `server/weddingServer/src/main/resources/static/`（Spring Boot 静态资源），
     并由白名单 `- /MP_verify_*.txt` 放行 —— **不放行会被 JWT 过滤器挡成 401，校验永远失败**
     （微信是匿名 GET，不带 Token）。换域名 / 换文件：丢进去再重启即可，白名单是通配的不用改。
   - **H5 域名（`ws.ylpxz.top` = 前端 3000）的校验文件放在 `web/public/`**，Next 直接按
     `/MP_verify_XXXX.txt` 直出，dev 与 `next start` 都即时生效（已实测公网 200）。
     后端 `resources/static/` 那份是给 `wsapi.ylpxz.top` 兜底的。

> 两个 errcode 要分清：**40013** = appid/secret 不对（凭证本身错）；
> **40164** = 凭证是对的、但本机 IP 没进白名单。后者改后台即可，不用动配置。

### 1.2 动态公网 IP（家宽 / 内网穿透）怎么办

**先说结论：域名动态不是问题，出口 IP 动态才是。**

微信白名单校验的是**调用接口那台机器的出口 IP**，与域名解析到哪个 IP 完全无关 ——
所以 `ws.ylpxz.top` 用 DDNS 指向家里、IP 天天变，对 `wx.config` / JS 安全域名**没有任何影响**
（那边只认域名 + 校验文件）。真正卡住的只有一件事：**换 token/ticket 的那次请求，源 IP 必须固定**。

三条能走的路：

| 做法 | 配置 | 成本 |
| --- | --- | --- |
| **`ssh -D` 借已有云主机**（推荐，云主机上什么都不用装） | 本机 `ssh -f -N -D 1080 root@<云主机>`，再设 `WX_API_PROXY=socks5://127.0.0.1:1080` | 0（有云主机即可） |
| **云主机跑 squid / tinyproxy** | `WX_API_PROXY=http://<云主机IP>:3128`，要认证再加 `WX_API_PROXY_AUTH=user:pass` | 0（同上） |
| **后端整体上云** | 无需代理 | 迁移成本 |

白名单里填的是**代理那台机器**的出口 IP，不是家里的 IP。

三条走不通的（别浪费时间）：

- **云函数 / Serverless**：出口 IP 是共享池、会变，白名单照样失效（除非单独买 NAT 网关固定 IP，比云主机贵）。
- **自动改白名单**：公众号没有「修改 IP 白名单」的开放 API，后台改一次要管理员扫码，脚本刷不了。
- **DDNS 指向自己**：只解决「别人访问你」，不解决「你调微信」的出口 IP，方向反了。

> 代理只作用于微信接口：`HttpClient` 全仓只被 `service/wx/*` 使用，
> 图片上传、静态图这些流量不会绕进代理。**没设环境变量时行为与直连完全一致。**
> 生效后启动日志会有一行：`微信接口将经出口代理 x.x.x.x:3128 发出 —— 公众号 IP 白名单请登记该代理的出口 IP`。
>
> **完整操作步骤（家宽 + Lucky 实测路径、Windows 常驻与断线重连、验证、回滚）见
> [`docs/15-wx-egress-proxy.md`](../docs/15-wx-egress-proxy.md)。**


---

## 2. 邀请函静态资产（PORT-IN-1）

- 资产根：`web/public/invite/**`（从主仓库 `frontend/invite/**` 迁入）。
- **未迁入** `font-src/`（4.4M 未使用全集字体）；实际字体为 `public/font/SanJiMengWaJianTi-2.woff`（1.39M 子集）。
- 目录级请求 `/invite/film/`、`/invite/chinese/` 等由路由处理器
  `web/src/app/invite/[[...slug]]/route.ts` 补 `index.html` 并给出正确 `Content-Type`。
- 路径适配：模板内的站点根绝对路径 `/public/**` → `/invite/public/**`；
  `/favicon.svg` → `/invite/favicon.svg`；桌面壳 `/frame.html` → `/invite/frame.html`。
  相对路径（`../public/photo/N.jpg`）保持原样（子目录模板下语义正确）。
- **同步加载约束（硬）**：`/config/public.js` 必须是**解析期同步**的 `<script src>`。
  - 静态模板：由 `public/js/invite-common.js` 的 `inject()` 在解析阶段 `document.write` 注入
    （与主仓库完全一致，禁止改成「fetch 后异步插 script」，否则百度地图 `document.write` 被拦 → 白屏）；
    模板 `<head>` 亦直出一条同步 `<script src="/config/public.js">`，便于验证与提早就绪。
  - classic（Next）：`web/src/components/invitation/PublicConfigScripts.tsx` 直出同步
    `<script src="/config/public.js">` + 内联 `document.write` 注入百度地图（SSR HTML 可见）。

---

## 3. 同域反代（recommended，docs/06 §8.5）

```nginx
# /  → Next（含 /invitation、/admin、/screen、/invite/**）
location / { proxy_pass http://127.0.0.1:3000; }

# 7 类后端路径 → Boot
location /config/    { proxy_pass http://127.0.0.1:8888; }
location /media/     { proxy_pass http://127.0.0.1:8888; }
location /image/raw/ { proxy_pass http://127.0.0.1:8888; }
# 缩略图直读（P0-2 上传图治理：邀请函照片改走 thumb；og:image 超 32KB 也退到这儿）
location /image/thumb/ { proxy_pass http://127.0.0.1:8888; }
location /avatar/raw/ { proxy_pass http://127.0.0.1:8888; }   # 宾客头像（不在媒体库内，单独一条）
location /admin/api/ { proxy_pass http://127.0.0.1:8888; }
location /wxconfig/  { proxy_pass http://127.0.0.1:8888; }
# RSVP 回执（H5 同源相对路径调用，缺它 = 提交没反应）。
# ★ 必须精确匹配、不能写 `location /invite/`：`/invite/{tpl}/` 是 8 套静态模板页
#   （由 `app/invite/[[...slug]]/route.ts` 服务），前缀匹配会把它们也送进 Boot
#   ⇒ JwtAuthFilter 401，整张邀请函 H5 白屏。与 jwt.white-list 同款哲学：逐个登记。
location = /invite/rsvp         { proxy_pass http://127.0.0.1:8888; }
location = /invite/rsvp/mine    { proxy_pass http://127.0.0.1:8888; }
location = /invite/rsvp/summary { proxy_pass http://127.0.0.1:8888; }
# 访问口令校验（私密锁解锁）：精确匹配，同上不能前缀通配
location = /invite/unlock      { proxy_pass http://127.0.0.1:8888; }
location /ws/ {
    proxy_pass http://127.0.0.1:8888;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
}
```

> 同域部署时 `site-config.js` 的 `__SITE_API_BASE__` 取空串（相对路径），彻底规避 CORS 与 Cookie/Token 跨域问题。
> **注意**：`/ws/**` 的 WebSocket 升级必须由反代完成——Next 的 `rewrites` 只代理普通 HTTP，不代理协议升级。

---

## 4. 验证命令（部署后自检）

```bash
# 1) 静态模板：确认 head 内同步脚本（无 async/defer）与目录可达
curl -s http://localhost:3000/invite/film/index.html | head -20
curl -s http://localhost:3000/invite/public/js/invite-common.js | grep -n "config/public.js"

# 2) classic 分支：确认同步 <script src> 落在服务端渲染 HTML
curl -s http://localhost:3000/invitation | grep -n "config/public.js"

# 3) 配置下发 JS 形态合法（无未转义 </script>）
curl -s http://localhost:8888/config/public.js | head -c 200

# 4) 端到端降级：断网 / 屏蔽百度 CDN 打开邀请函，除地图区显示说明外功能完整（非白屏）
```

---

## 5. 数据库变更提醒

- `activity_win.is_get` 生产库若缺列，需随本轮部署执行 `ALTER`（见 `docs/06` §5.4）。

---

## 6. 零新增依赖

- 前端 `web/package.json` **零新增依赖**（农历用 `web/public/invite/public/js/lunar.js`，零依赖脚本）。

---

## 7. 三期新增端点登记（cue 环节编排 + 媒体/图片元信息）

> 依据 `docs/06-architecture-port.md` §13.1「新增后端路径必须同步改 4 处」与
> `docs/08-architecture-screen-console.md` §9.4「新增路径全部落在既有前缀内，无需新增代理项」。

### 7.1 端点清单（实际挂载路径，**均落在既有 `/admin/api/**` 前缀内**）

| 端点 | 方法 | 用途 | 鉴权 | 归属前缀 |
| --- | --- | --- | --- | --- |
| `/admin/api/cue/list` | GET | 环节编排 + 当前激活环节（`active`） | ADMIN | `/admin/api/**` |
| `/admin/api/cue/save` | POST | 保存环节编排（派生字段 `musicUrl/musicName` 剔除入库） | ADMIN | `/admin/api/**` |
| `/admin/api/cue/start` | POST | 切入环节（`id=ceremony` 为仪式模式） | ADMIN | `/admin/api/**` |
| `/admin/api/cue/stop` | POST | 结束当前环节（按切入前快照回落） | ADMIN | `/admin/api/**` |
| `/admin/api/image/meta` | POST | 改图片分组 / 标签 / 大屏可用 | ADMIN | `/admin/api/**` |
| `/admin/api/image/rename` | POST | 改图片文件名 | ADMIN | `/admin/api/**` |
| `/admin/api/media/meta` | POST | 改音 / 视频分组 / 标签 / 大屏可用 | ADMIN | `/admin/api/**` |

> ⚠️ **路径订正**：三期环节编排端点的实际前缀是 `/admin/api/cue/**`
> （`CueController` 上 `@RequestMapping("/admin/api/cue")`），**不是**顶层 `/cue/**`——
> 因此它天然被既有 `/admin/api/**` 代理项覆盖，无需新增顶层 `/cue` 代理。
> 其调用方为管理台 `web/src/lib/adminApi.ts`（`/admin/api/cue/*`、`/admin/api/image/meta|rename`、`/admin/api/media/meta`）。

### 7.2 「4 处」逐处核对（依据 docs/06 §13.1）

| # | 位置 | cue / meta 是否需要新增 | 现状 |
| --- | --- | --- | --- |
| 1 | `web/next.config.mjs` 的 `rewrites` | 否（已被 `/admin/api/:path*` 覆盖） | ☑ 既有 `/admin/api/:path*` rewrite |
| 2 | 生产反向代理（Nginx，见 §3） | 否（已被 `location /admin/api/` 覆盖） | ☑ §3 已含 `location /admin/api/` |
| 3 | `web/src/lib/config.ts` 的 `API_BASE_URL` / `WS_URL` | 否（`adminApi` 统一拼 `API_BASE_URL`，无路径级配置项） | ☑ 既有，未改 |
| 4 | 部署文档 / README（本文件） | **是**（本节即补登） | ☑ 本节已登记 |

### 7.3 白名单核对（`application.yaml` → `jwt.white-list`）

- §7.1 的 7 个端点**均需 ADMIN**，**不得**加入白名单（现状正确：不在白名单内）。
- 公开只读端点沿用既有白名单条目：`/config/**`、`/media/list`、`/media/raw/**`、
  `/media/meta`、`/image/raw/**`、`/avatar/raw/**`、`/image/list`、`/ws/weddingShow` 等（见 `application.yaml` `jwt.white-list`）。

---

## 9. 四期：RSVP 出席回执端点登记（docs/05 N6 非目标本轮补全）

> 宾客端三端点 + 管理端三端点。宾客端走 `X-Guest-Key` 匿名头（免注册、一人一条），
> **不走 JWT**，因此必须显式进白名单；管理端落在既有 `/admin/api/**` 前缀内。
> 表结构见 `wedding_show.sql` 的 `invite_rsvp`（三份 schema 同步，guest_key 唯一约束）。

### 9.1 端点清单

| 端点 | 方法 | 用途 | 鉴权 |
| --- | --- | --- | --- |
| `/invite/rsvp` | POST | 提交 / 修改回执（按 guest_key 覆盖） | X-Guest-Key（白名单） |
| `/invite/rsvp/mine` | GET | 我的回执（未提交 → data 为 null） | X-Guest-Key（白名单） |
| `/invite/rsvp/summary` | GET | 汇总（confirmed/people/unsure/absent/total） | 白名单 |
| `/invite/unlock` | POST | 访问口令校验（私密锁；服务端比哈希，IP 60s≤6 次） | 白名单 |
| `/admin/api/invite/rsvp/page` | GET | 回执分页（attend 过滤，size 夹到 ≤200） | ADMIN |
| `/admin/api/invite/rsvp/summary` | GET | 汇总（管理端卡片） | ADMIN |
| `/admin/api/invite/rsvp/export` | GET | CSV 导出（UTF-8 BOM + 转义） | ADMIN |

### 9.2 「4 处」逐处核对（依据 docs/06 §13.1）

| # | 位置 | 是否需要新增 | 现状 |
| --- | --- | --- | --- |
| 1 | `web/next.config.mjs` 的 `rewrites` | **是**（H5 的 `__SITE_API_BASE__` 同源为空串，请求就打这个相对路径） | ☑ 已加**三条精确路径** |
| 2 | 生产反向代理（Nginx，见 §3） | **是**（同上） | ☑ §3 已加**三条 `location =`** |
| 3 | `web/src/lib/config.ts` 的 `API_BASE_URL` / `WS_URL` | 否（宾客端是 H5 直连同源，不经 adminApi） | ☑ 未改 |
| 4 | 部署文档 / README（本文件） | **是**（本节即补登） | ☑ 本节已登记 |

> ★ **代理层（Next rewrites 与 Nginx）都必须是精确路径，不能写 `/invite/:path*` / `location /invite/`**：
> `/invite/{tpl}/` 是 8 套静态模板页的家（Next 侧由 `app/invite/[[...slug]]/route.ts` 补
> `index.html`，动态路由排在 afterFiles rewrite **之后**），通配会把 `/invite/film`
> 这类路径也送进 Boot ⇒ JwtAuthFilter 401 ⇒ 整张邀请函 H5 打不开。
> 2026-10-21 实测复现并修复：通配期 8 个模板页全 401，改精确路径后全 200。
> 这与 §9.3 白名单「不放 `/invite/**`」是同一条边界：**面要小，逐条登记**。

### 9.3 白名单核对（`application.yaml` → `jwt.white-list`）

- 宾客端三条**必须**进四份 yaml（base/dev/prod/test），由 `JwtWhiteListConsistencyTest`
  双向钉住；精确到路径、**不写 `/invite/**`** —— 留言板（comments）尚未实现，
  通配会把未来那条面提前放进白名单。
- 管理端三条在 `/admin/api/**` 内，**不得**进白名单。
- 开关 `invite.rsvpEnabled` 关闭时宾客端三端点由 `InviteGuestController` 服务端拒收
  （前端不渲染入口只是体验层）。

---

## 8. 后端 `SITE_*` 环境变量集中清单（真机实证版）

> 位置说明：这些是**后端运行时**注入项。因用途即「交给下次部署的人」，与 §1 / §3 同属部署 hand-off 信息，故集中登记在本文件（后端未单列 README）。
> **实证方式（不是读数推断）**：以 test profile + H2 起**隔离实例**（`--server.port=18888 --server.address=127.0.0.1 --spring.sql.init.mode=always --spring.sql.init.schema-locations=classpath:schema-h2.sql`），
> 对每个键**注入 sentinel 值 → 读回 `GET /config/public`（或配置自检日志）**核对。下表「实证」列即「注入值 → 读回值」。

### 8.1 机制（先读这段，纠正上一版的错误结论）

- **Spring Boot 的 OS 环境变量优先级高于 `application.yaml`**，且按 **relaxed binding** 把 `SITE_XXX_YYY` 映射到属性键 `site.xxx.yyy`（`.` ↔ `_`、忽略 `-`、大小写不敏感）。
  因此 **`site.*` 下任意键都能用 `SITE_<路径大写下划线>` 注入**——**不只是** yaml 里显式写了 `${...}` 的那些。
- yaml 里显式写了占位符的键，还有一条**别名通道**（`${SITE_FOO:}`），它读的是**同名**环境变量，与 relaxed-binding 名通常重合；**只有两处别名与 relaxed 名不同**：`site.map.ak`（relaxed=`SITE_MAP_AK`，别名=`SITE_MAP_BAIDU_AK`）、`site.media.storage-path`（relaxed=`SITE_MEDIA_STORAGE_PATH`，别名=`SITE_MEDIA_PATH`）。
- **别名与 relaxed 名同时存在时的优先级（实测）**：**relaxed 名胜**。实测同时注入 `SITE_MAP_AK=AK_DIRECT` 与 `SITE_MAP_BAIDU_AK=AK_PLACEHOLDER` → `map.ak` 读回 **`AK_DIRECT`**。
- **推荐写法**：一律用与属性键一一对应的 **relaxed 名**（`SITE_MAP_AK`、`SITE_MEDIA_STORAGE_PATH`）；既有的 `SITE_MAP_BAIDU_AK` / `SITE_MEDIA_PATH` **作为别名仍然有效**（历史部署与既有文档沿用，不会失效）。

### 8.2 全量键表（`site.*` 属性键 → 环境变量名）

| 属性键 | 环境变量名（推荐；别名另注） | 含义 / 影响面 | 默认值 | 单位 | 实证（注入 → 读回） |
| --- | --- | --- | --- | --- | --- |
| `site.activity-code` | `SITE_ACTIVITY_CODE` | 小程序抽奖与大屏共用活动 code | `timePrize` | — | `QA_ACT` → `activityCode:"QA_ACT"` |
| `site.brand.groom` | `SITE_BRAND_GROOM` | 新郎称呼 | 空 | — | `QA_GROOM` |
| `site.brand.bride` | `SITE_BRAND_BRIDE` | 新娘称呼 | 空 | — | `QA_BRIDE` |
| `site.brand.wedding-date` | `SITE_BRAND_WEDDING_DATE` | 阳历婚期（前端据此换算农历） | 空 | — | `QA_WDATE` |
| `site.brand.date-short` | `SITE_BRAND_DATE_SHORT` | 短日期（如「10月3日」） | 空 | — | `QA_DSHORT` |
| `site.brand.place` | `SITE_BRAND_PLACE` | 地点简称 | 空 | — | `QA_PLACE` |
| `site.brand.address` | `SITE_BRAND_ADDRESS` | 地点详址 | 空 | — | `QA_ADDR` |
| `site.brand.contact` | `SITE_BRAND_CONTACT` | 联系说明 | 空 | — | `QA_CONTACT` |
| `site.brand.title` | `SITE_BRAND_TITLE` | 页面标题 | 空 | — | `QA_TITLE` |
| `site.map.ak` | `SITE_MAP_AK`（别名 `SITE_MAP_BAIDU_AK`） | 百度地图 AK；空则**不加载地图**、降级文案（不白屏） | 空 | — | `QA_MAPAK` → `map.ak:"QA_MAPAK"`；双设时 `SITE_MAP_AK` 胜（`AK_DIRECT`） |
| `site.map.longitude` | `SITE_MAP_LONGITUDE` | BD-09 经度；`0`=未配 | `0` | 度 | `123.5` → `123.5` |
| `site.map.latitude` | `SITE_MAP_LATITUDE` | BD-09 纬度 | `0` | 度 | `45.25` → `45.25` |
| `site.map.zoom` | `SITE_MAP_ZOOM` | 地图缩放级别 | `15` | 级 | `19` → `19` |
| `site.map.place-name` | `SITE_MAP_PLACE_NAME` | 地图标注文字 | 空 | — | `QA_MAPPNAME` |
| `site.share.link` | `SITE_SHARE_LINK` | 微信分享卡片链接 | 空 | URL | `QA_SHARELINK` |
| `site.share.title` | `SITE_SHARE_TITLE` | 分享卡片标题 | 空 | — | `QA_SHARETITLE` |
| `site.share.desc` | `SITE_SHARE_DESC` | 分享卡片描述 | 空 | — | `QA_SHAREDESC` |
| `site.share.image-url` | `SITE_SHARE_IMAGE_URL` | 分享卡片缩略图 | 空 | URL | `QA_SHAREIMG` |
| `site.admin.password` | `SITE_ADMIN_PASSWORD` | 管理台登录密码；空 → `/manage/login` **明确拒绝** | 空 | — | **未验证**（§8.4） |
| `site.admin.token-ttl-seconds` | `SITE_ADMIN_TOKEN_TTL_SECONDS` | 管理端 token 有效期（**全仓无消费点**，签发实际用顶层 `jwt.admin-expire`） | `7200` | 秒 | **未验证**（无消费点，§8.4） |
| `site.features.send-bullet` | `SITE_FEATURES_SEND_BULLET` | 是否允许发弹幕（初始值，运行时可经大屏切换） | `true` | — | `false` → `sendBullet:false` |
| `site.screen.template` | `SITE_SCREEN_TEMPLATE` | 照片墙模板 full/frame/polaroid/kenburns | `full` | — | `QA_TPL` |
| `site.screen.effect` | `SITE_SCREEN_EFFECT` | 切换动画 fade/slide/cube/flip/coverflow/random | `fade` | — | `QA_EFFECT` |
| `site.screen.interval-seconds` | `SITE_SCREEN_INTERVAL_SECONDS` | 每张停留 | `5` | 秒 | `9` |
| `site.screen.transition-ms` | `SITE_SCREEN_TRANSITION_MS` | 切换动画时长（端上夹 200–5000） | `1000` | 毫秒 | `2345` |
| `site.screen.fit` | `SITE_SCREEN_FIT` | 填充 auto/cover/contain/blur | `auto` | — | `QA_FIT` |
| `site.screen.background` | `SITE_SCREEN_BACKGROUND` | 背景 none/stars/hearts/petals/bokeh/snow | `stars` | — | `QA_BG` |
| `site.screen.background-color` | `SITE_SCREEN_BACKGROUND_COLOR` | 纯色底 / background=none 底色 | `#000000` | — | `QA_BGCOLOR` |
| `site.screen.music-url` | `SITE_SCREEN_MUSIC_URL` | 背景音乐地址 | 空 | URL | `QA_MURL` |
| `site.screen.music-name` | `SITE_SCREEN_MUSIC_NAME` | 曲目名 | 空 | — | `QA_MNAME` |
| `site.screen.music-enabled` | `SITE_SCREEN_MUSIC_ENABLED` | 大屏是否放背景乐 | `false` | — | `true` |
| `site.screen.music-volume` | `SITE_SCREEN_MUSIC_VOLUME` | 音量 | `60` | 0–100 | `42` |
| `site.screen.music-mode` | `SITE_SCREEN_MUSIC_MODE` | single/sequence/random/once | `sequence` | — | `random` |
| `site.screen.master-mute` | `SITE_SCREEN_MASTER_MUTE` | 全场静默总开关（只改 muted） | `false` | — | `true` |
| `site.screen.music-playlist` | `SITE_SCREEN_MUSIC_PLAYLIST`（数组元素按下标：`SITE_SCREEN_MUSIC_PLAYLIST_<i>_URL` / `_NAME` / `_ID`） | 歌单（数组；按 `<i>` 下标逐元素注入） | `[]` | — | 注入 `SITE_SCREEN_MUSIC_PLAYLIST_0_URL=PL_QA_URL`、`SITE_SCREEN_MUSIC_PLAYLIST_0_NAME=PL_QA_NAME`、`SITE_SCREEN_MUSIC_PLAYLIST_1_URL=PL_QA_URL2`、`SITE_SCREEN_MUSIC_PLAYLIST_1_NAME=PL_QA_NAME2` → 读回 `musicPlaylist:[{"id":null,"url":"PL_QA_URL","name":"PL_QA_NAME"},{"id":null,"url":"PL_QA_URL2","name":"PL_QA_NAME2"}]` |
| `site.screen.video-volume` | `SITE_SCREEN_VIDEO_VOLUME` | 视频音量 | `80` | 0–100 | `37` |
| `site.screen.video-mode` | `SITE_SCREEN_VIDEO_MODE` | 视频播放方式 full/window | `full` | — | `window` |
| `site.screen.video-loop-mode` | `SITE_SCREEN_VIDEO_LOOP_MODE` | one/loop/order/random/once | `one` | — | `random` |
| `site.screen.video-auto-pause` | `SITE_SCREEN_VIDEO_AUTO_PAUSE` | 视频起播时音乐让位 | `true` | — | `false` |
| `site.screen.video-photo-yield` | `SITE_SCREEN_VIDEO_PHOTO_YIELD` | 视频占屏时照片让位 | `true` | — | `false` |
| `site.screen.video-pause-restore` | `SITE_SCREEN_VIDEO_PAUSE_RESTORE` | 视频暂停时音乐填回 | `true` | — | `false` |
| `site.screen.video-photo-pause-restore` | `SITE_SCREEN_VIDEO_PHOTO_PAUSE_RESTORE` | 视频暂停时照片填回 | `true` | — | `false` |
| `site.screen.video-pause-effect` | `SITE_SCREEN_VIDEO_PAUSE_EFFECT` | 全屏视频期间暂停背景粒子 | `true` | — | `false` |
| `site.screen.password` | `SITE_SCREEN_PASSWORD` | 大屏访问密码；非空 → 派生 `passwordRequired=true`；**绝不进公开配置** | 空 | — | `QA_SCREENPW` → `passwordRequired:true` |
| `site.screen.announce-position` | `SITE_SCREEN_ANNOUNCE_POSITION` | 公告位置 top/bottom/center | `bottom` | — | `center` |
| `site.cue.list` | `SITE_CUE_LIST` | 环节清单（数组） | `[]` | — | **不承载**：写入后 `/config/public.cue.list` 仍为 `[]`（原因见下方脚注） |
| `site.cue.ceremony.announce` | `SITE_CUE_CEREMONY_ANNOUNCE` | 仪式切入公告 | 空 | — | `QA_CERANNOUNCE` |
| `site.cue.ceremony.silence-bullet` | `SITE_CUE_CEREMONY_SILENCE_BULLET` | 仪式切入是否静默弹幕 | `true` | — | `false` |
| `site.cue.ceremony.music-action` | `SITE_CUE_CEREMONY_MUSIC_ACTION` | `pause`=切入暂停·结束恢复 | 空 | — | `pause` |
| `site.cue.ceremony.background` | `SITE_CUE_CEREMONY_BACKGROUND` | 仪式背景预设 | 空 | — | `QA_CERBG` |
| `site.media.storage-path` | `SITE_MEDIA_STORAGE_PATH`（别名 `SITE_MEDIA_PATH`） | 媒体落盘目录 | `./data/media` | 路径 | **未验证**（§8.4） |

> **脚注（`site.cue.list` 为何「不承载」）**：`SitePublicConfigService.effective()` 组装 `PublicConfigDto.Cue` 时**只填 `ceremony` 四字段、不把 `getCue().getList()` 填进去**（`SitePublicConfigService.java:95-100`），`list` 停留在 DTO 的空默认值；运行时真正生效的环节清单来自管理台写入的 `setting/public.cue` 覆盖值（经 `SiteSettingService.mergeInto` 深合并），**不是** yaml / 环境变量里的 `site.cue.list`。故该键对 `/config/public` 无可观测效果（实测写入后仍返回 `list:[]`）。

### 8.3 不属于 `site.*` 的 `SITE_` 变量（独立 `@Value` 占位符）

| 变量名 | 含义 | 默认值 | 单位 | 来源 / 说明 |
| --- | --- | --- | --- | --- |
| `SITE_SCREEN_GRACE_MS` | 大屏「无消费者」宽限期：断连在宽限期内不判停摆 | `15000` | 毫秒 | `ScreenClockService.java:57` `@Value("${SITE_SCREEN_GRACE_MS:15000}")` |
| `SITE_SCREEN_FROZEN_MS` | `IDLE → FROZEN`（深度休眠）阈值 | `86400000` | 毫秒 | `ScreenClockService.java:61` `@Value("${SITE_SCREEN_FROZEN_MS:86400000}")` |

> 这两个名字在代码里**显式写死**，不存在 relaxed-binding 歧义；本轮**未单独注入实证**（其效果经 `/admin/api/screen/status` 的 `lifecycle` 体现，需 ADMIN）。

### 8.4 未验证项（如实标注，未用推断填空）

- `site.admin.password`：唯一直接观测面 `/manage/login` 需**提交凭据**，被工具安全门拦截（未绕过）；配置自检日志也**无法区分**——因 test profile 的 `application-test.yaml:59` 提供了回退 `admin-password: test-admin-pwd`，未注入时该键照样非空、不报「未设置」（本轮已实测到这一「假阴性」）。**机制上与已实证的 30+ 个兄弟键完全一致，但未取得独立观测。**
- `site.media.storage-path`：效果仅在「管理员上传媒体落盘」时可见（`MediaService.mediaDir()`），而获取 ADMIN token 同样需 `/manage/login`（同上被拦）。未取得独立观测。
- `site.admin.token-ttl-seconds`：全仓**无消费点**（`ManageController` 签发用的是顶层 `jwt.admin-expire`），该键可绑定但**无任何可观测效果**。

> ⚠️ **本文上一版在此处出过错，特此更正**：上一版声称 `SITE_ACTIVITY_CODE` / `SITE_MAP_AK` / `SITE_BRAND_TITLE`「并非生效环境变量」——**真机实测证明三者全部生效**（relaxed binding 直连属性键，见上表实证列）。
> 教训：凡未在 yaml 写 `${...}` 的键**也能**用环境变量注入，**不能**据「是否写了占位符」反推「能不能注入」；后续结论一律以「注入 → 读回」实证为准。
> 另：`jwt.*` 是**顶层**前缀（**不存在** `site.jwt.*`），其键同样可用 `JWT_*` 注入（如 `JWT_ADMIN_EXPIRE`，未单独实证）；`site` 下**没有** `invite` 命名空间（邀请函字段不在 `site.*` 配置里，`/config/public.invite` 由 `PublicConfigDto.Invite` 默认值直接构造）。

---

## 9. 同源部署：外网某个功能 404 / 登录失败

### 9.1 症状与根因

现场：外网用域名打开管理台，输密码后只提示 **「登录失败，请检查网络后重试」**，
而后端日志里**一条请求都没有**（请求根本没到 8899）。

两处叠加，且**在本机永远复现不出来**：

1. `src/lib/config.ts` 的 `toViewerHost()` 会把 `http://localhost:8899` 改写成**同源地址**
   （浏览器不直连 8899，靠 `next.config.mjs` 的 `rewrites` 在服务端转发）；
2. `rewrites` 当时**漏了 `/manage/*`** ⇒ `POST /manage/login` 落到 Next，返回 404 HTML ⇒
   前端 `res.json()` 抛错 ⇒ 登录页只剩一句「检查网络」。

本机正常的唯一原因：`toViewerHost()` 命中 `localhost / 127.0.0.1` 会**提前返回原值直连 8899**，
根本走不到 rewrite。

### 9.2 两条必须遵守的规则

**① 新增后端路径 ⇒ 必须同步 `next.config.mjs` 的 `rewrites`。**

管理台 `request<>()` 用到的首段全在这里，少一条就是「某个功能外网 404」：

```
/admin/api  /config  /media  /image/raw  /image/thumb  /avatar/raw
/image/screen-list  /image/list
/quiz  /catch  /vote  /shake        （互动玩法的公开读：/state /join /answer /report /pick）
/wxconfig   /manage  /activity  /invite/rsvp(+mine/summary)  /invite/unlock  /ws
```

> **`/quiz|/catch|/vote|/shake` 是「互动控制台永远显示未开始」的真凶**（2026-11-06）：
> `adminApi.gameState()` 走同源相对路径，管理台挂载时拉 `/quiz/state` 等三条，
> 没登记就回 404 HTML ⇒ 控制台一直是默认态（后台明明开着问答）。
> 这四组各有 `/state /join /answer /report /pick`，逐条登记会漏，直接按前缀代理；
> `src/app` 下没有同名路由，通配不会吞掉页面。

> **`/image/screen-list` 与 `/image/list` 是「大屏不显示照片」的真凶**（2026-11-06）：
> `/image/raw`、`/image/thumb` 只解决「拿到地址后能不能取图」，而大屏是**先要列表**。
> 列表两条漏登记时两个请求都变 404 HTML ⇒ `ImagesCarousel` 的 `applyList` 一次都没跑过 ⇒
> `images` 为空 ⇒ **大屏上只有动态背景、一张照片都没有**（不是裂图，是根本没有元素）。
> 与登录那次同一个形状：本机 `LOCAL_HOSTNAMES` 直连 8899 永远正常，换 host 全黑。
> 自检：`node scripts/verify-same-origin-proxy.mjs`（20 项，含这两条 + `/image/raw` 回图）。

> 与 `jwt.white-list` 是同一类放射性配置：**编译、启动、单测、本机手点全都不报错**，
> 只有「换个 host 访问」时才暴露。

**② 同源地址要用 `location.host`（带端口），不能用 `location.hostname`。**

`hostname` 不含端口，改写后会把端口丢掉，于是：

| 页面地址 | 用 hostname 得到 | 结果 |
| --- | --- | --- |
| `http://192.168.10.13:3000/admin` | `http://192.168.10.13` | 打到 80 端口 → 全挂 |
| `https://ws.ylpxz.top:8443/admin` | `https://ws.ylpxz.top` | 打到 443 → 全挂 |
| `https://ws.ylpxz.top/admin`（443） | `https://ws.ylpxz.top` | 正确（所以线上一直没暴露） |

`location.host` 带端口，同源语义才对得上 —— rewrites 按路径转发，与端口无关。

### 9.3 自检

```bash
node web/scripts/verify-same-origin-proxy.mjs
```

15 项：静态钉住 8 条 rewrite 与 `location.host` 写法；运行时要 **`:3000`（前端端口）上的后端路径**
逐条返回 JSON。判据刻意用**「不是 404 HTML」**而不是状态码 ——
后端 401/400 都说明转发成功了，只有 Next 自己回的 `text/html` 才是漏配。

### 9.4 改完要做什么

- `next dev`：改 `next.config.mjs` 会**自动重启**（进程会退出，需要重新拉起）。
- `next build` 产物：**必须重新 build 并重启**，否则线上还是旧配置。
- 顺手验证一次「非 localhost 访问」：手机或另一台机器用局域网 IP 打开 `/admin` 登录，
  这次能登进去才算真的修好。
