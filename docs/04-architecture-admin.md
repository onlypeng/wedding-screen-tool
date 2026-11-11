# WeddingShow 增量架构设计 · Web 管理后台（`/admin`）

> 文档类型：增量架构设计 + 任务分解（施工图）
> 版本：v1.0
> 作者：高见远（架构师）
> 上游输入：`docs/03-prd-admin.md`（增量 PRD v1.0）、`docs/02-architecture.md`（§4 契约 / §5 鉴权 / §10 共享知识）、现有 `web/` 工程
> 状态：待工程师施工

| 项目信息 | 内容 |
| --- | --- |
| Language | 中文 |
| 增量落点 | `web/src/app/admin/**` + `web/src/lib/{request,adminApi,config}.ts` 微调 |
| 硬约束 | **后端零改动**（21 项契约原样复用）；不新增任何 npm 依赖；不引入组件库/状态库 |
| 零回归目标 | `/invitation`、`/screen` 行为不变（回归验证项见 §7.3） |

---

## 1. 增量实现方案

### 1.1 现状核实（工程师必读，以实际代码为准）

对现有代码逐文件核对后，确认以下事实，它们直接决定改造点：

| # | 现状 | 对本轮的影响 |
| --- | --- | --- |
| 1 | `request.ts` 已定义 `setUnauthorizedHandler`，但**全工程无任何调用方注册**该回调 | 回调签名可以安全地「收窄参数化」，无存量消费方需要迁移 |
| 2 | `request.ts` 401 分支**无条件** `setToken(null)`（清 USER Token），不区分本次请求注入的是哪种 Token，也不清 adminToken | **必须改造**：这是 PRD §4.8 / 决策 4 的核心缺口 |
| 3 | `request.ts` 已支持 `token?: string \| null` 与 `useAdminToken?: boolean` 两种注入方式 | 保留两者（向后兼容），在其上新增「Token 类型推断」用于 401 分流 |
| 4 | `adminApi.uploadImage` **绕过 `request()`**，直接 `fetch` + 硬编码 `'wedding_admin_token'` 字符串，且 **HTTP 401 不处理**（直接返回解析后的 JSON） | **必须改造**：收敛到 `request()`，否则上传触发的 401 无法进入统一过期处理 |
| 5 | `adminApi.adminSendBullet` 存在但**无任何 UI 调用方**，且无独占类型（返回 `request<string>`） | 按决策 5 直接删除，无连带清理 |
| 6 | `types/models.ts` 的 `LoginResult / ActivityWinUser / BulletManageItem / ImageItem` 已存在且与后端 JSON 字段逐一对应 | **类型零改动**，本轮只消费 |
| 7 | `/invitation` 只调 `getH5Config`（`token: null`）；`/screen` 只调 `api.getImageList()`（无 Token）；两者**均不注册 401 回调、不持有任何 Token** | 改造对二者的影响面极小（见 §7.3 回归验证项） |
| 8 | `localStorage` key 已统一：USER=`wedding_user_token`、ADMIN=`wedding_admin_token`（`request.ts` 内常量，`adminApi.ts` 注释一致） | adminToken 存储沿用，**不新增 key**；删除 `uploadImage` 里的硬编码字符串 |
| 9 | 工程惯例：页面 `'use client'` + 顶层组件组合；`lib/*` 纯函数；组件默认导出；样式优先 Tailwind 原子类 + `globals.css` 少量语义类 | 新代码照此惯例 |
| 10 | `config.ts` 目前只有 `API_BASE_URL / WS_URL / WS_RECONNECT_DELAY / CAROUSEL_INTERVAL` | 新增 `ACTIVITY_CODE` 常量（决策 7） |

### 1.2 登录守卫设计：单页内 state 切换（取舍说明）

**采用：`AdminPage` 顶层以 React state 切换「登录表单 ↔ 后台主界面」，不做客户端重定向。**

```
/admin 渲染流程
  mount → status='checking'（读 localStorage，防 SSR 水合闪烁）
        → 有 adminToken → status='authed' → <AdminShell/>
        → 无 adminToken → status='guest'  → <LoginForm/>
  login(pwd) 成功（code===200 且 data.role==='ADMIN'）→ setAdminToken → status='authed'
  任一管理接口 HTTP 401（经 request.ts 分流回调）→ setAdminToken(null) → status='guest' + 过期提示
  logout() → setAdminToken(null) → status='guest'
```

| 方案 | 优点 | 缺点 | 结论 |
| --- | --- | --- | --- |
| **单页 state 切换（采用）** | 守卫仅一处；切换零路由开销、列表不重挂载；实现最简 | 无 URL 状态（刷新后回默认 Tab） | ✅ 与 PRD §4.1 决策一致 |
| 客户端重定向（`router.replace('/admin?...')`） | URL 可收藏 | 需在渲染期做 effect 重定向，多一次导航水合；守卫仍要写在页面级；Tab 状态还得另找载体 | ❌ 收益为零、复杂度更高 |

补充两点设计约束：
1. **防 SSR 水合闪烁**：`localStorage` 只能在客户端读。`status` 初始值必须为 `'checking'`，在 `useEffect` 中读取后再落入 `'guest'|'authed'`；`checking` 期间渲染一个中性占位（空白或居中 Spinner），避免「登录表单闪一下再变后台」。
2. **守卫是唯一入口**：`AdminShell` 不再自行判断 Token（信任父组件）；401 回调是唯一能把 `authed` 打回 `guest` 的运行时路径，保证「退出/过期/伪造 Token」三条路径行为一致。

### 1.3 Tab 切换方案

- `AdminShell` 内 `useState<AdminTab>('winners')`，`AdminTab = 'winners' | 'bullets' | 'images' | 'settings'`。
- Tab 栏 = 顶部一行按钮（当前项高亮，Tailwind 原子类），右侧固定「退出登录」。
- 内容区按当前 Tab **条件渲染**（非 `display:none` 保活）：**采用条件渲染**。理由：四个 Tab 数据量都不大，重新拉取成本可接受；保活会让四份列表（尤其图片 Base64）同时驻留内存，与 §1.6 的内存策略矛盾。每次切入 Tab 重新加载，天然获得最新数据（中奖人/弹幕在现场是高频变化数据）。
- Tab 间切换不重置 `AdminPage` 的登录态；Tab 组件各自管理自己的加载/错误状态。

### 1.4 上传与 Base64 大图的前端处理

**上传（multipart）：**
- `<input type="file" accept="image/*" multiple>` → `FormData`（字段名必须为 `file`，与后端 `@RequestParam("file")` 对齐）→ 走改造后的 `request()`（新增 `formData` 支持，见 §4）。
- 多选文件（P1-F9）：**逐张串行上传**（`for...of` + `await`），不并发——后端 multipart 上限 100MB/请求，串行可控且失败定位明确；每张上传完成即时刷新该项占位状态。
- 上传中：目标格子渲染占位（文件名 + Spinner）；失败：占位变红并保留「重试」（P1-F9）。
- 上传成功后调用 `getImageList()` 整表刷新（后端无单图详情接口，整表刷新最简单且与小程序行为一致）。

**Base64 大图的内存与渲染策略**（`/image/list` 返回全量 Base64，单图可达数 MB，列表多图时必须控制）：

| 策略 | 说明 |
| --- | --- |
| **懒加载** | 九宫格 `<img loading="lazy" decoding="async">`，视口外不解码 |
| **固定格子 + cover** | 4 列、格子固定尺寸（如 `aspect-square`），`object-fit: cover`；不按原图尺寸渲染 |
| **限制预览尺寸** | 点击放大预览（P2-F12）用 Modal，图片 `max-h-[80vh] max-w-[80vw] object-contain`，不铺原尺寸 |
| **及时释放** | Tab 切走即卸载组件（§1.3 条件渲染），Base64 字符串随组件卸载可被 GC；删除图片后同步从 state 移除 |
| **不做缩略图服务** | 契约不变（后端零改动），前端无法拿到小图；`object-fit + lazy` 已够用，明示为已知限制 |

辅助工具：`formatFileSize(bytes)`（B/KB/MB）与 `toImageSrc()`（`adminApi.ts` 已有）复用。

### 1.5 分页与搜索的前端策略

- **弹幕分页**：`getBulletList(pageNum, 20, 0)`，「加载更多」`pageNum+1` 追加；**「没有更多了」判定**：返回条数 `< 20` 即视为到底（后端返回 `List` 无 `total` 字段，启发式判定，写入代码注释）。
- **中奖人搜索**：**纯前端过滤**（PRD F3 明确「无需请求后端」），`useMemo` 按 `nickName.includes(keyword)` 过滤（`openid` 也纳入匹配以对齐小程序端行为），输入框受控。
- **图片/设置**：不分页（`/image/list` 全量、`/manage/setting` 单值）。
- **失败回滚**：中奖人 `isget` 开关、弹幕禁言开关均采用**乐观更新 + 失败回滚**（切换 UI → 调接口 → `code!==200` 或抛错时还原旧值并 Toast 后端 `msg`）。

### 1.6 401 分流与回调传递路径

现状缺口（§1.1-#2）的改造方案：

1. `RequestOptions` 不新增必填项；新增内部「Token 类型推断」：`useAdminToken===true → 'admin'`；否则 `token===null → 'none'`；否则 → `'user'`。
2. 401 时按类型**只清对应的 storage key**：`'admin' → setAdminToken(null)`、`'user' → setToken(null)`、`'none' → 不清任何 key`。
3. `setUnauthorizedHandler` 签名参数化：`(reason: 'user' | 'admin') => void`。**向后兼容**：TS 允许把无参函数赋给带参函数类型，且当前无注册方。
4. `adminApi.uploadImage` 收敛到 `request()`（新增 `formData` 选项），使上传的 401 也进入统一分流。

**回调传递路径**（全工程唯一注册点在 `/admin`）：

```
request.ts（HTTP 401, kind='admin'）
  → setAdminToken(null)（清存储）
  → unauthorizedHandler('admin')
  → AdminPage useEffect 中注册的回调
      → setStatus('guest') + setExpiredHint('登录已过期，请重新登录')
  → LoginForm 顶部展示过期提示
```

- `AdminPage` 卸载时执行 `setUnauthorizedHandler(null)`（effect cleanup），避免悬空引用。
- `/invitation`、`/screen` 不注册回调：401 行为与现状等价（见 §7.3）。

---

## 2. 文件清单（逐文件，[N]新增 / [M]修改 / (keep)不变）

> 共 **16 个文件**：新增 12、修改 3、可选修改 1。类型文件零改动。

| 相对路径（`web/` 下） | 处置 | 改动内容 |
| --- | --- | --- |
| `src/lib/request.ts` | **[M]** | ① 新增 `formData?: FormData` 请求选项（body 为 FormData 时不设 `Content-Type`，由浏览器补 boundary）；② 401 分流：按 Token 类型只清对应 key（USER→`setToken(null)`、ADMIN→`setAdminToken(null)`、none→不清）；③ `setUnauthorizedHandler` 回调参数化为 `('user'\|'admin')=>void`；④ `request/api/get*Token/set*Token` 既有公开签名**不变** |
| `src/lib/adminApi.ts` | **[M]** | ① 删除 `adminSendBullet`（决策 5，死代码）；② `uploadImage` 重写为走 `request()` + `formData` + `useAdminToken`（移除硬编码 key 与裸 fetch，401 收敛进统一分流）；③ 其余函数签名不动；④ 新增 `formatFileSize(bytes: number): string` 工具（或放此处，供九宫格展示） |
| `src/lib/config.ts` | **[M]** | 新增 `export const ACTIVITY_CODE = 'timePrize';`（决策 7，注释标注来源 PRD Q1/旧 PRD C24） |
| `src/types/models.ts` | (keep) | `LoginResult/ActivityWinUser/BulletManageItem/ImageItem` 已与契约一致，**零改动**（见 §5） |
| `src/types/api.ts` | (keep) | 零改动 |
| `src/app/admin/page.tsx` | **[N]** | `'use client'`；登录守卫唯一入口（`checking/guest/authed` 三态）；注册/注销 401 回调；持有过期提示文案；渲染 `<LoginForm/>` 或 `<AdminShell/>` |
| `src/components/admin/LoginForm.tsx` | **[N]** | 密码输入（`type=password`）、回车提交、提交中禁用按钮（P1-F8）、错误提示区（「密码错误」/ 过期提示由 props 传入） |
| `src/components/admin/AdminShell.tsx` | **[N]** | 顶部栏（4 个 Tab + 退出登录按钮）+ 内容区条件渲染；`AdminTab` 状态机 |
| `src/components/admin/useAdminAuth.ts` | **[N]** | 自定义 hook：adminToken 读取/`checking` 态、`login(pwd)`、`logout()`；返回 `{status, login, logout}` |
| `src/components/admin/useToast.ts` | **[N]** | `useToast(): {toasts, showToast(msg, type?)}`，自动消失（约 2.5s） |
| `src/components/admin/Toast.tsx` | **[N]** | Toast 渲染层（右上/顶部居中，success/error 两态） |
| `src/components/admin/ConfirmDialog.tsx` | **[N]** | 通用二次确认弹层：`{title, message, confirmText, onCancel, onConfirm}`；遮罩 + Esc/点击遮罩取消 |
| `src/components/admin/ListStates.tsx` | **[N]** | 列表三态复用组件：`ListLoading`（骨架屏）/`ListError`（错误 + 重试）/`ListEmpty`（「暂无数据」），P1-F10 |
| `src/components/admin/WinnersTab.tsx` | **[N]** | F3：`getActivityWinList(ACTIVITY_CODE)`；搜索框前端过滤；`isget` 开关乐观更新 + 失败回滚；三态 |
| `src/components/admin/BulletsTab.tsx` | **[N]** | F4：`getBulletList(pageNum,20,0)` 分页 + 「加载更多」；禁言二次确认（ConfirmDialog）；禁言行灰显 + ⛔；三态 |
| `src/components/admin/ImagesTab.tsx` | **[N]** | F5：九宫格（lazy/cover/文件名/大小）；`uploadImage`（多选串行 + 占位/重试）；删除二次确认；「推送刷新大屏」（`-1 sessions为空` 如实 Toast）；三态 |
| `src/components/admin/SettingsTab.tsx` | **[N]** | F6：`getManageSetting()` 只读徽标 + 说明文案；加载态 |
| `README.md`（或 `web/README.md`） | **[M]可选** | AD-4 补充 `/admin` 使用说明与部署提示（P2-4 精神，非本轮验收项） |

**明确不改动的文件**：`src/app/{layout,page,invitation/page,screen/page}.tsx`、`src/components/{invitation,screen}/**`、`src/lib/{ws,wx}.ts`、`package.json`、`tsconfig.json`、`tailwind.config.ts`、`globals.css`（admin 样式全部用 Tailwind 原子类，不进全局 CSS，避免污染 C 端）。

---

## 3. 组件树与状态流转

```
AdminPage（src/app/admin/page.tsx，'use client'，守卫唯一入口）
│  state: authStatus('checking'|'guest'|'authed')、expiredHint(string|null)
│  effect: mount 读 adminToken → guest/authed；注册 setUnauthorizedHandler(reason)
│          reason==='admin' → setAdminToken(null) + status='guest' + expiredHint
│          cleanup → setUnauthorizedHandler(null)
│
├─ status==='checking' → <居中 Spinner/>（防 SSR 水合闪烁）
│
├─ status==='guest' → <LoginForm expiredHint={expiredHint} onLogin={...}/>
│       内部 state: pwd、submitting、error
│       提交 → adminLogin(pwd)
│         ├─ code===200 && data.role==='ADMIN' → setAdminToken(data.token) → onLogin() → status='authed'
│         ├─ code===-3 → error='密码错误'
│         └─ 其他/网络错误 → error=res.msg 或 '登录失败，请重试'
│
└─ status==='authed' → <AdminShell onLogout={...}/>
        │  state: activeTab('winners'|'bullets'|'images'|'settings')
        │  hooks: useToast() → showToast(msg, type)
        │  退出登录 → setAdminToken(null) → onLogout() → status='guest'
        │
        ├─ Tab='winners'  → <WinnersTab showToast={showToast}/>
        │     state: list、loading、error、keyword、pendingIds(Set，乐观更新中)
        │     加载: getActivityWinList(ACTIVITY_CODE)
        │     过滤: useMemo(nickName/openid 含 keyword)
        │     开关: 乐观置位 → setGetInfo(openid, state) → 失败回滚 + Toast(msg)
        │
        ├─ Tab='bullets'  → <BulletsTab showToast={showToast}/>
        │     state: list、pageNum、hasMore、loadingMore、loading、error、confirmTarget
        │     加载: getBulletList(pageNum,20,0)；hasMore = 上页返回数===20
        │     禁言: ConfirmDialog（仅切到 isBan=true 时）→ banUserByBulletId → 成功更新行 / 失败回滚
        │
        ├─ Tab='images'   → <ImagesTab showToast={showToast}/>
        │     state: images、loading、error、uploading(Map<name, 'uploading'|'failed'>)、confirmDelete
        │     列表: getImageList()；格子 <img loading="lazy" object-cover>
        │     上传: FormData(逐张串行) → 成功整表刷新 / 失败占位标红可重试
        │     删除: ConfirmDialog → deleteImage(id) → 本地移除
        │     推送: notifyImageUpdate() → code===200 Toast「推送成功」/ code===-1 Toast(res.msg)
        │
        ├─ Tab='settings' → <SettingsTab/>
        │     state: setting(boolean|null)、loading、error
        │     加载: getManageSetting() → 只读徽标
        │
        └─ 公共: <ConfirmDialog/>（各 Tab 自持触发状态）、<Toast/>（挂 AdminShell 层）
```

**adminToken 获取方式约定**：组件内**不直接** `localStorage.getItem`；一律经 `request.ts` 的 `getAdminToken()/setAdminToken()`（唯一存储读写点），hook `useAdminAuth()` 只在 `AdminPage` 层使用。401 回调同样只挂在 `AdminPage`，子组件无需感知过期逻辑——它们只会在请求抛 `RequestError(401)` 时走各自的 error 分支（UI 随守卫切换被卸载）。

---

## 4. `request.ts` 改造后的最终签名（TypeScript 片段）

```ts
// ---------- 401 分流相关（新增/修改部分） ----------

/** Token 注入类型：由请求选项推断，决定 401 时清理哪个存储 key */
type TokenKind = 'user' | 'admin' | 'none';

/** 401 回调原因：本次请求是以哪种 Token 发起的 */
export type UnauthorizedReason = Exclude<TokenKind, 'none'>;

/** 401 回调（参数化）。向后兼容：存量 `() => void` 处理器仍可赋值 */
type UnauthorizedHandler = (reason: UnauthorizedReason) => void;

let unauthorizedHandler: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void;

// ---------- RequestOptions（新增 formData；其余字段不变） ----------
export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  params?: Record<string, string | number | boolean | undefined | null>;
  body?: unknown;
  /** multipart 请求体；设置后忽略 body，且不手动设置 Content-Type（浏览器自动补 boundary） */
  formData?: FormData;
  /** 显式指定 Token（null 表示不注入）；未传则按 useAdminToken 选择存储中的 Token */
  token?: string | null;
  /** 是否注入 adminToken（同时决定 401 时清理 adminToken 而非 userToken） */
  useAdminToken?: boolean;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

// ---------- request() 内 401 分流逻辑（伪码级说明，非完整实现） ----------
export async function request<T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<ResEntity<T>> {
  // ...构造 headers（formData 存在时：init.body = formData，跳过 JSON 序列化与 Content-Type）

  // Token 类型推断：
  //   useAdminToken === true      → 'admin'
  //   token === null（显式）       → 'none'
  //   其余（含 token:string/未传） → 'user'
  const kind: TokenKind = /* 如上 */;

  const response = await fetch(buildUrl(path, params), init);

  if (response.status === 401) {
    if (kind === 'user') setToken(null);        // USER 链路：走既有重登逻辑
    else if (kind === 'admin') setAdminToken(null); // ADMIN 链路：清 adminToken
    // kind === 'none'：公开接口，不清任何存储
    if (kind !== 'none') unauthorizedHandler?.(kind);
    throw new RequestError(401, '未登录或登录已过期，请重新登录');
  }

  return (await response.json()) as ResEntity<T>;
}

// ---------- 既有公开 API 保持不变 ----------
export function getToken(): string | null;
export function setToken(token: string | null): void;
export function getAdminToken(): string | null;
export function setAdminToken(token: string | null): void;
export const api: { getImageList(): ...; getH5Config(url: string): ... };
```

**兼容性论证**：
- 新增选项 `formData` 为可选 → 既有调用点编译期不受影响。
- `UnauthorizedHandler` 加参数属「参数逆变放宽」，TS 中 `() => void` 可赋给 `(r: X) => void` → 存量/未来无参处理器均合法；且当前全工程无注册方。
- 401 分支从「无条件清 USER Token」变为「按类型清理」：对现有两页（`/screen` 的 `getImageList`、`/invitation` 的 `getH5Config(token:null)`）而言，清理动作原本就是 no-op（它们不持 Token），运行时行为等价。
- `api` 对象、`RequestError`、buildUrl 等不动。

## 4.1 `adminApi.ts` 调整后的完整函数清单

| 函数 | 处置 | 签名 | 说明 |
| --- | --- | --- | --- |
| `adminLogin` | 不动 | `(pwd: string) => Promise<ResEntity<LoginResult>>` | 公开接口，`token: null` |
| `getManageSetting` | 不动 | `() => ResEntity<boolean>` | 公开接口 |
| `getBulletList` | 不动 | `(pageNum=1, pageSize=20, flag?: 0\|1) => ResEntity<BulletManageItem[]>` | 管理端固定 `flag=0` |
| `banUserByBulletId` | 不动 | `(bulletId: number, isBan: boolean) => ResEntity<string>` | ADMIN |
| ~~`adminSendBullet`~~ | **删除** | — | 决策 5：ADMIN subject=`admin`，`/bullet/sendBullet` 查 `user` 表必失败（`-1 用户不存在`）；无 UI 调用方、无独占类型 |
| `getImageList` | 不动 | `() => ResEntity<ImageItem[]>` | 注意：该接口公开（白名单），注入 adminToken 仅作语义标识，过期 Token 在白名单路径不会被 401 |
| `uploadImage` | **重写** | `(file: File) => Promise<ResEntity<string>>` | 内部改为 `request('/image/upload', { method:'POST', formData, useAdminToken:true })`；移除裸 fetch 与硬编码 `'wedding_admin_token'`；401 收敛进统一分流 |
| `deleteImage` | 不动 | `(id: number) => ResEntity<ImageItem>` | ADMIN |
| `notifyImageUpdate` | 不动 | `() => ResEntity<string>` | ADMIN |
| `getActivityInfo` | 不动 | `(code: string) => ResEntity<ActivityInfo>` | 公开（管理端暂未消费，保留） |
| `getActivityWinList` | 不动 | `(code: string) => ResEntity<ActivityWinUser[]>` | 公开 |
| `toImageSrc` | 不动 | `(image: Pick<ImageItem,'fileType'\|'fileData'>) => string` | Base64 拼 data URL |
| `formatFileSize` | **新增** | `(bytes: number) => string` | `1024→'1.0 KB'`；用于九宫格文件大小展示 |

---

## 5. 类型定义（与后端 JSON 字段逐一对应，沿用 §10.5 命名约定，不得改名）

> 结论：**`types/models.ts` 零改动**——四个核心类型已在代码中且与契约一致，此处仅列出作为施工对照（工程师以此核对 JSON 字段名，尤其是 `isUserBan`、`prizeList`、`isGet`、`fileType`）。

```ts
// src/types/models.ts（现状，保持不变）

/** POST /manage/login 成功的 data（决策：Token 放 data 对象；2026-10-23 起密码走 body） */
export interface LoginResult {
  token: string;          // JWT
  openid?: string;        // 仅 USER 登录返回；ADMIN 登录无此字段
  role: 'USER' | 'ADMIN';
  expiresIn: number;      // 秒；ADMIN=7200
}

/** GET /activity/getActivityWinList 的 data[] */
export interface ActivityWinUser {
  userName: string;       // 后端 nickName 映射，字段名固定 userName
  avatarUrl: string;
  openid: string;         // 作为 /manage/isget 的入参
  prizeName: string;
  prizeNum: number;
  isGet: boolean;         // 是否已领取
}

/** GET /bullet/getBulletList 的 data[]（字段名与旧 JSON 一致，勿改） */
export interface BulletManageItem {
  id: number;             // 禁言接口的 bulletId 入参
  date: string;           // 'yyyy-MM-dd HH:mm:ss'，GMT+8
  text: string;
  uid: number;
  isUserBan: boolean;     // ⚠️ 非 isBan/isUserbanned
  nickName: string;
  avatarUrl: string;
}

/** GET /image/list 的 data[] */
export interface ImageItem {
  id: number;             // 删除接口入参
  filename: string;
  fileType: string;       // 如 'image/jpeg'
  fileSize: number;       // 字节
  fileData: string;       // Base64（Jackson 对 byte[] 的默认序列化）
}

// src/types/api.ts（现状，保持不变）
export interface ResEntity<T = unknown> { code: number; msg: string; data: T; }
```

**admin 内部新增类型**（定义在使用处，不进全局 types）：

```ts
// AdminShell.tsx
export type AdminTab = 'winners' | 'bullets' | 'images' | 'settings';

// useAdminAuth.ts
export type AdminAuthStatus = 'checking' | 'guest' | 'authed';

// useToast.ts
export interface ToastItem { id: number; message: string; type: 'success' | 'error'; }
```

**关键语义对照**（施工时防踩坑）：
- 中奖人开关入参是 **`openid`**（`ActivityWinUser.openid`），不是 `uid`；
- 弹幕禁言入参是 **`bulletId`**（`BulletManageItem.id`）+ `isBan` 布尔；
- 禁言行判断依据 `isUserBan === true`；
- 管理接口业务失败为 `code !== 200` 的**负码**（如 `-1`/`-3`），**不抛异常**，调用方读 `res.code/res.msg`；只有网络错误与 HTTP 401 抛 `RequestError`。

---

## 6. 任务列表（施工顺序）

> 编号 `AD-1 ~ AD-4`，串行依赖（AD-2/3 依赖 AD-1 的请求层改造；AD-3 依赖 AD-2 的壳与公共组件；AD-4 收尾）。
> 全部任务**不新增 npm 依赖、不改后端/小程序**。

### AD-1 基础设施：请求层 401 分流 + adminApi 清理 + 常量（P0）
- **涉及文件**：
  - `web/src/lib/request.ts` [M]：`formData` 选项、TokenKind 推断、401 按类型清理、`UnauthorizedHandler` 参数化
  - `web/src/lib/adminApi.ts` [M]：删 `adminSendBullet`；`uploadImage` 收敛到 `request()`；新增 `formatFileSize`
  - `web/src/lib/config.ts` [M]：新增 `ACTIVITY_CODE`
- **依赖**：无
- **验收标准**：
  1. `npx tsc --noEmit` 0 error；`npm run build` 0 error。
  2. `adminApi.ts` 中无 `adminSendBullet`、无裸 `fetch`、无硬编码 `'wedding_admin_token'`（统一走 `getAdminToken`/`useAdminToken`）。
  3. 行为自检（代码走查/临时断点）：① `useAdminToken:true` 的请求遇 HTTP 401 → `wedding_admin_token` 被清除、`wedding_user_token` **不**被清除、回调收到 `'admin'`；② USER 请求 401 → 只清 `wedding_user_token`、回调收到 `'user'`；③ `token:null` 的公开请求 401 → 不清任何 key、**不**触发回调；④ FormData 请求头中无手工 `Content-Type`。
  4. `/invitation`、`/screen` 相关调用点（`api.getH5Config`、`api.getImageList`、`lib/ws.ts`、`lib/wx.ts`）零改动（`git diff` 确认）。

### AD-2 登录 + 守卫 + 后台壳 + 公共组件（P0）
- **涉及文件**：
  - `web/src/app/admin/page.tsx` [N]（守卫三态 + 401 回调注册/注销 + 过期提示）
  - `web/src/components/admin/LoginForm.tsx` [N]
  - `web/src/components/admin/AdminShell.tsx` [N]（Tab 状态机 + 退出登录）
  - `web/src/components/admin/useAdminAuth.ts` [N]
  - `web/src/components/admin/useToast.ts` [N]、`Toast.tsx` [N]
  - `web/src/components/admin/ConfirmDialog.tsx` [N]
  - `web/src/components/admin/ListStates.tsx` [N]
- **依赖**：AD-1
- **验收标准**：
  1. 未持有 adminToken 打开 `/admin` → 登录表单；手工向 `localStorage` 写入 `wedding_admin_token` 后刷新 → 直接进入后台主界面（S-A3 后半段）。
  2. 密码错误 → 提示「密码错误」并停留登录页（S-A3）；提交中按钮禁用、支持回车提交（F8）。
  3. 退出登录 → 清 adminToken、回到登录表单，刷新后仍是登录表单（F7）。
  4. 模拟 401（临时把 adminToken 改为非法值后点任一管理操作，或后端调短 `jwt.admin-expire`）→ 回登录表单且顶部提示「登录已过期，请重新登录」（F2/S-A2）。
  5. Tab 可切换、当前项高亮；`ConfirmDialog` 取消不触发任何请求；Toast 自动消失。
  6. SSR 水合无闪烁（`checking` 占位态生效）。

### AD-3 三个业务面板 + 设置（P0）
- **涉及文件**：
  - `web/src/components/admin/WinnersTab.tsx` [N]
  - `web/src/components/admin/BulletsTab.tsx` [N]
  - `web/src/components/admin/ImagesTab.tsx` [N]
  - `web/src/components/admin/SettingsTab.tsx` [N]
- **依赖**：AD-2
- **验收标准**：
  1. **中奖人**（F3）：列表展示头像/昵称/奖品/份数/开关；搜索即时过滤（不发起请求）；切换开关调 `/manage/isget?openid&state`，成功后刷新保持一致；失败回滚开关并 Toast 后端 `msg`；空态「暂无中奖人」（活动未开奖时）。
  2. **弹幕**（F4）：`flag=0` 分页 20/页 + 「加载更多」，到底时按钮置灰「没有更多了」；禁言行灰显 + ⛔ 标识；禁用需二次确认，取消不发起请求（S-A6）；解禁直接执行（见 §8-1 默认值）；禁言后刷新列表该用户弹幕仍可见（flag=0 含禁言用户）但标识更新。
  3. **轮播图**（F5）：九宫格展示（文件名/大小/lazy）；上传成功新图入列；删除需二次确认，取消保留（S-A6）；「推送刷新大屏」成功 Toast「推送成功」，大屏未连接时如实展示后端「sessions为空,发送失败」（不吞错误）。
  4. **设置**（F6）：只读展示「允许发弹幕」布尔徽标，无操作按钮。
  5. 所有列表三态齐备（`ListStates` 复用）；管理接口请求头均携带 `Authorization: Bearer <adminToken>`（DevTools 核对，S-A2）。
  6. `package.json` diff 为空（S-A5：零新增依赖）。

### AD-4 收尾：构建验证 + 回归 + 文档（P0）
- **涉及文件**：
  - `web/README.md` 或根 `README.md` [M 可选]（`/admin` 使用说明）
  - 无代码改动，验证为主
- **依赖**：AD-3
- **验收标准**：
  1. `npx tsc --noEmit` 0 error；`npm run build` 0 error，且构建输出的路由清单**新增 `/admin`**（原有 `/`、`/invitation`、`/screen` 不变）。
  2. **零回归走查**（§7.3 清单逐项过一遍并记录结果）。
  3. 无后端自测结论 + 联调项清单（§7.2）输出到交付说明。
  4. `git status` 确认改动面仅 §2 文件清单所列文件。

---

## 7. 验收与验证方式

### 7.1 静态/构建验证（无后端即可执行）

| 命令 | 期望 |
| --- | --- |
| `npx tsc --noEmit`（在 `web/` 下，PowerShell/cmd 执行） | 0 error |
| `npm run build` | 0 error；路由清单含 `/admin`、`/invitation`、`/screen`、`/` |
| `git diff --stat` | 仅 §2 清单内文件 |
| `grep -n "adminSendBullet" web/src -r` | 无结果 |
| `package.json` | 与上一版本 diff 为空 |

### 7.2 无后端自测建议 vs 必须联调项

**无后端可验证（UI/逻辑层）**：
- 守卫三态与水合无闪烁；登录表单交互（回车/禁用/错误文案渲染——提交会得到网络错误，错误展示路径即被覆盖）；
- Tab 切换、`ConfirmDialog` 取消路径、Toast 展示与自动消失、`ListStates` 三态渲染（可临时以空数组/抛错分支触发）；
- 搜索过滤逻辑（可临时注入静态 `ActivityWinUser[]` 走查 useMemo 过滤）；
- `formatFileSize`/`toImageSrc` 纯函数。

**必须联调（依赖真实后端与 DB）**：
- F1 登录签发 Token；F3 `isget` 持久化与回滚；F4 禁言持久化 + 大屏/宾客端弹幕过滤联动；F5 上传/删除落库 + `sendImgsToDisplay` 触发 `/screen` 5s 内刷新（S-A4）；F6 真实 setting 值；S-A2 的 401 全链路（可用后端临时调短 `jwt.admin-expire` 验证，避免真等 2h）。

### 7.3 `/invitation`、`/screen` 零回归验证清单

> 原则：增量改动**不触碰**两页的依赖路径；唯一直接接触点是 `request.ts`（见下表）。回归走查必须包含：

| # | 验证项 | 通过标准 |
| --- | --- | --- |
| 1 | `git diff` 范围 | `src/app/{invitation,screen}/**`、`src/components/{invitation,screen}/**`、`src/lib/{ws,wx}.ts` 零改动 |
| 2 | `/screen` 照片轮播 | 加载 `/image/list` 正常、5s fade 循环正常 |
| 3 | `/screen` 弹幕 + WS | code=1 弹幕滚动、code=2 重拉列表、断线 5s 重连、角标状态 |
| 4 | `/invitation` 分享配置 | `getH5Config` 返回后 `wx.config` 正常（真机分享四要素生效） |
| 5 | `request.ts` 行为等价 | 两页请求均不携带/不清理 Token（`kind='none'` 或无 Token 的 user 请求 401 分支为 no-op）；`api` 对象签名未变 |
| 6 | 全局样式 | `globals.css` 未改动，两页视觉无变化 |

---

## 8. 风险与待明确事项

| # | 事项 | 风险/说明 | 建议默认值 |
| --- | --- | --- | --- |
| 1 | **解禁是否需要二次确认** | PRD F4 写「切换开关并二次确认」，§4.5 线框仅对「禁言」给出确认弹层 | **仅禁用（isBan=true）确认，解禁直接执行**（与线框一致，减少现场点击） |
| 2 | `getBulletList`/`getImageList` 为公开接口但仍注入 adminToken | 过期 Token 在白名单路径不会被校验，不会误触 401；语义上略冗余 | **保持现状**（避免无关 diff）；如后续评审要求，改为 `token:null` 属一行改动 |
| 3 | 「没有更多了」判定为启发式（返回数 < pageSize） | 后端返回 `List` 无 `total`，极端情况下（恰好在页边界截断）会多发一次空页请求 | 接受（多发一次空请求无副作用），代码注释说明 |
| 4 | Base64 全量列表的内存峰值 | 契约不变的前提下无法获得缩略图；图片数量大时首屏解码有压力 | 已按 §1.4 缓解（lazy/cover/切 Tab 即卸载/预览限尺寸）；如现场图片量大（>50 张），后续可提「后端分页/缩略图」为独立需求，本轮不做 |
| 5 | 上传文件类型/大小前端限制 | 后端限 100MB；恶意/超大文件依赖后端校验 | 前端仅 `accept="image/*"` 软限制 + 超过 20MB 给出提示仍允许上传；不做硬拦截（与小程序行为一致） |
| 6 | 两端（Web/小程序）并发管理写冲突 | PRD §5 已声明「后写覆盖先写，与现状一致」 | 接受，不做锁 |
| 7 | F11 adminToken 倒计时角标（P2） | 需要额外持久化 `expiresAt`（当前只存 token 字符串） | **本轮不做**；如要做，需在登录成功时另存 `wedding_admin_expires_at`，列为后续候选 |
| 8 | F12 图片放大预览（P2） | 低成本（Modal + object-contain） | 顺带实现（AD-3 内），不单列任务 |
| 9 | README 更新位置（web 级 vs 仓库根） | 文档归属 | 更新 `web/README.md`；如根 README 有部署章节则同步一行链接 |
| 10 | `expiresIn` 的 `openid` 字段在 ADMIN 登录响应中不存在 | `LoginResult.openid?` 已为可选 | 无需处理，仅提示勿在 admin 链路读 `openid` |

---

## 9. 任务依赖图

```mermaid
graph LR
  AD1[AD-1 请求层 401 分流 + adminApi 清理 + ACTIVITY_CODE] --> AD2[AD-2 登录 + 守卫 + 壳 + 公共组件]
  AD2 --> AD3[AD-3 中奖人/弹幕/轮播图/设置 面板]
  AD3 --> AD4[AD-4 构建验证 + 零回归走查 + README]
```

---

*（本文档为增量架构设计 + 施工任务分解，不含业务代码实现；与 `docs/02-architecture.md` 不冲突的约定继续有效。）*
