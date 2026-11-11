# 15 · 家庭宽带（动态公网 IP）用公众号：给微信请求一条固定出口

> 适用：家里宽带是**动态公网 IP**，用 Lucky 做 DDNS 更新域名解析 + 域名反代，
> 想启用公众号的 JS-SDK（分享卡片、微信内一键导航 `wx.openLocation`）。

## 0. 先分清两件事：Lucky 解决的是「入站」

| 方向 | 谁在连 | 微信校验什么 | 动态 IP 影响 |
| --- | --- | --- | --- |
| **入站**：宾客用手机打开 `https://ws.ylpxz.top/invite/film` | 手机 → 你家 | 只认**域名** + 域名根目录的 `MP_verify_*.txt` | 无影响。Lucky 的 DDNS + 反代完全够用 |
| **出站**：你的服务器调 `api.weixin.qq.com` 换 access_token / jsapi_ticket | 你家 → 微信 | 只认**源 IP** | **这就是唯一卡点** |

也就是说：**Lucky 做得再完美，也改变不了「你调微信时用的是哪个 IP 出去」**。
家宽重拨一次 IP 变了，白名单里那个旧 IP 立刻失效，日志就是：

```
errcode=40164 errmsg=invalid ip 221.194.227.102, not in whitelist
```

而且公众号后台改 IP 白名单**要管理员扫码、没有开放 API**，脚本刷不了；
手机端点「导航」时也只会静默失败。所以「动态 IP 直连」这条路是死的，必须给微信请求找一条固定出口。

## 1. 三条路，按成本排序

| 方案 | 要什么 | 成本 | 稳定性 |
| --- | --- | --- | --- |
| **A. 找运营商要固定公网 IP** | 打电话问当地电信/联通有没有「固定 IP」增值包 | 部分地区 ¥10~30/月，部分地区不提供 | 最好，一步到位，不用代理 |
| **B. 一台最低配云主机做「纯出口代理」**（本文重点） | 1 核 1G 轻量云主机（Ubuntu/Debian） | 新用户首年约百元，续费几十元/月 | 好 |
| **C. 后端整体上云** | 迁移库 + 媒体文件，Lucky 改成指回云主机 | 同 B 的机器 + 迁移工时 | 最好，但改动大 |

A 有就优先 A（最省事，什么都不用改）。没有就走 B。

**不要试的**：云函数 / Cloudflare Workers（出口 IP 是共享池，会变，白名单照样失效）、
脚本自动改白名单（无 API）、DDNS 指向自己（方向反了，那是入站）。

## 2. 方案 B：云主机只做「出口」，家里什么都不用装

关键认知：**微信只要求「出口 IP 固定」，不要求「你自己就是那个 IP」**。
所以云主机上连 tinyproxy 都可以不装 —— 只用它的 sshd 就够。

### 2.1 云主机（Ubuntu / Debian）

```bash
# 什么都不用装，确认 sshd 在跑即可
systemctl status ssh

# 建议：只允许密钥登录，禁用密码
sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
systemctl restart ssh
```

家里这台机器的公钥放进 `~/.ssh/authorized_keys`。

> 规格：1 核 512M~1G、1Mbps 带宽足够 —— 这条链路一天只有几次请求、每次几百字节。

### 2.2 家里（Windows）建立并保持隧道

手动试一次：

```powershell
ssh -N -D 127.0.0.1:1080 `
    -o ServerAliveInterval=30 -o ServerAliveCountMax=3 `
    -o ExitOnForwardFailure=yes `
    root@<云主机IP>
```

`-D 127.0.0.1:1080` 只监听本机回环（**不要写 0.0.0.0**，否则同网段的人都能拿它当代理）。

`-N` 表示不执行远程命令，窗口里不会有输出，这是正常的。

**做成开机自启 + 断线重连**（家宽掉线后要能自己恢复）：

新建 `C:\wedding\wx-proxy.ps1`：

```powershell
# 微信 API 出口隧道：断了自动重连
$ErrorActionPreference = 'Continue'
while ($true) {
    & ssh -N -D 127.0.0.1:1080 `
        -o ServerAliveInterval=30 -o ServerAliveCountMax=3 `
        -o ExitOnForwardFailure=yes -o StrictHostKeyChecking=accept-new `
        root@<云主机IP>
    Start-Sleep -Seconds 5
}
```

注册成「登录即启动」的计划任务（管理员 PowerShell 一次即可）：

```powershell
$action  = New-ScheduledTaskAction -Execute 'powershell.exe' `
           -Argument '-NoProfile -WindowStyle Hidden -File C:\wedding\wx-proxy.ps1'
$trigger = New-ScheduledTaskTrigger -AtLogOn
Register-ScheduledTask -TaskName 'WeddingWxProxy' -Action $action -Trigger $trigger `
    -RunLevel Highest -Force

# 立刻起一次，不用等重启
Start-ScheduledTask -TaskName 'WeddingWxProxy'
```

> ⚠️ 用 `-AtLogOn` 而不是 `-AtStartup -User SYSTEM`：**SYSTEM 账户读不到你自己的
> `~/.ssh` 密钥**（它会去 `C:\Windows\System32\config\systemprofile\.ssh\`），
> 表现为隧道反复认证失败。代价是需要有人登录桌面 —— 家里的常开机通常没问题。
> 若确实要「无人登录也跑」，得把密钥复制到 SYSTEM 的 profile 下，或用 NSSM 把它包成服务。

### 2.3 后端指向这条隧道

启动后端**之前**设环境变量（`run-debug-backend.cjs` 会继承当前进程环境）：

```bat
set WX_API_PROXY=socks5://127.0.0.1:1080
node run-debug-backend.cjs
```

生产（systemd / 容器）同理：

```
WX_API_PROXY=socks5://127.0.0.1:1080
```

> 支持 `socks5://`（ssh -D）与 `http://host:port`（squid/tinyproxy）两种。
> HTTP 代理需要认证时再加 `WX_API_PROXY_AUTH=user:pass`。
> **不设这个变量时行为与直连完全一致**，所以随时可以回滚。

### 2.4 白名单填「云主机」的 IP

公众号后台 → 设置与开发 → 基本配置 → **IP 白名单** → 填云主机的**公网出口 IP**。
（在云主机上 `curl ifconfig.me` 确认；如果是 NAT 型实例，填 NAT 网关的 EIP。）

**不要填家里的 IP** —— 那正是会变的那个。

### 2.5 验证

1. 后端启动日志应出现：

   ```
   微信接口将经出口代理 127.0.0.1:1080 发出 —— 公众号 IP 白名单请登记该代理的出口 IP
   ```

2. 日志里 `errcode` 从 `40164` 变成 `0`：

   ```
   微信获取accessToken: xxx 字符
   微信获取ticket: xxx 字符
   ```

3. 手机微信里打开邀请函 → 点「导航」→ 应弹出微信地图页（右下「导航」可再选高德/百度）。

4. 想更直接：链接后加 `?__navdebug=1`，面板里 `wxSdk=true` 就说明签名通了。

## 3. 如果不想让家里维持 SSH 长连接（改用 tinyproxy）

云主机上：

```bash
apt install -y tinyproxy
```

`/etc/tinyproxy/tinyproxy.conf` 关键几行：

```
Port 3128
Listen 0.0.0.0
BasicAuth wxuser 换成你的强密码
Allow 0.0.0.0/0
```

```bash
systemctl restart tinyproxy
```

家里：

```
WX_API_PROXY=http://<云主机IP>:3128
WX_API_PROXY_AUTH=wxuser:换成你的强密码
```

⚠️ 这会**在公网上开一个 3128 端口**，必须配 BasicAuth，并建议在云主机安全组里
只放行家里宽带的地址段（家宽 IP 虽然会变，但通常同一个 /16 段内变化，可先放宽到省段）。
安全性上仍不如 SSH 隧道，所以列为备选。

## 4. 常见坑

| 现象 | 原因 |
| --- | --- |
| 配了代理仍然 40164 | 白名单填的是家里 IP，不是云主机 IP；或云主机是 NAT 实例，出口是 EIP 而非私网 IP |
| 隧道断了以后分享卡片突然失效 | access_token 有约 7000s 缓存，断线不会立刻炸；下次刷新才失败。计划任务的重连逻辑就是为这个准备的 |
| 同一公众号在两处都刷 token | access_token **全局唯一**，后刷的会把先刷的顶掉（`errcode 40001`）。所以只让一处调用微信 API |
| Lucky 反代到非标端口能不能用 | JS 安全域名只认**域名**、不认端口，所以非标端口能过；但证书必须是受信任的 HTTPS（自签不行） |
| 家宽 80/443 被运营商封 | 与本文无关，是入站问题：用 Lucky 的非标端口 + 受信任证书即可；微信不校验端口 |

## 5. 回滚

去掉 `WX_API_PROXY` 环境变量重启即可，代码行为与直连完全一致（`HttpClient.buildClient()`
在没有该变量时直接返回默认 client）。停掉计划任务 `WeddingWxProxy` 即可关掉隧道。
