/**
 * 后端环境地址（迁自旧 `utils/base.ts`）。
 *
 * 依据小程序版本自动切换：
 * - develop（开发版）/ trial（体验版）→ 联调地址（三选一，见 `DEV_PREFER`）
 * - release（正式版）→ 线上地址
 *
 * ═══════════════════════════════════════════════════════════════
 * ★ 先记住这一条：微信小程序对 `wx.request` 的域名有**四条铁律**
 *     —— HTTPS / 已 ICP 备案 / **不能是 IP** / **不能带端口**。
 *
 *   联调期如果地址是 `http://192.168.x.x:8899`（IP + 端口 + http），
 *   **四条全违反 ⇒ 真机非调试模式必然连不上**。这不是 bug：
 *   「开调试模式」的本质就是**跳过域名校验**，所以只有它能通。
 *   内网穿透给的 `*.trycloudflare.com` 之类**未备案，进不了白名单**，
 *   只能配合调试模式，**不能替代正式部署**。
 *
 *   ⇒ 想「不开调试也能连」+「手机不在局域网也能连」，
 *     唯一出路就是走**已备案的 HTTPS 域名**。
 * ═══════════════════════════════════════════════════════════════
 *
 * ─── 三个候选地址（2026-10-07 实测现状） ────────────────────────
 *
 * ① `PUBLIC_ORIGIN = https://wsapi.ylpxz.top`  ← **当前默认，首选**
 *    已备案 HTTPS 域名，**反向代理到本机 8899**（实测两处
 *    `/config/public` 的 `brand.title` 完全一致 ⇒ 就是同一个后端）。
 *    优点一套带走：
 *      · 手机走 4G 也直接可达，**不需要 EasyTier / 不需要同 WiFi**
 *      · 满足四条铁律 ⇒ **非调试模式也能连**（前提是公众平台已加白名单）
 *      · `<image>` 的 HTTPS 限制一并解决（http 图片真机会静默不显示）
 *      · 本机改代码 → 公网立刻生效，不用额外部署
 *    唯一依赖：那条反代链路不能断（断了就全部回退到 ② 或 ③）。
 *
 * ② `LAN_ORIGIN = http://192.168.1.13:8899`
 *    物理局域网。手机连**电脑所接的同一个路由器 WiFi** 时可用。
 *    本机以太网 IP 会变（DHCP），用前先核对：
 *      node -e "const os=require('os');Object.values(os.networkInterfaces()).flat()
 *        .filter(i=>i.family==='IPv4'&&!i.internal).forEach(i=>console.log(i.address))"
 *
 * ③ `EASYTIER_ORIGIN = http://192.168.10.13:8899`
 *    EasyTier 虚拟网 `192.168.10.0/24`（本机 `.13`）。手机**装了且在线**才可用。
 *    查在线情况：`C:\Windows\System32\easytier-cli.exe peer`（没有手机条目 = 没在线）。
 *    注意本机 `Proxy CIDRs` 为空 ⇒ 物理段 `192.168.1.0/24` **不在虚拟网内**，
 *    手机按 `192.168.1.13` 打过来必然超时。
 *
 *    以上 ②③ 都是 http + IP + 端口 ⇒ **真机必须开调试模式**。
 *
 * ─── 排查顺序（固定，别跳步） ─────────────────────────────────
 *   1. 设备在不在同一张网（或走公网域名）→ `easytier-cli.exe peer`
 *   2. 后端在不在听 → `netstat -ano | findstr :8899`（应为 `0.0.0.0:8899`；
 *      **但绑 0.0.0.0 ≠ 外部能路由到它**，这是最容易误判的一点）
 *   3. 最后才怀疑地址写错
 *
 *   想看手机请求到底有没有到后端，**别翻后端日志**：Spring 无 access log，
 *   日志里一个客户端 IP 都不会有。
 *
 *   防火墙结论（已实测，不必再查）：EasyTier 会给虚拟网卡加**绑定接口**的放行
 *   规则，虚拟网流量不受 `java.exe`「公用=阻止」影响。**手机不回 ping 是正常行为**
 *   （默认不答非网关 ICMP），不能当故障证据。
 *   本机**只有有线网卡**（`wlansvc` 未运行）⇒「电脑开热点」不可用。
 * ─────────────────────────────────────────────────────────────
 *
 * 运行时覆盖（只作用于当前设备，开发者工具里最顺手，**不必重新编译**）：
 *   wx.setStorageSync('__api_origin__', 'https://wsapi.ylpxz.top')  // 生效
 *   wx.removeStorageSync('__api_origin__')                           // 还原
 * 仅 develop / trial 生效，避免残留值影响正式版。
 */

/** ① 公网域名（已备案 HTTPS，反代本机 8899）——三选一里唯一「非调试也能用」的 */
const PUBLIC_ORIGIN = 'https://wsapi.ylpxz.top'

/** ② 物理局域网地址：手机连同一个路由器 WiFi 时用它 */
const LAN_ORIGIN = 'http://192.168.1.13:8899'

/** ③ EasyTier 虚拟网地址：手机装了 EasyTier 且在线时用它 */
const EASYTIER_ORIGIN = 'http://192.168.10.13:8899'

/**
 * 联调地址选哪个。改这一处即可，不用动下面：
 *  - 'public'   → PUBLIC_ORIGIN   （默认。手机任意网络可达 + 非调试可用）
 *  - 'lan'      → LAN_ORIGIN      （手机同 WiFi）
 *  - 'easytier' → EASYTIER_ORIGIN （手机 EasyTier 在线）
 */
const DEV_PREFER: 'public' | 'lan' | 'easytier' = 'public'

/** 线上正式地址（必须 HTTPS + 已备案，且已加入公众平台 request 合法域名） */
const PROD_ORIGIN = 'https://wsapi.ylpxz.top'

/** 运行时覆盖用的 storage 键；值应为完整源，如 `https://wsapi.ylpxz.top` */
const ORIGIN_STORAGE_KEY = '__api_origin__'

const DEV_CANDIDATES: Record<'public' | 'lan' | 'easytier', string> = {
    public: PUBLIC_ORIGIN,
    lan: LAN_ORIGIN,
    easytier: EASYTIER_ORIGIN,
}

const accountInfo = wx.getAccountInfoSync()
const envVersion = (accountInfo.miniProgram && accountInfo.miniProgram.envVersion) || 'release'

/** 读取运行时覆盖值（规范化：去空白、去尾部斜杠）。读不到就返回空串。 */
function readRuntimeOrigin(): string {
    try {
        const raw = wx.getStorageSync(ORIGIN_STORAGE_KEY)
        return typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : ''
    } catch {
        return ''
    }
}

const DEV_ORIGIN = DEV_CANDIDATES[DEV_PREFER] || PUBLIC_ORIGIN

/** develop / trial 共用联调地址（真机预览与真机调试的 envVersion 都是 develop） */
const GDEnvs: Record<string, string> = {
    develop: DEV_ORIGIN,
    trial: DEV_ORIGIN,
    release: PROD_ORIGIN,
}

/** 正式版不吃运行时覆盖，防止调试残留把真实用户引到联调地址 */
const override = envVersion === 'release' ? '' : readRuntimeOrigin()

export default override || GDEnvs[envVersion]
