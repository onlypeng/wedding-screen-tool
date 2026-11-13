# 大屏控制台架构设计 · 对齐《大屏控制操作逻辑》

> 文档类型：增量架构设计与任务分解（任务 #18 交付物）
> 版本：v1.0
> 作者：高见远（架构师）
> 功能口径唯一依据：`D:/MyDatas/Projects/WeddingShow/docs/大屏控制操作逻辑.md`（11 节）
> 输入：`docs/07-prd-screen-console.md`（397 行，50 条缺口 / 17 端点 / 11 WS / 三期）、`docs/06-architecture-port.md`（既有基线）
> 参考实现（只读）：主仓库 `frontend/admin/*`、后端 `ScreenController/CueController/MediaController`、`PublicConfigDto`、`DefinedCode`、`大屏控制器服务架构梳理.md`
> 口径：架构以本工程为准（JWT Bearer / HTTP 401·403 / `{code,msg,data}` 成功码 200 / WS `/ws/weddingShow`），交互以《大屏控制操作逻辑》为准；大屏端按**行为等价**用 React 移植
> 下游：工程师（SC1/SC2/SC3）、QA（回归）

---

## 目录

0. [**实现口径（2026-10-02 收口，与下文冲突处以本节为准）**](#0-实现口径2026-10-02-收口与下文冲突处以本节为准)
1. [总体方案](#1-总体方案)
2. [17+1 个端点契约](#2-端点契约)
3. [WS 协议扩展（code 7~18 + 20 + 21）](#3-ws-协议扩展)
4. [配置与存储变更](#4-配置与存储变更)
5. [DB 变更](#5-db-变更)
6. [大屏侧（/screen）设计](#6-大屏侧-design)
7. [管理台侧（/admin）设计](#7-管理台侧-design)
8. [任务列表（一期 P0 / 二期 P1 / 三期 P2）](#8-任务列表)
9. [依赖与配置变更](#9-依赖与配置变更)
10. [风险与验证手段](#10-风险与验证手段)
11. [待明确事项](#11-待明确事项)

---

## 0. 实现口径（2026-10-02 收口；**与下文冲突处以本节为准**）

本文档初稿定稿时，服务端只做「指令广播」，展示状态散落在每块屏的本地。此后架构改为
**服务端持有唯一权威展示状态**（`ScreenService`）。下文凡与此冲突的表述——
尤其「预览即真身，天然同步」「瞬时指令不记状态」「节拍由大屏本地计时」——**均已作废**。

| 主题 | 初稿口径（已作废） | 现行实现 | 代码位置 |
| --- | --- | --- | --- |
| 状态归属 | 各屏各自维护，服务端只转发指令 | 服务端 `ScreenService` 持有唯一权威状态，屏一律**纯渲染**、不做任何决策 | `service/ScreenService.java`、`dto/ScreenSnapshotDto.java` |
| 下行通道 | code 7~14 逐条「动作」 | 新增 **code 21 全量快照**：现场大屏 + 预览窗 + 控制台收到**同一份** | `DefinedCode#SCREEN_SNAPSHOT` |
| 旧 code 7~14 | 唯一通道 | **降级为兼容广播**：新客户端只认快照、显式忽略旧动作码（否则同一件事做两遍） | `web/src/app/screen/page.tsx` |
| 预览窗 | 「预览即真身，天然同步」 | 预览窗是**独立客户端**（自己的 audio/状态），靠「收到**同一份快照**」才一致；其上行被后端丢弃（只是镜子） | `components/admin/screen/PreviewCard.tsx`、`WeddingShowBulletHandler#isPreviewSession` |
| 走带类指令 | 「瞬时指令不记状态」 | **全部落进权威状态**（seek / ctrl / jump / push / video），刷新与重连不再回到默认态 | `ScreenController`（每条指令镜像进 `ScreenService`） |
| 照片轮播节拍 | 「大屏本地计时」 | **服务端 500ms tick 推进**（`photo{index,enteredAt,intervalSec}`）；**大屏端不得再加计时器** | `ScreenService#tick` |
| 媒体「播完」 | 各屏自己按 `musicMode` 切片 | **服务端判定**：时长取自媒体库 `media.duration_ms`，**一块屏都不在线也能自己走完**；客户端上报降级为「加速信号」 | `ScreenService#advanceMedia` |
| 「播完」幂等 | 无（多屏会上报多次） | 去重窗口 1.5s + 位置守卫；**上报型容差 +2s / 时间轴型 −1.5s（两档刻意不同）** | `ScreenService#endedAccepted` |
| 上行上报 | 原样采纳 | 必须**认领曲目**（带 `url`+`seq`，字段可选以兼容旧屏）+ 自称「在播」+ 切片后 2.5s 稳定期；否则整条忽略 | `ScreenService#reportMatchesTrack` |
| 控制台状态源 | 「最后上报者的原样 JSON」 | 控制台读**权威快照**（`/config/screen-state` 的 `snapshot` 段 + code 21 本地插值，零额外请求） | `components/admin/screen/useScreenConsole.ts` |
| 在线台数 | 会话集合大小 | 只数**窗口内说过话**的连接（**只统计上行**；客户端 20s 心跳 code 18） | `util/SessionManagerUtils.java`、`web/src/lib/ws.ts` |
| 广播投递 | 一条失败即中断 | 失败**就地摘除并继续**；全失败如实上报（不再假报「已推送（1 台大屏）」） | `SessionManagerUtils#deliver` |
| 掉线清理 | 依赖客户端关闭帧 | 三层：投递失败摘除 / `handleTransportError` / 120s 活跃窗口（**权威判定是活跃窗口**，服务端自己的广播不算证据） | `WeddingShowBulletHandler`、`WebSocketConfig` |
| **仪式基线**（环节起点） | 无（每条环节各记各的快照） | **媒体取「点开始仪式那一刻」、环境（背景/公告/弹幕）取仪式开始动作生效之后**；普通环节切入 / 结束都先回到它，退出仪式清空 | `CueController#baselineSnapshot`、`SiteRuntimeState#cueBaseline` |
| 大屏尺寸 | 各处写死 px | **一个设计单位 `--u = min(1vw, 1.7778vh)`**（1920×1080 = 19.2px）：CSS 里覆盖层尺寸一律 `calc(N * var(--u, 19.2px))`；JS 里算的（弹幕轨道 / 速度）用探针量同一个 `--u`，不重抄公式 | `.screen-root`、`components/screen/BulletLayer.tsx` |
| 大屏文字 | 文字一长浮层就变尺寸（公告条 68→143px、中奖卡片 214→334px） | 中奖卡片同排等高且名字预留两行、弹幕昵称限宽省略；**公告条 2026-11-12 改为「按内容定高 + 最多 3 行截断」**（预留两行会让单行公告的图标掉到文字下方 16.5px，见 §附「公告条重做」） | `globals.css`（`.announce-text` / `.winner-*` / `.bullet-nick`） |
| 照片相框（原「模板」） | 4 个（full / frame / polaroid / kenburns） | **12 个**：基础 4 + 装饰 8（film 胶片 / magazine 杂志 / shadow 悬浮投影 / gold 金框 / neon 霓虹 / vintage 复古 / heart 爱心 / circle 圆形）。除 heart、circle 是**形状蒙版**（按装饰意图裁掉四角）外，其余 10 个都不裁切前景。后台下拉名改为「相框」 | `globals.css`（`.tpl-*`）、`ImageCfgModal#TEMPLATE_GROUPS` |
| 显示方式（原「照片填充」） | 只有 blur / contain（`cover` 被禁用） | **两种**：`face` **智能聚焦**（照片铺满；比例与屏幕不一致时先识别主体，主体是人则按人脸定位，识别不到就退回居中）/ `contain` **完整显示**（不裁剪）。历史值（auto/blur/cover/gradient/mirror/tiled/solid/crop）由 `decideDisplay` 归一：`crop`→face，其余→contain | `ImagesCarousel#decideDisplay`、`globals.css`（`.fill-contain` / `.fill-face`） |
| 遮罩（照片与背景之间） | 无（只有写死样式的「铺底」） | **可配置一层**：关闭 / 纯色（色可调）/ 磨砂玻璃 / 图片主色渐变 / 照片模糊 / 镜像反射 / 平铺马赛克 + **透明度 0–100**。独立于照片层，只做交叉淡变、不参与切换动画；选「关闭」或显示方式为智能聚焦时不装配。配置字段 `mask` / `maskOpacity` / `maskColor`。**点「停止」时遮罩随画面一起淡出**（`is-closing` + `--bed-close-ms` 默认 420ms，淡完才卸载并给整层加 `photo-hidden`）；**只有「停止」走淡出**，因改配置（选关闭 / 全屏相框 / 铺满）而消失的仍瞬时卸载——否则慢淡出的旧遮罩会与新画面重叠 | `ImagesCarousel#PhotoMask`、`globals.css`（`.carousel-bed` / `.carousel-frost` / `.carousel-bed.is-closing`）、`ImageCfgModal`、`verify-bed-close-on-stop.mjs` |
| 随机切换动画 | 文案写「每组不同」，易被理解成一组一个 | **「每张图片各自随机」**：随机源是服务端走带号 `photo.seq`，每换一张就换一个动画；所有屏读同一个 seq ⇒ 同一帧动画一致。随机池 16 种，**不含 fade**（混进来会像「没切换」）。防重样**禁用 `seq-1..seq-4` 四档**而非只禁上一档——`seq` 的步长不保证恒为 1（跳转后再跟一次 tick 就是 2），只比 `seq-1` 会漏掉「上一张真正用过的动画」 | `ImagesCarousel#randomFx`、`ImageCfgModal#EFFECT_OPTIONS` |
| 图片大于屏幕 | 只能 contain 缩到整幅可见 / cover 硬切 | **智能聚焦 `fit=face`**：铺满 + 按主体位置裁。主体检测**三级回退**——原生 `FaceDetector` → canvas 肤色质心（YCbCr）→ 显著性（局部对比度×饱和度×中心先验）质心；读到像素都失败才回落正中。**零新增依赖**，纯前端，结果按 `src` 缓存 | `web/src/lib/smartFocus.ts`、`ImagesCarousel`（`--focus-x/--focus-y`） |
| 动画时长（原「过渡时长」） | 夹取 200–5000ms | **0–2000ms 预设下拉**：0 = 不做过渡直接切换（现场要「立刻切」时不必被迫留 200ms 拖影）。不做数值输入，越界问题由预设天然规避；存的若是非预设值（旧配置）会补一个同名选项，不会一打开就被改掉 | `screenConsole#clampTransitionMs`、`ImagesCarousel#clampTransitionMs`、`ImageCfgModal` |
| 切换动画连贯性 | 叠影 + 卡顿：滑入类「新图 0.2→1、旧图 1→0」两条曲线交叠成**重影**；遮罩那记 78px 模糊让切换期间最差一帧 **697ms**（纯色遮罩只要 98ms） | 三处修：① **滑入类改成实心推挤**（两张全程 opacity 1，新图从 +102% 进、旧图向 -102% 出，用 `%` 而非 `vw` 才能真正推出可视区）；② 去掉 slide 上的 `transition: opacity`——它让「擦除 / 光圈 / 百叶窗」在掀开的同时还在淡入，掀到哪儿都是半透明的；③ **图层提升 + 模糊半径 78→26px**（`will-change` 让遮罩只栅格化一次，并去掉挡提升的 `transform-style: preserve-3d`）。实测帧数 142→189（fade）/ 158→229（slide），最差帧 904→159ms | `globals.css`（`.carousel-slide` / `.carousel-bed-item` / `.carousel-bg` / `.fx-*` / `.lv-*`） |
| 百叶窗（blinds） | `mask-size` 由 2% 长到 200%：起点是 **50 条 9px 细纹**（与像素栅格打架像扫描线），且 mask-size 变化时相位锚在左上角 ⇒ 每条黑带的上边缘都在**往下滑**，50 条一起滑 = 现场看着「非常乱」 | **条数固定、缝隙从中心对称收窄**：`--blinds-pitch: 12.5%`（永远 8 条）；缝隙半宽 `--blinds-half` 由 6.25% 收到 0，每条黑带以自身中心为轴向外长、全程**零位移**；缝隙边缘带随缝隙一起收的柔化 ramp（`calc(half * 0.25)`）避免锯齿。`--blinds-half` 用 `@property` 注册成 `<percentage>` 才能被关键帧插值（不支持时退化为中点切换，仍是一次有效切换）。 | `globals.css`（`@property --blinds-half` / `.fx-blinds` / `carBlinds`）、`verify-blinds-transition.mjs` |
| 切换节奏（大小图交替） | 一致地「旧的整段不透明 + 新的从 0 淡入」，两张**一样大**时没问题，但相框是**内容尺寸**的，「小竖图 → 大横图」时中间那一段是「旧图 0.94 亮 + 新图 0.34 亮」叠着，现场就是「小照片还没走、大照片已经半透明压上来」 | **按「两张照片的画面尺寸差」收缩重叠**：宽高比之比 <1.25 仍是纯交叉淡化（最优雅），1.25~1.9 线性过渡，≥1.9 时旧图 45% 时长内淡完、新图 42% 才起步（重叠约 3%，几乎「先清场再上片」）；**总时长不变**。三个时长由 JS 写进 `--xf-out-ms` / `--xf-in-delay` / `--xf-in-ms`，CSS 用 longhand + 多一个类（(0,3,0)）压过 `fx-*` / `lv-*` 的 `animation` 简写。两类**不参与**：① 擦除类（reveal/iris/blinds/curtain）入场即不透明，且「大→小」已由**互补出场**处理（见下一行），再延迟只会露空档；② 智能聚焦（face）两张都裁满舞台，尺寸一样。首帧就带 0.3~0.4 透明度的三款（blur / coverflow / stack）额外给相框补一层 `xfInVeil` 帘子，把延迟期压到 0（否则 `fill-mode:both` 会把起始帧一直亮着）。尺寸未知（新照片还没解码）取保守中档 0.5，不让它退回重影 | `ImagesCarousel#fxJumpT`（`data-fx-jump` / `data-xf-veil`）、`globals.css`（`--xf-*` + `xfInVeil`）、`verify-photo-switch-ghost.mjs` |
| 遮罩联动 | 无 | **铺满（智能聚焦）与全屏相框自动关闭遮罩**：两种情况下照片/卡片已占满，遮罩没有可见空间。后台只**锁定**（置灰并显示「关闭」），解锁后回到用户原选；大屏端 `needsMask(mask, display, template)` 也硬判一道，旧配置不会露出遮罩 | `ImageCfgModal`（`maskLocked`）、`ImagesCarousel#needsMask` |
| 视频卡缩略「手机自己播」 | 选片网格的缩略用 `<video src=...#t=0.1>` 取首帧：`#t=` 是**媒体片段**语义（「从这秒开始播」），iOS 真会起播；鸿蒙（ArkWeb）更是无视 `preload`/`pause` 自己播，还带出系统播放器浮窗把操作面板盖住 | **页面上不留 `video`**：临时造离屏 `<video>` 拍首帧 → `toDataURL` → 立刻 `pause()` + 摘 src + `load()` + 移除，React 只渲染 `<img>`（公共组件 `admin/VideoThumb`，媒体库网格共用）。取帧限流并发 2、成功进缓存、`videoWidth===0` 立即判失败只显示 🎬；预览弹窗拆掉 `autoPlay`，改 effect 里 `play()` + `isTouchDevice()`（桌面自动播、手机不播，控件保留） | `components/admin/VideoThumb.tsx`、`lib/touchDevice.ts`、`VideoConsoleCard` / `VideoLibraryPane` / `MediaPreviewModal`、`verify-video-no-autoplay.mjs` |
| 大图切小图（擦除类） | **旧图一直不消失**：`.carousel-slide` 是 `inset:0` 整屏，但里面那张卡片是**内容尺寸**的。百叶窗/揭幕/光圈/幕布的 mask、clip-path 只扫过新卡自己的范围，新卡比旧卡小的那一侧**没有东西可画**；旧图用 `lvHold` 全程 `opacity: 1` ⇒ 那里整块亮着，直到 timeout 才「啪」地消失。实测 2500ms 过渡里旧图 `opacity` 1.00 挺了 **2011ms**（新卡 446×792、旧卡 1344×672，1600×900 视口） | **四款擦除类的出场改成「互补」**——旧图吃一份与新图**反相**的 mask，用同一个变量、同一条曲线：`lv-blinds`（两端透明、只剩每格中间一条，随 `--blinds-half` 收窄到 0）/ `lv-reveal`（`--reveal-x` 0→100%）/ `lv-iris`（`--iris-r` 0→110%，110 = 78%×0.707/0.5，两种百分比基准的换算）/ `lv-curtain`（`--curtain-x` 0→50%，中间让开只留两侧）。任何一帧都是「新图占 x + 旧图占其余」，卡内是无缝百叶/擦除，卡外是旧图**合拢消失**，末帧旧图整块透明、不再有末尾跳变。★ **关键帧名必须与入场不同**（`lvBlinds` ≠ `carBlinds`）：同一个节点从 `.active` 变 `.leaving` 时 `animation-name` 不变，CSS 认为还是那条动画、**不会重播**，直接停在末帧（`--blinds-half: 0%`，旧图第一帧就没了——实测过这个假绿）。 | `globals.css`（`.lv-*` + `@property --reveal-x / --iris-r / --curtain-x`）、`verify-blinds-transition.mjs`（L0~L5） |
| 样式弹窗版式 | 字段各行其是，过渡时长独占一行，控件高度不一，带一堆灰色备注 | **2 列 × 4 行，每格「标题 + 控件」，控件一律 `h-9` 等高满宽**，备注全部删除。顺序：显示方式·相框 / 切换动画·动画时长 / 切换节奏·遮罩 / 遮罩颜色·遮罩透明度 | `ImageCfgModal` |
| 切图闪烁 | 换张瞬间整屏闪一下 | **成因**：`leavingIndex` 原先在 `useEffect` 里设置，而 effect 跑在提交**之后** —— 「index 变了」的那一次提交里，刚被换下的那张既没有 `active`（已不是当前张）也没有 `leaving`，按 base 规则落到 `opacity: 0`；遮罩层的 `is-out` 同时缺席 ⇒ **一帧空白**。（修掉 slide 级 opacity 过渡后这帧更藏不住。）**改法**：改成 React 官方的「渲染期修正 state」——渲染中 setState 会立刻重算本次渲染、不提交中间态，新张与旧张永远在同一次提交里就位。回归用 **MutationObserver 按批比对**（不受机器卡顿影响）**3/3** | `ImagesCarousel`（`renderedIndex` / `leavingIndex`）、`verify-photo-switch-no-flash.mjs` |
| 相框选项 | 分「基础 / 装饰」两组，且名单里有个选项也叫「相框」 | **合成一条平铺列表**（现场只关心照片长什么样，不关心实现分组），命名避开字段名：`frame`→白边相框、`full`→全屏（无边框），顺序按「从简到繁」。另外把 5 个带 `border` 的相框改成 **`box-shadow` ring**（画在盒外、不占布局）——边框不再挤小照片，换相框时照片尺寸一致（极差 48px → ≤3px） | `ImageCfgModal#TEMPLATE_OPTIONS`、`globals.css`（`--ring` / `--ring-color`） |
| 相框底色挡住背景 | `.carousel-card` 既撑满 `stage-pad`（`flex: 1 1 auto` + `align-self: stretch`）**又自己铺 `--card-bg`** —— 照片按 `contain` 居中只占中间一块（实测 vintage 卡片 1613px 宽 vs 照片 1080px，左右各留 266px），那圈"空出来的卡片"被铺上颜色就成了一整块挡死动态背景的色块 | **底色层搬到独立的 `.carousel-card-bg`**：`.carousel-card` 只留布局、`background: none`，新增一层 `.carousel-frame` 撑满卡片给照片确定基准，底色层尺寸 = **照片 rect + 2×环厚**（由 JS 量出写进根节点 `--frame-w/h`）。纯 CSS 表达不出来——`contain` 后照片的真实尺寸是浏览器算出来的，`background-clip` 会连照片一起挤小、`width: max-content` 让照片退回原图像素（实测 4423×2480）、`fit-content` 则让照片溢出相框（相框 950 高 / 照片 2013 高），三条路逐一证伪后改用 **ResizeObserver + MutationObserver（rAF 节流）量 `getBoundingClientRect` 写 CSS 变量**。film 齿孔与 magazine 金线跟着搬到新基准（它们原本挂 `.carousel-card::before/::after`，会量到照片外很远）。回归 **12/12 模板底色贴合**（`verify-card-bg-tight.mjs`） | `ImagesCarousel`（`.carousel-frame` / `.carousel-card-bg` / 测量 effect）、`globals.css`、`verify-card-bg-tight.mjs` |
| 背景特效 | 10 种但「单调难看」：每套只有一块死平深色；星光更是 **300 颗完全同质**（半径固定 32px、12 色随机、180px/s 匀速下落） | **星光重写**：景深三层（60/30/10，远近速度不同 = 视差）、统一色板（冷白 / 冰蓝 / 香槟）、预渲染**辉光精灵** + `lighter` 加色、3 团银河洗色、极慢纵向漂移、流星间隔拉到 6~14s；画布底色从纯黑换成深空渐变。**粒子类**：统一叠「同色系氛围光晕 + 7% 胶片颗粒 + 暗角」，并按 `nth-child(3n)` 给 1/3 粒子做**散景模糊**（景深）。**极光**＝**两层光帘（内外分离）+ 4 团渐变光雾**：光帘是 `.aurora-veilN`（外层，只 `overflow: hidden`）套 `.aurora-veilN > i`（内层，多段 `repeating-linear-gradient` 自带宽软边，只动 `transform`），光雾是 `.aurora-blob`（外层，只带 `will-change: opacity`）的 `::before`（内层，多段径向渐变 + `auroraDrift1..4`，只动 transform）。**这一族严禁加 `filter: blur()` 与 `mix-blend-mode`**——见下条「背景动效四周暗 / 效果少」，它同时也是性能命门 | `StarBackground.tsx`、`globals.css`（`.bgfx` / `--bgfx-tint` / `.bgfx::after` / `.aurora-veil*` / `.aurora-blob`） |
| 背景动效「四周暗 / 边缘效果少」+ 极光「看不见」 | ① 全局暗角清晰椭圆只有 `76%×60%`、边缘压到 `0.58` ⇒ 16:9 屏上四角与上下两边全被压暗；② 极光亮带宽度 < 模糊半径 ⇒ 竖条被抹平成均匀雾（分区峰值差 36.9、全场最低 = **「不是暗，是平」**） | ① 暗角放宽到 **`ellipse 104% 92% at 50% 48%` / 边缘 `0.34`**（`.bgfx::after`）；② 极光**彻底去掉 `filter` 与 `mix-blend-mode`**，柔光改由渐变自带的软停靠点提供。**归因实测**：原样 274ms/帧 → 只去 blend 261ms → **停掉全部 6 个动画 16.8ms** → **去掉 `filter: blur` 17.9ms**（`blur(4px)` 241ms / `blur(34px)` 283ms ⇒ **半径几乎无关，是「有没有模糊」的开关**）→ 连 `mix-blend-mode` 也去掉后 `mix-blend` 实测 36.4ms vs 16.6ms（关掉彩度反而从 72.4% 升到 75.1%，肉眼几乎无差）。结果：**p50 274ms → 16.8ms（16 倍）/ 帧数 8 → 147 / 掉帧 1.4%**，与 `none` 同档；视觉更亮更有色（均值亮度 35.5→56.8、彩色 30.09%→75.14%） | `globals.css`（`.bgfx::after` 暗角、`.aurora-*` 去 filter/blend）、`probe-bg-perf.mjs` |
| 樱花「不是花瓣，是贴纸」 | 原先 `glyph: '🌸'` 交给字体渲染彩色 emoji。体检（`shot-fx.mjs`）里 petals 的**彩色像素占比只有 0.6%**（其它样式 2%~78%）—— emoji 在无彩色字体的环境里被渲成**近似灰白的五瓣小花贴图**，缩到 8~20px 就是一颗颗「贴纸」 | 改成**纯 CSS 画单枚花瓣**：`.bgfx-petals .bgfx-s` 用 `border-radius: 58% 58% 24% 24% / 76% 76% 30% 30%` 做**水滴形**（上圆润花头 / 下收成花柄），`radial-gradient` 做「根部深、边缘透」的透光感（白高光收窄到 22% 以内，本色占 46% 主导），`::after` 拉一条中脉，`box-shadow` 做同色柔光。**两个坑**：① 花瓣**排除 3n 景深模糊**（形状辨识度全在轮廓上，3.6px 模糊就糊成白点）——见 `.bgfx-petals .bgfx-p:nth-child(3n) { filter: none; opacity: 0.42 }`；② 近景提亮**不能用 `text-shadow`**（它已不是文字形状，`text-shadow` 会静默失效），必须改 `box-shadow`。实测彩色 0.6%→4.09%、均值亮度 25.6→32.6 | `globals.css`（`.bgfx-petals .bgfx-s` / `::after` / 3n 排除 / 5n 近景 box-shadow）、`shot-fx.mjs` |
| 樱花「只会左右晃」 | CSS 粒子只能「一条固定关键帧 × 每颗不同时长」——所有花瓣**共享同一条曲线**，只是快慢不同，屏幕上就是整齐地左一下右一下（用户原话：「不要只左右晃」）。形状那段（水滴 + 中脉）其实没问题，**问题在运动** | **花瓣改成 canvas 逐帧积分**（`SakuraBackground.tsx`）：<br>① 受力 `a_x = wind(t+lag) + flutter·sin φ − v_x·drag`、`a_y = g(1 − bob·max(0,cos ψ)) − v_y·drag`，逐片随机 drag/终端速度/涡流振幅/托举强度；<br>② `drag` 决定「速度能不能跟上托举」——τ=0.87s 时速度起伏只有 1.3 倍（看着仍像匀速），提到 τ=0.45s 后 1.5~2.4 倍；`bob` 用 `cos^0.62` **压平圆顶**（托举相挂住一小会儿），不是磨尖；<br>③ 风场＝三条**互不通约**周期正弦（37/15/7s）叠加，每片带不同 lag ⇒ 阵风扫过而不是齐步走；<br>④ 翻面用 `scaleX = cos(tumble)`（留 38% 最小投影，否则侧立成一条线＝消失）；<br>⑤ 精灵预渲染（贝塞尔路径 + 尖端缺口 + 暗边），`ctx.filter` 只在建精灵时用一次；<br>⑥ 初始化先**空跑 6 秒仿真**，否则首屏是「一整块正在下坠的方块」（顶部先空十几秒）；<br>⑦ 花瓣层仍在 `.bgfx` 内（氛围光晕/颗粒/暗角不变），只是把粒子换成一个 `<canvas class="sakura-canvas">`。<br>**踩过的坑**：渐变的白色停点写成 `rgba(255,255,255,.5)` ⇒ 整枚花瓣只有 ~30% 不透明，深底上合成成「脏灰」；要「透光」应该**颜色变浅**，不是透明度 | `components/screen/SakuraBackground.tsx`（新增）、`BackgroundFx.tsx`（提前 return 走 canvas）、`globals.css`（删 `.bgfx-petals .bgfx-s` 与 `bgfxPetalFall/Tumble`）、`verify-sakura-physics.mjs` |

**回归脚本**（除注明外都需 8899 后端 + 3000 前端在跑）：

| 脚本 | 验什么 |
| --- | --- |
| `web/scripts/verify-screen-authority.mjs` | 大屏与预览窗逐帧一致、**刷新预览窗不归零**（13 项） |
| `web/scripts/verify-screen-timeline.mjs` | 无人上报也能自己走完 / 过期上报不带偏 / 同曲重播后大屏跟着重播 |
| `web/scripts/verify-ghost-session-cleanup.mjs` | 掉线的屏会被清出在线列表（需先记基线，面板本身也是真实大屏） |
| `web/scripts/verify-double-click-guard.mjs` | 按钮连点不重复触发 |
| `web/scripts/verify-cue-editor-and-screen-scale.mjs` | 编辑环节（改 id 不退出 / 无「结束时」列）+ 仪式结束侧「选择资源」真的生效 + 大屏等比 1.3333（19 项） |
| `web/scripts/verify-screen-text-space-and-cue-baseline.mjs` | 大屏文字预留（公告两行 / 中奖同排等高）+ 现场快捷左边缘对齐 + 音量并入走带行 + 仪式基线媒体口径（17 项） |
| `web/scripts/verify-screen-photo-styles.mjs` | 12 个相框逐个装配到位（读特征样式，不只判类名）+ 2 种显示方式（完整显示不裁 / 智能聚焦铺满且算出焦点）+ 7 种遮罩与其透明度 + 动画时长 0–2000ms + 随机动画（种类 ≥3 且全部可识别）+ 历史显示方式值兜底 + 铺满/全屏自动关闭遮罩 + 换相框照片尺寸一致（**33 项**）。**全程先停住轮播**：脚本要跑 ~3 分钟，中途自动翻页会让「尺寸」类判据假红。注意 **⑥ 的判据刻意不含「相邻不重样」**：`randomFx` 是 `seq` 的纯函数、只禁 `seq-1..4` 四档，而脚本 `jump(i)` 产生的 seq 步长可能 >4，此时相邻同款是合法结果（按「相邻不重样」判会假红）。⚠ **本脚本跨 run 会波动**（实测同一份代码 25/33 · 32/33 · 33/33）：`openScreen(wantTpl)` 只等 `tpl-X` 类名出现，而「类名变了」与「计算样式重算完」是两次 paint，dev 模式抖动大时会采样早一帧、拿上一个模板的样式比对。看到「装配类名/特征样式」类判据成批变红先重跑一次再下结论 |
| `web/scripts/verify-card-bg-tight.mjs` | **相框底色紧贴照片**（12 模板）：① 相框层撑满卡片 ② **底色 == 照片 rect + 2×环厚**（±2px）③ 卡片自己必须不铺底色（铺了就会挡死动态背景）④ 无底色模板不赘色（**1 项 / 12 模板**）。环厚用**临时探针元素**让浏览器算 `calc()`——CSS 自定义属性的 `getPropertyValue` 返回未计算 token，`parseFloat` 得 0；kenburns 动画中容差不可控，跳过 ② |
| `web/scripts/verify-sakura-physics.mjs` | 樱花**是不是真的在落**（petals / sakuraLight 各跑一次）：竖向位移/横向 ≥2.5（不是左右晃）、速度 P90/P10 中位 ≥1.35（不是匀速）、横向有换向、翻滚角持续变化、个体参数有差异；**反证**：把合成的「匀速直线」喂进同一度量函数必须判不合格；再从 canvas 直接取像素确认轨迹坐标处**真有粉色被画出来**（17 项） |
| `web/scripts/diagnose-photo-switch.mjs` | **切换动画的逐帧时间线**（页面内 hook rAF，不是 CDP 轮询采样）：帧间隔 / 掉帧、当前张与上一张的 opacity、遮罩层的 `is-in`/`is-out`。查「切换卡顿或发虚」用它。`MASK=` / `EFFECTS=` / `USE_GPU=1` 可换条件 |
| `web/scripts/verify-image-cfg-modal.mjs` | 「图片样式」弹窗版式与联动：8 格顺序、控件全部 36px 等高满宽、弹窗内 0 条备注小字、全屏/铺满各自锁遮罩且解锁后恢复原值、取色器只对「纯色」开放、点取消不下发（8 项） |
| `web/scripts/verify-photo-switch-no-flash.mjs` | **切图不闪烁**（结构性判定，不看时序）：MutationObserver 按批记录 class 变更，断言「换张那一批旧张必须已带 `leaving`」「照片层从不交空」「遮罩层同批就位」（3 项）。查「换张闪一下」用它 —— 比按帧采样稳，不受机器卡顿影响 |
| `web/scripts/verify-screen-audio-gate.mjs` | **大屏声音两层静音**（10 项）：音乐随总开关静音 / **视频也随总开关静音** / 静音期间播放头不回退（不打断）/ 静音不卸载音源 / 总开关关闭态稳定 / **预览卡总开关与音乐控制台喇叭两个入口都在** / 喇叭语义与总开关区分 / **只开音乐静音时视频不哑（不串味）**。查「关了总开关还有声音」「音乐静音把视频也掐了」用它 |
| `web/scripts/verify-frame-follows-photo.mjs` | **相框跟随照片动画**：逐帧量 `Δcx`（相框中心 vs 照片中心）与稳态 `Δw`（= 2×环厚），判 12 个 template×effect 组合在切换期间「框和照片同进同退」。查「框里面图片自己动、框纹丝不动」用它。**`film/cube` 是已知的时序残留**（`Δcx` 极差跨 run 波动 1.4~91.7）：换张瞬间写 `--frame-w` 的窗口与 cube 的 `rotateY` 窗口重叠，属采样时机相关、非稳定产品行为。判据已加「取 `Δw` 众数桶 + 末帧必须收敛 + 稳态帧占比 ≥ 40%」来剔掉过渡帧 || `ScreenServiceTest`（`server/.../service/`） | 播完/起播/上报认领的单测（不 sleep，改写定位时刻模拟时间） |
| `web/scripts/verify-photo-composite.mjs` | 三层合成契约（背景 × 相框 × 显示方式 × 动画）：铺底独立成层且与卡片对齐、铺底半透明、切换期间铺底不跟着动、**相框底色挂在 `.carousel-card-bg` 且 `.carousel-card` 必须不铺色**（铺了就会挡死动态背景）、「换相框照片不跳变」、模板四周留背景（**9 项**）。判定「照片尺寸」一律量**内容盒**，且只对**画框类**要求一致（film/magazine/polaroid 是有意的画布留白，不参与） |
| `web/scripts/verify-screen-fx.mjs` | 背景 9 种装配 + 切换动效 12 种配对 + 出场动画。**出场判定读样式表里 `@keyframes` 的 `from` 帧**（`window.__readKeyframeStart`，每次导航后重新注入）—— 实时 `opacity` 与 `getAnimations()` 都随采样时机变化，是长期假红的来源。⚠ **⑤「kenburns 生效」恒红**：脚本前面几步改了 `fit`/`mask` 把 template 顶掉，属用例顺序问题（已用 curl 验证 kenburns 落库/回读正常），非产品缺陷 |
| `web/scripts/probe-bg-perf.mjs` | **背景逐样式帧预算**：每种样式采样 2.5s，报帧数 / p50 / p95 / 掉帧(>33ms) / `document.getAnimations().length`。条件轮询等 `data-bg-kind` 落定（不用固定 sleep）。查「背景卡顿」用它。⚠ `USE_GPU=1` 未真正接线（`--disable-gpu` 恒开） |
| `web/scripts/shot-fx.mjs` | 背景像素体检（均值亮度 / 彩色像素占比 / DOM 尺寸），用于判断「改完到底亮没亮、有没有色」。已用条件轮询等目标样式装配 |
| `web/scripts/verify-bed-close-on-stop.mjs` | **遮罩随停止关闭**（12 项）：显示时在 DOM 且无 `is-closing` / 停止后带上 `is-closing`（**状态到达后没有「先渲一次未关闭」的中间态**，且与该批同帧生效）/ 淡出期间 ≥3 个采样点且 opacity 由高到低（1.000 → 0.000）/ 淡完卸载 + 整层 `photo-hidden` / 恢复后重新装配且无 `is-closing`。关键：**先在页面内起 rAF 采样器，再从 Node 侧发停止请求**（跨域 fetch 会静默失败、且会漏掉最早几帧）；时间以 `hideSentAt` 为原点换算，不信采样器自己的 t。不能用 MutationObserver 判「无中间态」——它只看 class 变更批次，看不到「渲染了但 class 未变」的帧 |
| `web/scripts/kill-my-headless.mjs` | 清理**本工作流自己的**无头 Edge 孤儿（按命令行里的 `--user-data-dir` 反查 PID，绝不按进程名杀；`--dry` 只列出）。脚本被硬杀时 `killTree` 不执行 → 孤儿累积会拖垮整机 |

---

## 1. 总体方案

### 1.1 控制台信息架构（3 列方块网格）

参照实现「所有卡片同排一个网格、靠 CSS `order` 决定视觉顺序」。本工程用 **React + Tailwind 直接按视觉顺序渲染 DOM**（无需 `order` hack，无障碍阅读顺序也更合理——这是允许的行为等价实现差异）：

```
┌ 页头 head-actions：⟳刷新状态 · 📋复制大屏地址 · 📦缓存大屏资源(三期) · 🧹清理缓存(三期) · 🔒大屏密码 ┐
├──────────────────────────┬────────────────────────────┬──────────────────────────┤
│ ① 预览卡 previewCard      │ ② 现场快捷 quickDeckCard    │ ③ 环节编排 cueDeckCard(二期)│
│  iframe /screen + 声音     │  弹幕 开关/清空/恢复默认      │  说明行(定高)             │
│  (原「浮动+尺寸」已删)      │  公告 推送/关闭/位置         │  环节按钮组               │
│  大屏声音总开关 masterMute │  中奖 展示/关闭(换字)        │  仪式模式(三态)           │
│  状态带 2×2                │  背景 6 种 + 取色 + 应用     │  仪式设置(弹窗,二期)      │
│                           │                            │  编辑环节(弹窗,二期)      │
├──────────────────────────┼────────────────────────────┼──────────────────────────┤
│ ④ 图片控制台              │ ⑤ 音乐控制台                │ ⑥ 视频控制台(二期)        │
│  导入照片 + 样式弹窗        │  走带 + 循环四态 + 歌单      │  走带 + 选片 + 播放选项   │
└──────────────────────────┴────────────────────────────┴──────────────────────────┘
  响应式：grid-cols-3 → ≤1024px 2 列 → ≤760px 1 列
```

文件落点：容器 `web/src/components/admin/ScreenControlTab.tsx`（现 631 行，**重写为网格容器**），卡片拆到 `web/src/components/admin/screen/` 子目录（详见 §7.2）。

### 1.2 两类操控语义（关键分层）

| 语义 | 覆盖操作 | 通道 | 是否持久化 |
| --- | --- | --- | --- |
| **直控大屏**（即时下发） | 音乐/视频/图片走带、进度跳转、音量、静音、总开关、背景、公告位置、视频联动开关 | 走带类 → 专用端点（`media-seek`/`music-ctrl`/`photo-jump`…），服务端**改权威状态 + 广播 code 21 快照**（旧指令码保留作兼容广播）；样式类 → `POST /admin/api/setting/public` 保存覆盖值（触发广播 code 2） | 走带类**落权威状态**（内存态而非落库，但刷新/重连不回退，见 §0）；样式类**落库**（换场/重启不丢） |
| **环节推送** | 环节切换、仪式模式 | `POST /admin/api/cue/start|stop` → 写运行态 + 广播 code 8 | **落运行态**（重启不丢，见 §4.4） |

**即时下发实现（Q4 定案）**：统一走 `POST /admin/api/setting/public` 的 `screen` 补丁；前端 `patchScreenCfg(patch, immediate)` 做 **300ms 防抖**（音量拖动）；后端沿用既有深合并 + 广播判定。走带类（seek/ctrl/jump）**不走** setting，直接打走带端点——其终态由「大屏服务」持有（§0），因此**不再是「瞬时指令」**。

### 1.3 状态来源（Q2 定案：WS 推送为主 + 5s 轮询降级）

```
               ┌──────────────── /ws/weddingShow（单端点）────────────────┐
大屏(/screen) ─┤ role=screen → 会话键 WEDDING_SHOW（计入在线台数）          │
管理台(/admin)─┤ role=admin  → 会话键 ADMIN_WATCH（不计入在线台数）         │
               └────────────────────────────────────────────────────────┘
管理台状态刷新：
  主通道  ← WS code 20（后端 → 管理台，data=ScreenStatusDto，事件驱动）
  降级    ← WS closed / code 20 超时 8s → 每 5s 轮询 GET /admin/api/screen/status
  进度条  ← WS code 21（权威快照的 {position, positionedAt, duration}，控制台本地插值顺滑推进，
            零额外请求）；**不再依赖「某块屏是否在线上报」**——现场没开大屏时进度照样走
  兜底    ← code 17（大屏上报音乐/视频实时态，后端转发 ADMIN_WATCH）：仅作**纠偏输入**，不再当状态源
```
> **期归属**：上行通道（§3 的 code 9/17 + ADMIN_WATCH）**一期建**（音乐走带进度 P0 依赖）；状态推送 code 20 + 5s 轮询降级按 PRD §6 置**二期**（见 §11 待明确 #1）。
> **后续演进（见 §0）**：进度条的状态源已从「转发上行的原样 JSON」改为**权威快照 code 21**，上行降级为纠偏输入；控制台状态推送仍由 code 20 承担（`ScreenService#publish()` 一次发出快照 + 状态两份）。

### 1.4 与大屏（/screen）的协议边界：Vue3 → React 行为等价映射表

| 参考实现（Vue3 组件/行为） | 本工程（React） | 行为等价要求 |
| --- | --- | --- |
| `VideoOverlay.vue`（code 7/13 视频层，整屏 z30 / 窗口 z20） | `components/screen/VideoOverlay.tsx`（新增） | 整屏铺满/居中窗口两种方式；自动播被拦 → 转静音 + 「点击开启声音」；受视频走带/循环/静音控制 |
| `Background.vue`（6 种动态 + 纯色） | `components/screen/BackgroundFx.tsx`（新增，扩展既有 `StarBackground`） | **10 种**：none/stars/hearts/petals/bokeh/snow/aurora/fireflies/confetti/bubbles + 纯色底；全屏视频时「静效」暂停粒子（`.bgfx-paused`，极光的 veil/blob 与内层伪元素都在名单里） |
| `Music.vue`（歌单 + `musicMode` 四态 + 走带） | `components/screen/MusicPlayer.tsx`（升级） | single/sequence/random/once 四态；收到 code 10/11/12 即时响应；首交互开启；M 键静音 |
| `Images.vue`（走带 + 模板/动画/填充/过渡） | `components/screen/ImagesCarousel.tsx`（升级） | **不再自己计时**：当前张/暂停态全来自快照 `photo`，由服务端 tick 推进；应用 `transitionMs`/`background`；不再上报进度 |
| 预览窗跟翻 | 管理台预览 iframe 指向 `/screen?preview=1`（**独立客户端**） | **不是「即真身」**：预览窗自带 audio 与状态，靠「收到与现场**同一份快照**」才一致；刷新后由快照对齐（改造前会归零，见 §0） |
| 大屏每 2s 上报媒体态 + 客户端心跳 | 上行 code 17（媒体态，作**纠偏输入**）+ code 18（心跳，20s） | 心跳只用于「这块屏还活着」的判定（在线台数）；媒体态不再当状态源 |
| AdminWatchHandler（独立端点推送状态） | **不新增端点**：同一 `/ws/weddingShow` + `role=admin` 会话键推送 code 20 | 管理台在线不计入大屏台数 |

### 1.5 组件树与数据流总览（管理台侧）

```mermaid
graph TD
    TAB[ScreenControlTab<br/>容器：状态 + WS/轮询 + patchScreenCfg] --> HOOK[useScreenConsole<br/>hook：status/live/patch/poll]
    TAB --> GRID[ScreenConsoleGrid<br/>3 列网格 + 响应式]
    GRID --> P[PreviewCard]
    GRID --> Q[QuickDeckCard]
    GRID --> C[CueDeckCard 二期]
    GRID --> I[ImageConsoleCard]
    GRID --> M[MusicConsoleCard]
    GRID --> V[VideoConsoleCard 二期]
    P --> MODAL1[ScreenPasswordModal]
    I --> MODAL2[ImageCfgModal]
    Q --> MODAL3[MediaPickerModal 照片]
    M --> MODAL4[MediaPickerModal 音乐]
    C --> MODAL5[CueCeremonyModal 二期]
    C --> MODAL6[CueEditorModal 二期]
    V --> MODAL7[VideoCfgModal 二期]
    HOOK -.WS code20/17.-> API[lib/screenConsole.ts]
    HOOK -.HTTP 5s.-> API
```

---

## 2. 端点契约

> 约定：除标注「公开/白名单」外均需 `Authorization: Bearer <adminToken>`（ADMIN，`JwtAuthFilter` 现有 `/admin/api/**` 规则）；响应体 `{code,msg,data}`，成功码 200；无大屏在线时统一「如实提示」而非笼统成功（沿用既有 `offlineHint` 文案）。
> **端点数：17（PRD §3.1 清单）+ 1（`image/screen-batch`，G7-1 必需，PRD 未计入）= 18。**

### 2.1 大屏控制（ScreenController，11 端点）

| # | 方法/路径 | 鉴权 | 参数/请求体 | 响应 data | 错误码 | WS | 期 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `GET /admin/api/screen/status` | ADMIN | — | `ScreenStatusDto`（**扩展**：`photoIndex`、`cacheState`；已有 `online/previews/bulletEnabled/bulletEnabledDefault/activityCode/announce/winnersShowing/screenPasswordSet/wsPath/lifecycle`） | — | — | 一 |
| 2 | `POST /admin/api/screen/media-seek` | ADMIN | `type=music\|video`、`current`（Double 秒） | `String` 提示 | `-1` 位置不合法（`current<0` 或 `>86400`） | **10** | 一 |
| 3 | `POST /admin/api/screen/music-ctrl` | ADMIN | `action=prev\|next\|pause\|resume\|stop` | `String` 提示 | `-1` 动作不支持 | **12** | 一 |
| 4 | `POST /admin/api/screen/music` | ADMIN | `url`（空=停止推送）、`name` | `String` 提示 | — | **11** | 一 |
| 5 | `POST /admin/api/screen/photo-ctrl` | ADMIN | `action=pause\|resume` | `String` 提示 | `-1` 动作不支持 | **14** | 一 |
| 6 | `POST /admin/api/screen/photo-jump` | ADMIN | `index`（int，0 起） | `String` 提示 | `-1` `index<0` | **14**（`{action:"jump",index}`） | 一 |
| 7 | `POST /admin/api/screen/bullet-reset` | ADMIN | — | `Boolean` 恢复后的开关值 | — | **6** | 一 |
| 8 | `POST /admin/api/screen/video` | ADMIN | `url`（空=停止）、`mode=full\|window`、`name`、`loop`、`muted`、`pauseMusic` | `String` 提示 | — | **7** | 二 |
| 9 | `POST /admin/api/screen/video-ctrl` | ADMIN | `action=prev\|next\|pause\|resume\|stop` | `String` 提示 | `-1` 动作不支持 | **13** | 二 |
| 10 | `POST /admin/api/screen/cache-sync` | ADMIN | — | `String` 提示 | — | **15** | 三 |
| 11 | `POST /admin/api/screen/cache-clear` | ADMIN | — | `String` 提示 | — | **16** | 三 |

**请求/响应示例**

```http
POST /admin/api/screen/media-seek?type=music&current=62.5
Authorization: Bearer <adminToken>
→ {"code":200,"msg":"已跳转到 62 秒","data":"已跳转到 62 秒"}

POST /admin/api/screen/music  (params: url=/media/raw/7&name=婚礼进行曲)
→ {"code":200,"msg":"已推送「婚礼进行曲」（1 台大屏）","data":"已推送「婚礼进行曲」（1 台大屏）"}
   WS 广播 → {"code":11,"msg":"推送音乐","data":"{\"url\":\"/media/raw/7\",\"name\":\"婚礼进行曲\"}"}

GET /admin/api/screen/status
→ {"code":200,"msg":"成功","data":{"online":1,"previews":0,"bulletEnabled":true,
   "bulletEnabledDefault":true,"activityCode":"timePrize","announce":"","winnersShowing":false,
   "screenPasswordSet":false,"wsPath":"/ws/weddingShow","lifecycle":"ACTIVE",
   "photoIndex":2,"cacheState":""}}
```

### 2.2 环节台（CueController，4 端点，二期）

| # | 方法/路径 | 鉴权 | 参数/请求体 | 响应 data | WS | 备注 |
| --- | --- | --- | --- | --- | --- | --- |
| 12 | `GET /admin/api/cue/list` | ADMIN | — | `{cue:{list:[Item],ceremony:Ceremony}, active:String}` | — | `Item.musicUrl/musicName` 由服务端按 `musicId` 现解析（派生、不入库） |
| 13 | `POST /admin/api/cue/save` | ADMIN | `{cue:{list:[Item]}}` | 同 `cue/list` 的 data | **2** | 保存即广播（大屏重拉 cue 段）；`musicUrl/musicName` 剔除后入库 |
| 14 | `POST /admin/api/cue/start` | ADMIN | `id`（含 `ceremony`） | `String` 提示 | **8**（`{cueId,action:"start"}`） | 先记空闲快照 → 改公告/弹幕 → 广播 |
| 15 | `POST /admin/api/cue/stop` | ADMIN | — | `String` 提示 | **8**（`{cueId,action:"stop",restore:{...}}`） | 按切入前快照回落（公告/弹幕/背景/音乐意图） |

### 2.3 曲库时长回填（MediaController 扩展，2 端点，二期）

| # | 方法/路径 | 鉴权 | 参数 | 响应 data | 备注 |
| --- | --- | --- | --- | --- | --- |
| 16 | `GET /media/duration/pending` | ADMIN | `kind?` | `List<MediaMetaDto>`（`durationMs` 为空的资源） | 供前端批量探测 |
| 17 | `POST /media/duration` | ADMIN | `id`、`durationMs` | `MediaMetaDto` | 前端用 `<audio>/<video>` 元数据探测后回填（不引入服务端媒体解析库） |

### 2.4 图片墙集合（ImageController 扩展，1 端点 = PRD 未列的必需项）

| # | 方法/路径 | 鉴权 | 参数 | 响应 data | 备注 |
| --- | --- | --- | --- | --- | --- |
| 18 | `POST /admin/api/image/screen-batch` | ADMIN | `ids`（逗号分隔）、`enabled=true\|false` | `int`（受影响条数） | **G7-1 必需**：勾选=进大屏照片墙轮播；与 `POST /media/screen-batch` 对称（Q3） |

### 2.5 既有端点扩展（非新增，登记）

| 端点 | 变更 |
| --- | --- |
| `GET/POST /admin/api/setting/public` | `screen` 段新增 7 组字段（§4.1）；`config` 新增 `cue` 段（二期）。POST 语义不变（深合并 + 广播判定） |
| `GET /admin/api/image/list` | 返回项新增 `screenEnabled`（照片是否进大屏照片墙） |
| `GET /media/list` | 已支持 `kind=video`（Q7），无需改 |
| `GET /config/screen-state` | 新增 `background/backgroundColor/musicMode/masterMute/musicMute/musicPlaylist/transitionMs` 等（大屏重连拉齐用） |
| `GET /admin/api/cue/list` | 见 §2.2 |

---

## 3. WS 协议扩展

### 3.1 单端点 vs 新增端点（取舍）

| 方案 | 取舍 |
| --- | --- |
| **A. 单端点 `/ws/weddingShow` + 查询参数 `?role=admin`（采纳）** | 复用现有端点与 `/ws/**` 代理清单，零后端 WS 配置改动；`onlineCount(WEDDING_SHOW)` 语义不变（管理台挂独立会话键 `ADMIN_WATCH`，不计入在线台数） |
| B. 新增 `/ws/adminWatch` 端点 | 需改 `WebSocketConfig` / 代理清单 / 白名单，且两处维护 handler——收益仅「物理隔离」，不值得 |

**会话键**：`SessionKeys` 新增 `ADMIN_WATCH`；`WeddingShowBulletHandler` 在 `afterConnectionEstablished` 读 `session.getUri().getQuery()` 的 `role` 决定挂 `WEDDING_SHOW`（默认）或 `ADMIN_WATCH`。前端 `WS_URL` 追加 `?role=admin`（管理台专用拼接）。

### 3.2 完整语义表（code 1~17 + 20）

| code | 名称 | 方向 | data 形状 | 消费方行为 | 期 |
| --- | --- | --- | --- | --- | --- |
| 1 | 新弹幕 | 后端→大屏 | `{text,nickName,url}` JSON 串 | 追加弹幕 | 已交付 |
| 2 | 图片墙/配置有变 | 后端→大屏 | — | 重拉 `/config/public` + 图片列表 | 已交付 |
| 3 | 清空弹幕 | 后端→大屏 | — | 清空飘动弹幕 | 已交付 |
| 4 | 主持人公告 | 后端→大屏 | 文本；空串=关闭 | 显示/关闭横幅 | 已交付 |
| 5 | 中奖名单 | 后端→大屏 | `[{userName,prizeName}]` JSON；空数组=关闭 | 显示/关闭名单层 | 已交付 |
| 6 | 弹幕开关 | 后端→大屏 | `"true"/"false"` | 冻结/恢复弹幕滚动 | 已交付 |
| 7 | 播放/停止视频 | 管理台→大屏 | `{url,mode,name,loop,muted,pauseMusic}` JSON | 起播（full 整屏 z30 / window 窗口 z20）或收起 | 二 |
| 8 | 环节切换 | 管理台→大屏 | `{cueId,action,restore?}` JSON | 按 `cue` 段展开绑定；支持 `restore` 幂等回落 | 二 |
| 9 | 照片墙进度上报 | 大屏→(转发)→管理台 | `{hash,index,fx,ts}` JSON | 管理台高亮当前张/预览跟翻 | 三 |
| 10 | 媒体跳转 | 管理台→大屏 | `{type,current}` JSON | 音乐/视频播放头拨到 `current` 秒 | 一 |
| 11 | 推送指定音乐 | 管理台→大屏 | `{url,name}` JSON；url 空=停止 | 立刻切歌（歌单让位）；空=歌单接回 | 一 |
| 12 | 音乐控制 | 管理台→大屏 | `{action}` JSON | prev/next/pause/resume/stop | 一 |
| 13 | 视频控制 | 管理台→大屏 | `{action}` JSON | prev/next/pause/resume/stop | 二 |
| 14 | 照片墙控制/跳转 | 管理台→大屏 | `{action,index?}` JSON；action=pause\|resume\|jump | 暂停/恢复自动轮播；jump 立即跳第 index 张 | 一 |
| 15 | 缓存同步 | 管理台→大屏 | — | 预取资源（幂等） | 三 |
| 16 | 清理缓存 | 管理台→大屏 | — | 清空大屏缓存 | 三 |
| **17** | **媒体状态上报** | 大屏→(转发)→管理台 | `{music:{name,current,duration,playing,stopped,ts},video:{...}}` JSON | 管理台渲染进度条；6s 无更新隐藏 | 一 |
| **20** | **管理台状态推送** | 后端→管理台 | `ScreenStatusDto` JSON | `renderScreenStatus()` 刷新状态带 / 按钮文案 / 开关态 / 公告回填 | 二 |

> **兼容红线**：大屏端对**未知 code 静默忽略**（向后兼容惯例）——一期大屏收到二/三期的 7/8/13 时忽略，不报错；避免分期上线时旧大屏被打挂。

### 3.3 上行承载与转发

`WeddingShowBulletHandler.handleMessage`（现为空实现）在一期落地：

```
大屏 → {code:17, data:{music:{...},video:{...}}}
  ① 解析 → 存 SiteRuntimeState.Live.screenMusicState / screenVideoState（现有字段，恰好对上）
  ② 转发给 ADMIN_WATCH 会话（原样 code 17）
大屏 → {code:9, data:{hash,index,fx,ts}}      （三期）
  ① 存 SiteRuntimeState.Live.screenProgress
  ② 转发 ADMIN_WATCH
```
> 复用既有 `SiteRuntimeState.Live` 的 4 个字段（`screenProgress/screenMusicState/screenVideoState/cacheState`）——一期只需接上 17，无需改运行态结构（仅补充 `Intent.cueActive/cueRestore`，见 §4.4）。

---

## 4. 配置与存储变更

### 4.1 `PublicScreen` 新增 7 组字段（含默认值）

| 字段 | 类型 | 默认值 | 说明 | 大屏端约束 |
| --- | --- | --- | --- | --- |
| `transitionMs` | int | `1000` | 切换动画时长（毫秒）；**0 = 不做过渡直接切换** | 大屏**夹取 0–2000** |
| `fit` | String | `"auto"` | 显示方式：`face` 智能聚焦（铺满 + 主体/人脸定位）/ `contain` 完整显示（不裁剪） | 历史值归一：`crop`→`face`，其余→`contain` |
| `mask` | String | `"blur"` | 照片与背景之间的遮罩：`off/solid/frost/gradient/blur/mirror/tile` | 未知值回落 `blur` |
| `maskOpacity` | int | `60` | 遮罩不透明度 0–100 | 大屏夹 0–100，转成 CSS 的 `--mask-o` |
| `maskColor` | String | `"#101018"` | 纯色遮罩颜色（`mask=solid` 时有效） | — |
| `background` | String | `"stars"` | 背景样式（**10 种**）：`none/stars/hearts/petals/bokeh/snow/aurora/fireflies/confetti/bubbles`。`stars` 走 `StarBackground`（只渲 `<canvas class="stars-canvas">`，**没有 `.bgfx` 包装**），其余 9 种走 `.bgfx` + `.bgfx-*` | 未知值回落 `stars`；`none` 用 `backgroundColor` 铺底 |
| `backgroundColor` | String | `"#000000"` | 纯色底 / `background=none` 时的底色 | — |
| `musicMode` | String | `"sequence"` | 播放模式：`single/sequence/random/once` | **旧值兼容**：`loop`→`sequence`、`order`→`sequence` |
| `masterMute` | boolean | `false` | **大屏声音总开关**（关 = 全场静音：音乐 / 视频 / 任何音源，不打断播放） | 只改 `muted`，不重载媒体。命名是历史遗留，语义**不限于音乐** |
| `musicMute` | boolean | `false` | **只静音背景音乐**（视频照常出声） | 与 `masterMute` 是**两个东西**：总开关管全场、它只管音乐。只改 `muted`、不打断播放。入口在音乐控制台那枚独立喇叭按钮 |
| `musicPlaylist` | `List<Track>` | `[]` | 歌单；`Track{id,url,name}` | 空歌单按单曲 `musicUrl` 兜底 |
| `video*`（7 个） | 混合 | 见下 | 视频联动开关与默认方式 | 见 §4.2 |

**video 字段组（照参考实现命名，行为等价）**

| 字段 | 类型 | 默认 | 对应 PRD §5 五个联动开关 |
| --- | --- | --- | --- |
| `videoVolume` | int | `80` | 视频音量 |
| `videoLoopMode` | String | `"one"` | 视频循环档（`one/loop/order/random/once`；窗口模式默认 `loop`） |
| `videoMode` | String | `"full"` | 默认播放方式（整屏/窗口），双击选片用它 |
| `videoAutoPause` | boolean | `true` | ① 音乐让位（推视频自动暂停背景音乐，结束恢复） |
| `videoPhotoYield` | boolean | `true` | ② 图片让位（视频占屏期间照片轮播暂停） |
| `videoPauseRestore` | boolean | `true` | ③ 暂停恢复（视频⏸定格时背景音乐填回） |
| `videoPhotoPauseRestore` | boolean | `true` | ④ 图片暂停恢复（视频⏸定格时照片轮播填回） |
| `videoPauseEffect` | boolean | `true` | ⑤ 全屏静效（整屏视频时暂停背景粒子省 GPU） |

> **命名口径**：PRD §3.3 用 `videoLoop/videoMuted/videoPauseMusic/videoPhotoYield/videoPhotoPauseRestore/videoFullFxPause`；本设计**统一采用参考实现字段名**（`videoLoopMode/videoVolume/videoAutoPause/videoPauseRestore/videoPauseEffect/videoPhotoYield/videoPhotoPauseRestore`），以保证「大屏端行为等价」与主仓库既定口径不漂移（对应关系见上表右列）。此差异已登记 §11-#4。

### 4.2 `PublicConfig.Cue` 完整定义（五个设置项版）

> **口径修订（本轮）**：设置项从「四通道 + 资源列 + 开始/结束动作列」收敛为
> **五个设置项（音乐 / 视频 / 图片 / 背景 / 公告）×（开始时 / 结束时）**：
> 每项两个下拉，取值是「不干预（默认）/ 暂停 / 停止 / **选择资源…**」——
> 选了「选择资源…」才在行下方展开二级列表挑资源与参数。
> 组件 `CueChannelRows.tsx` 是唯一实现，仪式设置与编辑环节共用。
> 旧的平铺字段与上一版四通道字段**只为读历史配置并迁移**，管理台不再写入、执行不再读取。
>
> **本轮再次修订**：
> 1. **两侧同形**——结束侧与开始侧是同一个结构（`Start`），因此
>    「退出仪式时换成另一组照片 / 另一首曲子」也配得出来；仅仪式多一档 `restore`。
> 2. **普通环节不展示「结束时」列**：每条环节的起点统一是
>    **仪式基线**（`SiteRuntimeState.cueBaseline`：**媒体**取点开始仪式那一刻、**环境**取开始动作生效之后）。
>    服务端在切入前先把现场拉回基线，再落本环节的「开始」项，
>    于是环节之间不串味，现场也不必给每条环节配结束收尾。
> 3. 没有仪式基线时（把环节台当独立功能用）沿用旧口径：
>    按上一环节进入前的快照还原、并把当前状态记为快照供「结束环节」还原。

```java
public static class Cue {
    private List<Item> list = new ArrayList<>();
    private Ceremony ceremony = new Ceremony();

    /** 一个设置项：开始 + 结束（两侧同形） */
    public static class Channel {
        private Start start = new Start();
        private Start end = new Start();
        // @Deprecated target/name/url/startAction/endAction：仅供迁移
    }

    /** 一侧设置（开始 / 结束共用）：动作 + 资源参数 */
    public static class Start {
        private String mode = "";                        // ""=不干预 / pause / stop / resource / restore(仅仪式结束侧)
        private List<String> targets = new ArrayList<>(); // 音乐=media id；视频=url；图片=image id；背景=样式；公告=文本
        private boolean loop = true;                      // 音乐/视频/图片：组内循环（false=放完一遍停）
        private boolean persist = true;                   // 公告：常驻
        private int durationSec = 30;                     // 公告：限时（persist=false）
    }

    /** 五个设置项（顺序即管理台展示顺序） */
    public static class Channels {
        private Channel music, video, image, background, announce;
    }

    public static class Ceremony {
        private boolean silenceBullet = true;             // 弹幕策略（不属于五项；退出仪式总要还原）
        private Channels channels = new Channels();
        // @Deprecated announce/restore/musicAction/background：仅供迁移
    }

    public static class Item {
        private String id;
        private String name;
        private boolean keepBullet = true;
        private Channels channels = new Channels();
        // @Deprecated musicId/mediaType/imageUrls/videoUrl/background/announce/...：仅供迁移
    }
}
```

**动作语义（`CueController#applyItems`）**

| 设置项 | 开始时 | 结束时（仪式额外有 `restore`） |
| --- | --- | --- |
| 音乐 / 视频 / 图片 | 选了资源 → 切过去（多选按组，`loop` 决定循环还是放完停）；`pause` = 暂停当前；`stop` = 停止（视频收起、图片隐藏整层） | **同一套逻辑**：也能「选择资源」切过去；`pause` / `stop` 作用于当前内容 |
| 背景 | 选了样式 → 切过去；`stop` = 恢复为配置背景 | 同左 |
| 公告 | 选了文本 → 推送（`persist=false` 则 `durationSec` 秒后自动关闭） | 同左；`stop` = 关闭公告 |

- **两侧共用同一段执行代码**（`sideOf(item, start)` 取一侧配置）：结束侧也能切资源，
  而「不干预 / 暂停 / 停止」的语义两侧完全一致——分成两套写必然漂移。
- **「不干预」= 保持当前效果**（默认）。普通环节**不展示结束列**：它的起点是仪式基线，
  所以「上一条环节留下的效果」在切入下一条时就会被收回去；
  仪式每项默认「恢复仪式前」，退出仪式即回到进来之前（公告/弹幕/背景/音乐/视频/照片墙）。
- **仪式基线**（`SiteRuntimeState.cueBaseline`）分两类拼出来（`CueController#baselineSnapshot`）：
  **媒体**（音乐 / 视频 / 照片墙）取**点开始仪式那一刻**的快照，**环境**（背景 / 公告 / 弹幕）
  取仪式「开始」项生效**之后**的快照。
  为什么：仪式开始档常常是「音乐停止 / 图片停止」，若整份都取生效之后，每条环节切进去都会先回到
  「停着的、没照片的」那一版 —— 现场看到的就是「仪式开始时记录的状态不对，被后续播放覆盖了」；
  而背景 / 公告是仪式这一层的设定，本就该贯穿整场。
  普通环节切入 / 结束都先回到它；它是 `site_setting.runtime` 的意图字段（落库、重启仍在）；
  退出仪式时清空——之后再单独点环节就回到「没有仪式」的老口径。
- 图片选了多张 = **整墙替换**照片墙（`ImageService#replaceScreenWall`）；`loop=false` 时走完一轮自动暂停。
- ⚠️ 快照缺失时**不还原**（`restoreImage/RestoreMusic/RestoreVideo` 遇 null 直接返回）：
  「恢复」要是因为拿不到快照就把照片墙整墙清空，那是不可逆的破坏。
- 多选音乐 / 视频进入**服务端持有的资源组**（快照 `music/video.cuePlaylist` + `cueLoop`）：
  换曲 / 换段仍由服务端改 `url` 下发，各屏只是渲染器——所以「组内推进」不需要任何前端改动。
- 迁移兼容三代形状（平铺字段 → 上一版四通道 → 现在五项），
  且**只要配置里出现过任何新内容就整体认定「已迁移」**，避免「显式选不干预」被库里的旧值顶掉。

### 4.3 `application.yaml` 的 `site:` 段增量草案

```yaml
site:
  screen:
    template: full
    effect: fade
    interval-seconds: 5
    transition-ms: 1000            # 新增：切换动画时长（大屏夹 0–2000；0 = 直接切换）
    fit: auto                      # 显示方式：face 智能聚焦 / contain 完整显示（历史值归一到 contain）
    mask: blur                     # 新增：照片与背景之间的遮罩 off/solid/frost/gradient/blur/mirror/tile
    mask-opacity: 60               # 新增：遮罩不透明度 0–100
    mask-color: "#101018"          # 新增：纯色遮罩颜色（mask=solid 时有效）
    background: stars             # 新增：none/stars/hearts/petals/bokeh/snow/aurora/fireflies/confetti/bubbles
    background-color: "#000000"   # 新增：纯色底
    music-url: ""
    music-name: ""
    music-enabled: false
    music-volume: 60
    music-mode: sequence          # 新增：single/sequence/random/once（旧 loop→sequence）
    master-mute: false            # 新增：音乐/视频总开关
    music-playlist: []            # 新增：Track 列表（yaml 默认空，管理台覆盖值填充）
    video-volume: 80              # 新增
    video-mode: full              # 新增
    video-loop-mode: one          # 新增
    video-auto-pause: true        # 新增
    video-photo-yield: true       # 新增
    video-pause-restore: true     # 新增
    video-photo-pause-restore: true  # 新增
    video-pause-effect: true      # 新增
    password: ${SITE_SCREEN_PASSWORD:}
    announce-position: bottom
  # 环节编排：默认空 list，配置由管理台「编辑环节」写入 setting/public.cue 覆盖值
  cue:
    list: []
    ceremony:
      announce: ""
      silence-bullet: true
      music-action: ""
      background: ""
  media:
    storage-path: ${SITE_MEDIA_PATH:./data/media}
```
> 新增字段均有默认值，**旧配置零改动**即可启动（未配置即用默认），满足「配置三层」口径。

### 4.4 `site_setting` 覆盖值的 patch 语义

| 项 | 语义 |
| --- | --- |
| 合并规则 | **对象递归深合并、数组整体替换**（既有 `SiteSettingService` 语义，沿用 docs/06 §14 风险 #4 定案） |
| `screen` 段 | 管理台只提交改动字段（`{screen:{musicMode:"random"}}`），其余保持原值 |
| `cue` 段 | `cue.list` **整体替换**（编辑环节保存整个 list）；`cue.ceremony` 与 `cue.list` **同级互不覆盖**（深合并保证）——即「改仪式设置不动环节列表」 |
| 派生字段剔除 | `cue.list[].musicUrl/musicName` 服务端现解析，入库前剔除（防换曲后脏数据） |
| 运行态 | 不进 `public`；`cueActive`/`cueRestore` 进 `runtime`（v2 格式，见下） |

**`SiteRuntimeState` 扩展**（`Intent` 落库）：
```java
final AtomicReference<String> cueActive  = new AtomicReference<>("");  // 当前激活环节 id（含 "ceremony"）
final AtomicReference<String> cueRestore = new AtomicReference<>("");  // 切入环节前的空闲态快照 JSON
```
persist v2 格式扩为 `{"version":2,"intent":{bulletEnabled,announce,winners,cueActive,cueRestore}}`；`applyIntent` 缺字段保留当前值（向后兼容，旧库只有前三个字段照常加载）。

**旧值兼容迁移（Q6）**：读取 `musicMode` 时，`loop`/`order` → `sequence`（在 `SitePublicConfigService` 拼装 `PublicScreen` 时做一次归一化，不写库、不改 yaml）。

### 4.5 广播判定（静默 vs 非静默）——本设计定稿口径

保存 `setting/public` 时，**仅当补丁触及下表「非静默」字段才广播 code 2**（覆盖 docs/06 的简化表述）：

| 类别 | 字段 | 保存后行为 |
| --- | --- | --- |
| **非静默**（广播 code 2） | `template/effect/fit/mask/maskOpacity/maskColor/intervalSeconds/transitionMs/background/backgroundColor/musicMode/masterMute/musicMute/musicVolume/musicPlaylist/announcePosition/videoVolume/videoMode/videoLoopMode/videoAutoPause/videoPauseRestore/videoPauseEffect/videoPhotoYield/videoPhotoPauseRestore` | 在线大屏重拉 `/config/public` 并即时应用；**大屏端应用音量/静默只改 `audio.volume/muted`，不重载媒体源**（避免换设置时音乐重头播） |
| **静默**（不广播） | `password` | 仅派生 `passwordRequired`，不需要大屏动作 |
| **`cue.*` 变更** | `cue.list` | 走 `cue/save` 专用端点，保存后广播 code 2（大屏重拉 cue 段） |

---

## 5. DB 变更

### 5.1 `image.screen_enabled` 新增列（Q3）

**MySQL（`wedding_show.sql`）** —— ① 直接改建表语句（全新库）；② 老库迁移用 info_schema 保护（**注意：MySQL 8 不支持 `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`，那是 MariaDB 语法**，故用动态 SQL）：

```sql
-- ① image 建表语句内新增列（全新库直接生效）
--   `screen_enabled` tinyint(1) NULL DEFAULT 0 COMMENT '是否进大屏照片墙轮播',
ALTER TABLE `image` ADD COLUMN `screen_enabled` tinyint(1) NULL DEFAULT 0 COMMENT '是否进大屏照片墙轮播';

-- ② 老库幂等迁移（MySQL 8 无 ADD COLUMN IF NOT EXISTS，用 info_schema 保护）
SET @col := (SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'image' AND COLUMN_NAME = 'screen_enabled');
SET @sql := IF(@col = 0,
  'ALTER TABLE `image` ADD COLUMN `screen_enabled` tinyint(1) NULL DEFAULT 0 COMMENT ''是否进大屏照片墙轮播''',
  'SELECT 1');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
```

**H2（`src/test/resources/schema-h2.sql`）** —— H2 支持 `ADD COLUMN IF NOT EXISTS`：

```sql
ALTER TABLE `image` ADD COLUMN IF NOT EXISTS `screen_enabled` BOOLEAN DEFAULT FALSE;
```
> H2 脚本是 `DROP TABLE + CREATE TABLE` 全量重建，`image` 建表语句直接加 `screen_enabled BOOLEAN DEFAULT FALSE` 即可；`ALTER ... IF NOT EXISTS` 供「不重建」场景（本地保留了旧库文件）兜底。

**Domain 变更**：`domain/Image.java` 增 `@TableField(value="screen_enabled") private Boolean screenEnabled;`（与 `Media.screenEnabled` 对称）。

### 5.2 `media.duration_ms`

**已存在**（`wedding_show.sql:147`、`schema-h2.sql` 的 media 建表均含 `duration_ms`），**无需迁移**。二期仅补 `media/duration` + `media/duration/pending` 两个回填端点（§2.3）。

### 5.3 种子数据（`schema-h2.sql` / `data-h2.sql`）扩充清单

| 表 | 处置 | 理由 |
| --- | --- | --- |
| `image` | **不新增二进制种子**（保持现状）；建表加 `screen_enabled` 列，既有种子行默认 `FALSE` | 避免「有元数据无文件」坏链（docs/06 P1 已踩：曾种两条无盘文件的 media 记录导致 `/media/raw/{id}` 404） |
| `media` | **不种**（`data-h2.sql` 现有注释已明确） | 同上；曲库/视频演示由管理台上传（上传即落盘，raw 直链可播） |
| `site_setting` | **不种**（`runtime` 运行时按需写入；`public` 覆盖值默认为空） | 空覆盖值 = 全走 yaml 默认，正是「未配置」基线 |

> 结论：**演示素材一律不种子二进制**，需要的演示内容经管理台「图片墙/曲库」上传——这样 `raw` 直链必然有真实文件，杜绝坏链接。

---

## 6. 大屏侧（/screen）设计

### 6.1 组件树（升级后，不得回退既有能力）

```
web/src/app/screen/page.tsx（容器：config + screen-state + WS 分发 + 上报发送器）
├── PasswordGate.tsx        [不动]  密码门（sessionStorage 记忆）
├── BackgroundFx.tsx        [新/改] **10 种**动态背景 + 纯色（扩展 StarBackground；none/stars/hearts/petals/bokeh/snow/aurora/fireflies/confetti/bubbles）
├── ImagesCarousel.tsx      [改]    响应 code 14（pause/resume/jump）+ transitionMs + background + 进度上报(code17 内 photo 段)
├── BulletLayer.tsx         [不动]  code 1/3/6
├── AnnounceBanner.tsx      [不动]  code 4
├── WinnersOverlay.tsx      [不动]  code 5
├── VideoOverlay.tsx        [新，二期] code 7/13 视频层（full z30 / window z20）+ 自动播被拦转静音提示
├── MusicPlayer.tsx         [改]    musicMode 四态 + code 10/11/12 + 首次交互 + M 键静音 + 每 2s 上报
└── ConnectionBadge.tsx     [不动]  断线提示（5s）
```

### 6.2 职责与数据流

| 组件 | 输入 | 输出（事实源） | 回退风险 |
| --- | --- | --- | --- |
| `lib/screenAudioGate.ts` | 纯函数 `isGated({masterMute, musicMute, previewMuted, localMuted, autoplayBlocked, mediaMuted})` | 大屏声音的静音判定唯一入口；`applyGate(el, sources)` 直接落到元素 | **默认拦**：`||` 语义 —— 新增音源只要调它即自动受总开关管辖。新增音源**不要**在组件里手写 `\|\|` 链。**`musicMute` 只有音乐类音源传**（视频传了就等于把视频也掐了，那正是它与总开关的区别） |
| `page.tsx` | `/config/public`、`/config/screen-state`、WS | 分发 code 2/3/4/5/6 + 新增 7/10/11/12/13/14；**发码上送器**（每 2s code 17） | 新增分发在 `default` 分支前，未知 code 仍忽略 |
| `MusicPlayer` | `screen.musicUrl/musicPlaylist/musicMode/musicVolume/masterMute/musicMute` | `<audio>`；收到 10→seek、11→切歌、12→走带；每 2s 上报 `{name,current,duration,playing,stopped}` | 只有 `musicUrl`/`musicPlaylist` 变化才换源；音量/静默仅改 `volume/muted`；静音判定走 `screenAudioGate`（**音乐同时受总开关与 `musicMute` 管**） |
| `ImagesCarousel` | `template/effect/fit/mask/maskOpacity/maskColor/intervalSeconds/transitionMs/background` | 收到 14→pause/resume/jump；上报当前 index | `transitionMs` 夹 0–2000 |
| `VideoOverlay`（二期） | `screen.video*`、`masterMute` | 收到 7→起播/收起；13→走带；上报 video 态 | 自动播被拦 → 静音 + 提示层；**总开关关闭时不无谓起播**，打开后由播放态 effect 接回（进度按快照对齐）；静音判定走 `screenAudioGate` |
| `BackgroundFx` | `screen.background/backgroundColor` | 纯渲染 | 未知值回落 stars |

### 6.3 媒体走带的三条边界（必须显式处理）

1. **空歌单**：`musicPlaylist` 为空 → 用单曲 `musicUrl` 兜底；`musicUrl` 也空 → 进度条隐藏、走带按钮禁用（管理台侧同判）。
2. **单曲 + `musicMode=sequence`**：next/prev 语义退化为「从头重播当前曲」；`random` 在单曲时同样重播。
3. **播放到末尾 / 暂停态拖动**：
   - `once` 播完即停（`playing=false, stopped=true`），进度条停在 `duration`；
   - `single` 播完重头（`stopped=false`）；
   - 暂停态 `media-seek`（code 10）只拨播放头、不自动续播（大屏保持 paused）；
   - `stop`（code 12 action=stop）→ 播放头归零 + 不再续播（区别于 pause）。
4. **`masterMute` 与密码门交互**：密码门未放行（`phase!=='ready'`）时音乐**不加载**、不上报；`masterMute=true` 时音频 `muted`（保留 `currentTime`，不打断）。

---

## 7. 管理台侧（/admin）设计

### 7.1 布局与视觉顺序

- 容器 `ScreenControlTab.tsx`：`<section>` 内先渲染「页头快捷」，再渲染 `ScreenConsoleGrid`。
- `ScreenConsoleGrid`：`grid grid-cols-3 gap-4 max-lg:grid-cols-2 max-md:grid-cols-1`（Tailwind 断点 ≈ 1024/768px，对齐文档的 ≤1024/≤760）。
- 卡片顺序 = DOM 顺序 = 视觉顺序：预览 → 现场快捷 → 环节编排 → 图片控制台 → 音乐控制台 → 视频控制台。
- 整合进既有 `AdminShell` 10 Tab：`screen` Tab 保持（不改 Tab 列表/顺序），仅替换其内容组件。

### 7.2 组件拆分与文件清单

```
web/src/components/admin/
├── ScreenControlTab.tsx            [重写] 容器：useScreenConsole + 页头快捷 + ScreenConsoleGrid
└── screen/
    ├── ScreenConsoleGrid.tsx       [新] 3 列网格 + 响应式
    ├── PreviewCard.tsx             [新] iframe 预览 + 预览声音 + masterMute 开关 + 状态带 2×2（浮动已删）
    ├── StatusBand.tsx              [新] 状态带 2×2（连接/弹幕/控制器/活动）
    ├── QuickDeckCard.tsx           [新] 弹幕(开关+二次确认/清空/恢复默认) + 公告(推送/关闭/位置) + 中奖(换字) + 背景(6+取色+应用)
    ├── CueDeckCard.tsx             [新，二期] 说明行 + 环节按钮 + 仪式模式三态 + 打开仪式设置/编辑环节
    ├── ImageConsoleCard.tsx        [新] 导入照片 + 三联缩略走带 + 样式入口
    ├── MusicConsoleCard.tsx        [新] 走带 + 循环四态 + 音量防抖 + 歌单 + 媒体库导入（**无**静音开关：全场静音是大屏预览卡的总开关）
    ├── VideoConsoleCard.tsx        [新，二期] 走带 + 选片网格(单击选/双击播，缩略=静态首帧) + 播放选项入口
    ├── MediaPickerModal.tsx        [新] 媒体库挑选弹窗（分组/标签筛选，音乐/视频/照片复用）
    ├── ScreenPasswordModal.tsx     [新] 大屏密码（徽标 + 双输入 + 保存/关闭密码保护 + 二次确认）
    ├── ImageCfgModal.tsx           [新] 图片样式（模板/动画/节奏→含自定义 2–60s 内联/填充/过渡毫秒 + ✓生效）
    ├── CueCeremonyModal.tsx        [新，二期] 仪式设置四字段
    ├── CueEditorModal.tsx          [新，二期] 环节增删改 + 四通道绑定
    └── VideoCfgModal.tsx           [新，二期] 方式(整屏/窗口) + 5 联动开关
```

**公共层增量**：

| 文件 | 增量 |
| --- | --- |
| `web/src/lib/adminApi.ts` | +约 18 个函数（§2 逐条）：`getScreenStatus`（已存在，类型扩展）、`screenMediaSeek/screenMusicCtrl/screenMusicPush/screenPhotoCtrl/screenPhotoJump/screenBulletReset/screenVideo/screenVideoCtrl/screenCacheSync/screenCacheClear`、`getCueList/saveCue/startCue/stopCue`、`getMediaDurationPending/reportMediaDuration`、`setImageScreenBatch` |
| `web/src/lib/screenConsole.ts` | [新] 控制台专用：`patchScreenCfg(patch, immediate)`（300ms 防抖）、WS 订阅封装（`subscribeConsole(onStatus,onLive)`）、轮询降级调度 |
| `web/src/components/admin/screen/useScreenConsole.ts` | [新] hook：`status/live/patch/busy/refresh`，内部 WS(role=admin) + 5s 轮询降级 |
| `web/src/types/models.ts` | 扩展 `PublicScreen`（+7 组字段）、新增 `PublicCue/PublicCueItem/PublicCeremony`、扩展 `ScreenStatusDto`（+`photoIndex/cacheState`）、`MediaScreenBatch` 等 |
| `web/src/types/api.ts` | `WS_CODE` 扩展 7~17、20（`VIDEO/CUE/PROGRESS/MEDIA_SEEK/MUSIC_PUSH/MUSIC_CTRL/VIDEO_CTRL/PHOTO_CTRL/CACHE_SYNC/CACHE_CLEAR/MEDIA_STATE/CONSOLE_STATUS`） |
| `web/src/lib/ws.ts` | 支持带查询参数的连接（`role=admin`）；新增 `sendRaw(msg)`（大屏上报用，一期） |

### 7.3 五个弹窗实现方式

| 弹窗 | 组件 | 实现要点 |
| --- | --- | --- |
| 大屏密码 | `ScreenPasswordModal` | 徽标读 `status.screenPasswordSet`；两次输入一致 + ≥4 位校验；留空保存=关闭（二次确认）；保存走 `setting/public {screen:{password}}` |
| 视频播放选项 | `VideoCfgModal`（二期） | 方式单选 + 5 开关；每项 `patchScreenCfg({...}, true)` 即时下发 |
| 图片样式 | `ImageCfgModal` | **2 列 × 4 行**，每格「标题 + 控件」、控件一律 `h-9` 等高满宽、**不带任何备注**：显示方式（2）·相框（12，**单条平铺列表**：全屏/白边相框/拍立得/缓慢推近/胶片/杂志/悬浮投影/金色画框/霓虹发光/复古/爱心/圆形）/ 切换动画（12，`random` = 每张不同）·动画时长（0–2000 预设）/ 切换节奏（秒，输入框）·遮罩（7）/ 遮罩颜色（取色器）·遮罩透明度（滑杆）。铺满 / 全屏时**联动关闭并置灰**遮罩三项；✓生效 → `patchScreenCfg({template,effect,fit,mask,maskOpacity,maskColor,intervalSeconds,transitionMs})` |
| 仪式设置 | `CueCeremonyModal`（二期） | 四字段回填 `cue.ceremony`；保存走 `setting/public {cue:{ceremony}}` |
| 环节编辑 | `CueEditorModal`（二期） | 增删改 + 四通道绑定；保存走 `cue/save`（整体替换 list，派生字段剔除） |

**弹窗基座**：复用既有 `ConfirmDialog`（高危二次确认）+ 新增通用 `Modal` 基座（遮罩点击关闭 / Esc / 焦点陷阱），放 `components/admin/screen/Modal.tsx`。

### 7.4 与既有 10 Tab / 登录态的整合

- `AdminShell` 不改；`ScreenControlTab` 的 `product` 保持 `showToast` 注入。
- 预览 iframe **仅在已登录 + 停在 screen Tab 时装载**（组件挂载才渲染 iframe，切走即卸载 → 无音乐漏出）。
- 预览声音：`iframe` 内媒体静音由父页经 `postMessage` 控制（仅预览，不影响现场）；`localStorage` 记忆 `wedding-admin-pv-muted`。
- 页面级状态（本页已解锁大屏密码）用 `sessionStorage`，与现场大屏隔离。

---

## 8. 任务列表

> 编号：一期 `SC1-*`（P0）、二期 `SC2-*`（P1）、三期 `SC3-*`（P2）。每项含涉及文件（相对 worktree 根）、依赖、验收标准。
> **一期必须可独立交付并过验证**：一期结束即可运行完整「控制台对齐核心」（§8.1 出口验收）。

### 8.1 一期（P0）

#### SC1-BE-1 · 配置与 DB 扩展
- **文件**：`server/.../dto/PublicConfigDto.java`[改]（`Screen` +7 组字段）、`server/.../meta/SiteConfigProp.java`[改]、`server/.../service/SitePublicConfigService.java`[改]（`musicMode` 旧值归一 + 新字段拼装）、`server/.../domain/Image.java`[改]（+`screenEnabled`）、`server/.../service/ImageService.java`[改]（读列 + 集合）、`wedding_show.sql`[改]、`server/.../src/test/resources/schema-h2.sql`[改]、`server/.../src/main/resources/application.yaml`[改]
- **依赖**：无
- **验收**：`GET /config/public` 返回新字段且默认值正确；`musicMode:loop` 覆盖值回读归一为 `sequence`；空库执行 SQL 两次无报错；H2 启动含新列

#### SC1-BE-2 · 大屏控制端点扩展（7 端点 + status 扩展）
- **文件**：`server/.../controller/ScreenController.java`[改]（+media-seek/music-ctrl/music/photo-ctrl/photo-jump/bullet-reset；status 扩展）、`server/.../dto/ScreenStatusDto.java`[改]（+`photoIndex/cacheState`）、`server/.../dto/MusicPushDto.java`[新]、`server/.../dto/VideoPushDto.java`[新]（二期用，可先行）、`server/.../controller/ImageController.java`[改]（+`/admin/api/image/screen-batch`）
- **依赖**：SC1-BE-1
- **验收**：curl §10.4 全部返回 200 + 文案；`media-seek` 越界返回 `-1`；`bullet-reset` 回到 `site.features.send-bullet` 并广播 code 6；`image/screen-batch` 改列并计入照片墙集合

#### SC1-BE-3 · WS 双会话与上行转发
- **文件**：`server/.../meta/SessionKeys.java`[改]（+`ADMIN_WATCH`）、`server/.../handler/WeddingShowBulletHandler.java`[改]（role 查询参数定会话键 + `handleMessage` 上行）、`server/.../meta/SiteRuntimeState.java`[改]（接上 Live 字段；预留 Intent.cueActive/cueRestore）、`server/.../response/DefinedCode.java`[改]（+10/11/12/14/17）
- **依赖**：SC1-BE-2
- **验收**：Node WS 客户端连 `/ws/weddingShow?role=admin`，管理台连接不计入 `online`（curl status 恒为现场台数）；大屏上行 code 17 → 管理台收到转发；未知 code 不报错

#### SC1-FE-1 · 控制台骨架 + 预览卡 + 状态带
- **文件**：`web/src/components/admin/ScreenControlTab.tsx`[重写]、`web/src/components/admin/screen/{ScreenConsoleGrid,PreviewCard,StatusBand,Modal}.tsx`[新]、`web/src/components/admin/screen/useScreenConsole.ts`[新]、`web/src/lib/screenConsole.ts`[新]、`web/src/lib/ws.ts`[改]、`web/src/types/api.ts`[改]、`web/src/types/models.ts`[改]、`web/src/lib/adminApi.ts`[改]
- **依赖**：SC1-BE-2、SC1-BE-3
- **验收**：3 列网格 + 页头 5 快捷（缓存两项三期置灰）+ 预览卡（iframe 装载条件、预览声音 localStorage、**大屏声音总开关 `masterMute`** 即时下发）+ 状态带；**浮动/尺寸已于 2026-11-11 删除**（用户「去除控制台悬浮功能」，验收见 `verify-preview-inline.mjs`）；响应式 2/1 列；`npx tsc --noEmit` 零错误。`masterMute` 是**大屏所有声音**的总开关（判定收口在 `lib/screenAudioGate`），入口在本卡；**只管背景音乐**请用音乐控制台的喇叭按钮（`screen.musicMute`，见 §4.1 决策 5b）

#### SC1-FE-2 · 现场快捷卡 + 大屏密码弹窗 + 背景
- **文件**：`web/src/components/admin/screen/{QuickDeckCard,ScreenPasswordModal,MediaPickerModal}.tsx`[新]、`web/src/components/screen/BackgroundFx.tsx`[新/改]、`web/src/app/screen/page.tsx`[改]（背景应用）、`web/src/lib/adminApi.ts`[改]
- **依赖**：SC1-FE-1
- **验收**：弹幕开关关闭（二次确认）/清空/恢复默认（已默认禁用）；公告推送/关闭/位置即时下发；中奖按钮换字；背景 6 种 + 纯色取色 + 应用（大屏即时换）；密码弹窗设置/关闭/≥4 位/不一致报错/明文不下发

#### SC1-FE-3 · 图片控制台 + 样式弹窗
- **文件**：`web/src/components/admin/screen/{ImageConsoleCard,ImageCfgModal}.tsx`[新]、`web/src/components/screen/ImagesCarousel.tsx`[改]、`web/src/app/screen/page.tsx`[改]（code 14 分发）、`web/src/lib/adminApi.ts`[改]
- **依赖**：SC1-FE-1、SC1-BE-2
- **验收**：导入照片（多选 → `image/screen-batch`）→ 大屏只轮播所选；三联缩略走带 + 上一张/暂停/下一张 + 点哪跳哪（当前高亮同步）；样式弹窗 ✓生效 → 大屏即时应用；节奏自定义 2–60s 生效；`transitionMs` 夹取

#### SC1-FE-4 · 音乐控制台 + 大屏音乐四态与上报
- **文件**：`web/src/components/admin/screen/MusicConsoleCard.tsx`[新]、`web/src/components/screen/MusicPlayer.tsx`[改]、`web/src/lib/screenAudioGate.ts`[新]、`web/src/app/screen/page.tsx`[改]（code 10/11/12 分发 + 2s 上报）、`web/src/lib/adminApi.ts`[改]、`web/src/lib/screenConsole.ts`[改]
- **依赖**：SC1-FE-1、SC1-BE-3
- **验收**：进度条点击/拖动跳转（code 10）；⏮⏸⏭⏹（code 12）；循环四态轮换即时下发；音量 300ms 防抖直发；**本卡有自己的静音喇叭**（下发 `screen.musicMute`，**只静音背景音乐**、视频照常出声 —— 与预览卡的「大屏声音」总开关是两个东西，见 §4.1 决策 5b）；歌单导入（`media/list` 分组筛选）→ 大屏按 `musicMode` 播放；6s 无上报进度条隐藏；**边界四例（§6.3）全部通过**

**一期出口验收**：SC-9（任意操作 3s 内大屏生效 + 无大屏在线明确提示）+ 一期「成功标准」SC-1/2/3/4/6/7/8 全通过；既有 21 项契约 + `/admin` 10 Tab + `/screen` 既有能力 + `/invitation` 回归全绿。

### 8.2 二期（P1）

#### SC2-BE-1 · 视频推送与走带
- **文件**：`server/.../controller/ScreenController.java`[改]（+video/video-ctrl）、`server/.../controller/MediaController.java`[改]（+duration/duration-pending）、`server/.../response/DefinedCode.java`[改]（+7/13）、`server/.../dto/PublicConfigDto.java`[改]（video* 7 字段）
- **依赖**：一期完成
- **验收**：`video` 推整屏/窗口 + 循环/静音/让位参数广播 code 7；`video-ctrl` 广播 code 13；`media/duration` 回填后 `durationMs` 可读

#### SC2-BE-2 · 环节台（CueController + 快照）
- **文件**：`server/.../controller/CueController.java`[新]、`server/.../dto/PublicConfigDto.java`[改]（+`Cue`）、`server/.../meta/SiteRuntimeState.java`[改]（cueActive/cueRestore persist）、`server/.../meta/SiteConfigProp.java`[改]（cue 默认）、`server/.../response/DefinedCode.java`[改]（+8）
- **依赖**：SC2-BE-1
- **验收**：`cue/list` 形状照参考；`cue/save` 剔除派生字段并广播 code 2；`cue/start`（含 ceremony）改公告/弹幕 + 广播 code 8；`cue/stop` 按快照回落；**重启后端后 `cueActive`/环节配置仍在**

#### SC2-BE-3 · 管理台状态推送 code 20
- **文件**：`server/.../service/ScreenControlService.java`[改]（+对 ADMIN_WATCH 的状态推送）、`server/.../controller/ScreenController.java`[改]（各指令后触发推送）、`server/.../response/DefinedCode.java`[改]（+20）
- **依赖**：SC1-BE-3、SC2-BE-2
- **验收**：任一控制操作后管理台立即收到 code 20；`data` 与 `GET /screen/status` 完全同形状

#### SC2-FE-1 · 视频控制台 + 大屏视频层
- **文件**：`web/src/components/admin/screen/{VideoConsoleCard,VideoCfgModal}.tsx`[新]、`web/src/components/screen/VideoOverlay.tsx`[新]、`web/src/app/screen/page.tsx`[改]（code 7/13）、`web/src/types/models.ts`[改]
- **依赖**：SC2-BE-1、SC1-FE-1
- **验收**：选片网格单击选中/双击按方式播放；播放选项 5 开关即时生效；大屏视频层整屏/窗口 + 自动播被拦转静音提示；视频占屏期间照片让位

#### SC2-FE-2 · 环节编排卡 + 仪式设置/编辑环节弹窗
- **文件**：`web/src/components/admin/screen/{CueDeckCard,CueCeremonyModal,CueEditorModal}.tsx`[新]、`web/src/components/screen/{page.tsx,ImagesCarousel.tsx,MusicPlayer.tsx}`[改]（code 8 展开绑定）
- **依赖**：SC2-BE-2、SC1-FE-1
- **验收**：点环节即 start（说明行更新、高度恒定）；仪式模式三态切换；仪式设置保存后切入生效（弹幕静默/背景切换/音乐暂停）；编辑环节增删改保存即下发且重启不丢

#### SC2-FE-3 · 状态实时化（WS 20 + 轮询降级）
- **文件**：`web/src/components/admin/screen/useScreenConsole.ts`[改]、`web/src/lib/screenConsole.ts`[改]
- **依赖**：SC2-BE-3
- **验收**：WS 在线 → 事件驱动刷新（≤3s）；WS 断 → 5s 轮询兜底，恢复后回 WS；状态带/按钮文案/开关态/公告回填统一由 `renderScreenStatus` 渲染

### 8.3 三期（P2）

#### SC3-BE-1 · 控制器生命周期（ACTIVE/IDLE/FROZEN）
- **文件**：`server/.../service/ScreenClockService.java`[新]（轻量：心跳/消费者判定）、`server/.../controller/ScreenController.java`[改]、`server/.../dto/ScreenStatusDto.java`[改]
- **验收**：无消费者 → IDLE（含「停在照片墙第 N 张·人来即续」）；恢复 → ACTIVE；一期静态 `ACTIVE` 被真实值替换

#### SC3-BE-2 · 照片墙进度广播 + live-state
- **文件**：`server/.../service/ScreenPhotoConductor.java`[新]、`server/.../controller/ScreenController.java`[改]（+`live-state`）、`server/.../response/DefinedCode.java`[改]（+9）
- **验收**：大屏翻页上报 code 9 → 管理台当前张高亮/预览跟翻；1s 轮询 `live-state` 降级可用

#### SC3-BE-3 · 资源缓存同步
- **文件**：`server/.../controller/ScreenController.java`[改]（+cache-sync/cache-clear）、`server/.../response/DefinedCode.java`[改]（+15/16）、`server/.../dto/ScreenStatusDto.java`[改]（`cacheState` 生效）
- **验收**：点缓存 → 大屏预取（幂等，只补差额）并回报进度；点清理 → 缓存清空

#### SC3-FE-1 · 生命周期/进度/缓存前端
- **文件**：`web/src/components/admin/screen/{StatusBand,PreviewCard}.tsx`[改]、`web/src/lib/screenCache.ts`[新]、`web/src/app/screen/page.tsx`[改]
- **验收**：状态带显示真实生命周期；缩略走带跟随进度广播；缓存按钮可用 + 进度提示

### 8.4 依赖图

```mermaid
graph TD
  subgraph 一期
    B1[SC1-BE-1 配置与DB] --> B2[SC1-BE-2 大屏端点]
    B2 --> B3[SC1-BE-3 WS双会话+上行]
    B1 --> F1[SC1-FE-1 骨架+预览+状态带]
    B2 --> F1
    B3 --> F1
    F1 --> F2[SC1-FE-2 现场快捷+密码+背景]
    F1 --> F3[SC1-FE-3 图片控制台]
    F1 --> F4[SC1-FE-4 音乐控制台]
    B3 --> F4
  end
  subgraph 二期
    B2 --> B4[SC2-BE-1 视频]
    B4 --> B5[SC2-BE-2 环节台]
    B5 --> B6[SC2-BE-3 状态推送20]
    F1 --> G1[SC2-FE-1 视频控制台+视频层]
    F1 --> G2[SC2-FE-2 环节编排]
    B6 --> G3[SC2-FE-3 状态实时化]
  end
  subgraph 三期
    B6 --> H1[SC3-BE-1 生命周期]
    B6 --> H2[SC3-BE-2 照片进度]
    B6 --> H3[SC3-BE-3 缓存同步]
    H1 --> I1[SC3-FE-1 前端增强]
    H2 --> I1
    H3 --> I1
  end
```

---

## 9. 依赖与配置变更

### 9.1 依赖：**零新增**

| 文件 | 变更 |
| --- | --- |
| `server/weddingServer/pom.xml` | **不改**（时长由前端探测回填，不引入媒体解析库/ffmpeg） |
| `web/package.json` | **不改**（弹窗/网格/走带全部用既有 React + Tailwind 实现，无新依赖） |

### 9.2 `application*.yaml`

见 §4.3（`site.screen` +7 组、`site.cue` 新增、`site.media` 不变）。旧配置零改动即可启动。

### 9.3 `.env` 新增项

| 变量 | 用途 | 默认 |
| --- | --- | --- |
| `SITE_SCREEN_PASSWORD` | 大屏访问密码（**已存在**） | 空（免密） |
| `SITE_MEDIA_PATH` | 媒体落盘目录（**已存在**） | `./data/media` |
| — | 本轮**无新增环境变量** | — |

### 9.4 代理与白名单

- **新增路径全部落在既有前缀内**（`/admin/api/**`、`/media/**`、`/config/**`、`/ws/**`），**无需新增代理项**——这正是把 `media/duration`、`image/screen-batch` 分别挂在 `/media`、`/admin/api` 前缀下的原因。
- 白名单：`/media/duration`（POST 写）**不加**白名单（需 ADMIN）；`/media/duration/pending`（GET）**需 ADMIN**（含待回填清单，非公开）。`/image/raw/**`、`/media/list`、`/config/**` 保持现状。

---

## 10. 风险与验证手段

> 本机 `next build` 会被宿主 shim 拦 `EPERM .next/trace`——**前端验证以 `npm run dev` + curl 为准**（+ `npx tsc --noEmit` 做类型门）。后端 8899 / 前端 3000 常驻，勿杀。

### 10.1 风险清单

| # | 风险 | 等级 | 缓解 / 验证 |
| --- | --- | --- | --- |
| R1 | **单端点双会话键**实现错（管理台被计入大屏在线台数） | 高 | `curl /admin/api/screen/status` 在管理台连接前后 `online` 不变；role 判定单测 |
| R2 | **上行转发**丢消息/自转发（大屏收到自己的上报） | 中 | 转发只发 `ADMIN_WATCH`，不发 `WEDDING_SHOW`；Node WS 客户端双角色断言 |
| R3 | **音量/静默变更触发 code 2 导致音乐重头播** | 高 | 大屏端只在 `musicUrl/musicPlaylist` 变化时换源；音量/静默仅改属性；联调观察 `audio.currentTime` 不归零 |
| R4 | **media-seek/走带到末尾/暂停态拖动**边界未处理 | 中 | §6.3 四例逐条手工验（暂停态 seek 不自动续播） |
| R5 | **密码门与走带交互**（未放行时被遥控） | 中 | 未放行时不加载媒体、不响应 code 10/11/12；拔线/关闭密码后行为正确 |
| R6 | **code 20 轮询降级触发条件不清**（WS 假活） | 中 | 判定：`WS closed` 或「距上次 code 20 > 8s」→ 启 5s 轮询；恢复收到 code 20 即停轮询 |
| R7 | **MySQL 8 不支持 `ADD COLUMN IF NOT EXISTS`** | 中 | 用 §5.1 的 info_schema 动态 SQL；H2 用 `IF NOT EXISTS` |
| R8 | **旧 `musicMode=loop` 未归一**导致大屏四态识别错 | 中 | 归一在服务端拼装层；单测覆盖 `loop/order→sequence` |
| R9 | 大屏端分期上线收到未来 code（7/8/13/15/16/20） | 中 | 大屏 `default` 忽略；一期先发的大屏对新 code 无感 |
| R10 | 环节编辑保存把派生字段写库 | 低 | `cue/save` 保存前剔除 `musicUrl/musicName`；单测断言 |
| R11 | 预览 iframe 漏出音乐（离开 Tab 未卸载） | 低 | iframe 随卡片卸载；`localStorage` 预览静音；手工切 Tab 观察 |

### 10.2 后端验证（curl）

```bash
TOKEN=$(curl -s -X POST -H "Content-Type: application/json" -d '{"pwd":"admin123"}' http://localhost:8899/manage/login | sed 's/.*"token":"\([^"]*\)".*/\1/')
H="Authorization: Bearer $TOKEN"

# 状态（含扩展字段）
curl -s -H "$H" http://localhost:8899/admin/api/screen/status

# 媒体跳转 / 走带 / 推送
curl -s -X POST -H "$H" "http://localhost:8899/admin/api/screen/media-seek?type=music&current=62.5"
curl -s -X POST -H "$H" "http://localhost:8899/admin/api/screen/music-ctrl?action=next"
curl -s -X POST -H "$H" "http://localhost:8899/admin/api/screen/music?url=/media/raw/7&name=x"
curl -s -X POST -H "$H" "http://localhost:8899/admin/api/screen/photo-jump?index=3"
curl -s -X POST -H "$H" "http://localhost:8899/admin/api/screen/bullet-reset"

# 配置扩展（就地生效 + 旧值归一）
curl -s -H "$H" http://localhost:8899/admin/api/setting/public | grep -o '"musicMode":"[^"]*"'
curl -s -X POST -H "$H" -H 'Content-Type: application/json' \
  -d '{"screen":{"musicMode":"random","transitionMs":1200,"background":"petals"}}' \
  http://localhost:8899/admin/api/setting/public

# 二期：环节
curl -s -H "$H" http://localhost:8899/admin/api/cue/list
curl -s -X POST -H "$H" -H 'Content-Type: application/json' \
  -d '{"cue":{"list":[{"id":"ring","name":"交换戒指","musicId":"7","announce":"","keepBullet":false}]}}' \
  http://localhost:8899/admin/api/cue/save
curl -s -X POST -H "$H" "http://localhost:8899/admin/api/cue/start?id=ring"
curl -s -X POST -H "$H" http://localhost:8899/admin/api/cue/stop

# 未授权/越权
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:8899/admin/api/screen/status   # 期望 401
```

### 10.3 WS 验证（Node 客户端）

```bash
# 管理台角色：订阅 code 20 / 17
node -e '
const WebSocket=require("ws");
const ws=new WebSocket("ws://localhost:8899/ws/weddingShow?role=admin");
ws.on("message",m=>{const j=JSON.parse(m);if([20,17,9].includes(j.code))console.log("admin<-",j.code);});
' &
# 大屏角色：收到 10/12/14，发上行 17
node -e '
const WebSocket=require("ws");
const ws=new WebSocket("ws://localhost:8899/ws/weddingShow");
ws.on("open",()=>setInterval(()=>ws.send(JSON.stringify({code:17,msg:"",data:{music:{name:"x",current:3,duration:180,playing:true,stopped:false,ts:Date.now()}}})),2000));
ws.on("message",m=>console.log("screen<-",JSON.parse(m).code));
' &
# 触发（应在 admin 端看到 17 转发，在 screen 端看到 10）
curl -s -X POST -H "$H" "http://localhost:8899/admin/api/screen/media-seek?type=music&current=30"
```
> 断言：管理台连接后 `status.online` 仍等于现场大屏台数（不带 admin）；大屏收到 code 10。

### 10.4 前端验证

```bash
cd web && npx tsc --noEmit          # 类型门（零错误）
npm run dev                          # 3000；勿用 next build（宿主 shim 拦 .next/trace）
# 控制台渲染（首屏 HTML 含卡片标题）
curl -s http://localhost:3000/admin | grep -o '大屏控制' | head -1
```

### 10.5 边界用例（手工，双端联调）

| 用例 | 步骤 | 期望 |
| --- | --- | --- |
| 空歌单 | 清空 `musicPlaylist` 且 `musicUrl` 空 | 进度条隐藏、走带按钮禁用 |
| 单曲 sequence | 歌单 1 首，点 ⏭ | 从头重播，不报错 |
| 播到末尾 | `musicMode=once` 让大屏播完 | 停住，进度条停在 duration |
| 暂停态拖动 | 先 ⏸ 再拖进度条 | 播放头变化但**不自动续播** |
| 密码门 + 走带 | 门未放行时点 ▶ | 大屏无响应、无声音 |
| code 20 降级 | 阻断 WS（关 devtools WS） | 5s 内切轮询，状态带仍刷新；恢复 WS 后回事件驱动 |

---

## 11. 待明确事项

| # | 事项 | 默认取值（本设计已按此落地） | 若否决的影响 |
| --- | --- | --- | --- |
| 1 | **code 20 归属期**：PRD §6 置二期；但一期已建 ADMIN_WATCH 通道，可否提前到一期？ | 按 PRD 置**二期**（一期用 HTTP status + 操作后回拉） | 提前到一期：SC1-BE-3 增量极小（+1 端点触发），可加速状态实时 |
| 2 | **`image/screen-batch` 端点数**：PRD 的 17 端点未计入，但 G7-1（P0）必须有写入口 | 新增为第 18 个端点（与 `media/screen-batch` 对称） | 若改口径：改用 `PublicScreen.photos[]` 存集合（改 Q3 决策，前端联动变） |
| 3 | **`media/duration` 归属期**：PRD 列在一期清单外的 media +2，但进度条一期即需时长 | 二期（一期用前端探测/`durationMs` 已有值；无值则进度条按百分比隐藏） | 若一期就要精确时长，提前到一期 |
| 4 | **video 字段命名**：PRD §3.3 名 vs 参考实现名不一致 | 采用**参考实现名**（行为等价优先），映射见 §4.1 | 若须照 PRD 名，需同步改大屏端与主仓库口径 |
| 5 | **`masterMute` 语义**：是「大屏音乐总开关」还是「音乐+视频一起」？ | **已定案：大屏「所有声音」的总开关** —— 音乐 + 视频 + **将来任何新音源**一起静音。前端把它收口成 `lib/screenAudioGate` 的 `isGated()`（**默认拦**：新增音源只要调它即自动受控，漏给它不等于放行）；UI 上入口在「大屏预览卡」。只改 `muted`、不重载媒体 | 字段名沿用 `masterMute` 以免破坏既有配置/契约；语义口径见 §4.1 |
| 5b | **要不要给音乐一个独立的静音？** | **要，而且必须是两个开关**（曾一度以为「放两个会让人困惑」而删掉音乐那个 —— 那是错的）。现场是两个不同场景：<br>· **总开关 `masterMute`** —— 致辞 / 突发状况，一键让**全场**没声音（音乐 + 视频 + 一切）；<br>· **音乐静音 `musicMute`** —— 要放一段带声的视频、又不想背景音乐叠在上面（**视频声照常**）。<br>各自只改 `muted`、不打断播放。入口：总开关在大屏预览卡，音乐静音在音乐控制台的独立喇叭按钮 | 判据上「两个入口**都要在**」+「只开 `musicMute` 时视频不哑」—— 后者是「两个开关不是一回事」的铁证。`musicMute` **绝不可**传给 `VideoOverlay` |
| 6 | **照片墙集合口径**：`image.screen_enabled` 标记 vs `PublicScreen.photos[]` | `image` 表标记（Q3 定案），大屏照片墙 = `screen_enabled=true` 集合 | 若改 `photos[]`，`image/screen-batch` 端点作废，改 setting/public |
| 7 | **轮询降级间隔**：Q2 说 5s；参考实现为 15s | 5s（照 Q2） | 若嫌压力大改 15s（仅轮询态） |
| 8 | **控制器生命周期三期前的展示**：一期「控制器」项 | 静态显示 `ACTIVE`（照主理人裁决） | — |
| 9 | **`/screen/live-state` 端点**：参考实现有，本设计以 WS 上行（code 17/9）替代 | **不新增**（进度走 WS；降级轮询用 status） | 若 WS 不可达场景需进度，需补该端点（+1） |
| 10 | **环节派生字段 `musicId`**：参考实现 cue.list 用 `musicId`，本工程 media 主键为整型 id | 照参考用 `musicId` + 服务端解析 `musicUrl` | 若前端直接存 `musicUrl`，换曲后脏数据风险 |

---

*（本文档为增量架构设计；功能口径以《大屏控制操作逻辑.md》为准，鉴权与 HTTP 语义以本工程 JWT Bearer 口径为准。与 `docs/06-architecture-port.md` 不冲突的约定继续有效。）*

---

## 2026-11-11 · 控制台三处调整

| 调整 | 原因 / 做法 |
| --- | --- |
| 合并卡补白底 | `.card` 只是**标记类**（视觉全靠各卡自己的 Tailwind），合并卡 `console-split-card` 当初漏了 `bg-white`/边框 ⇒ 一直是页面灰底。已补 `rounded-lg border border-gray-200 bg-white` |
| 媒体卡高度收敛 | 图片列表高度改由 globals.css 按「**恰好 3 行**」算（`cqw` 换算：3 列 100cqw / 4 列 75cqw-1.5px / 5 列 60cqw-2.4px）；音乐、视频列表由 `h-[360px]` 改成 `flex-1 min-h-0` 跟随行高。三卡等高不再靠「三处写同一个数字」 |
| 列表隐藏滚动条 | 高度按「格子宽 = 列宽」算，而滚动条会吃掉 12~15px 宽 ⇒ 行高比算式小、底部露出第 4 行一条 3px 的边。列表用滚轮/触摸即可滚，隐藏滚动条才能让「恰好 3 行」成立 |
