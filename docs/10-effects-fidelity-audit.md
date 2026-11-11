# 10 · 特效保真差距测绘报告（Effects Fidelity Audit）

> 目的：为「**一比一仿照原项目中的特效进行实现**」提供前置测绘。
> 本文只做**测绘与判定**，不写业务代码、不改实现；产出的任务列表（§6）交付工程师执行。
>
> 测绘范围（用户确认的三处）：
> 1. **大屏特效** —— 背景粒子（星星/爱心/花瓣/光斑/雪/纯色）+ 照片过渡与模板动画；
> 2. **经典邀请函动画** —— `/invitation` classic 分支的逐屏入场/打字机/转场，须与原 H5 逐屏时间轴 1:1；
> 3. **管理台交互动效** —— `/admin` 的卡片/面板/弹窗/吐司/状态等交互动效。
>
> 参考源（只读）：`D:/MyDatas/Projects/WeddingShow/frontend/{screen,invite,admin}`
> 我方实现：`web/src/components/{screen,invitation,admin}` + `web/src/app/globals.css`
> 关联既有设计：`docs/05-prd-port.md` §2.2/§2.3、`docs/08-architecture-screen-console.md` §6/§10.3

---

## 1. 测绘方法与判定口径

### 1.1 测绘方法

| 步骤 | 做法 |
| --- | --- |
| ① Ground truth 固定 | 逐文件读取原项目**特效定义源**，把每个效果的「关键帧 / 常量 / 时序 / 缓动 / 数量 / 色板」抄成参数表（见 §3~§5）。产物以常量本身为准，**不采信我方注释或既有文档的转述**。 |
| ② 我方实现定位 | 对每个效果定位我方对应文件与常量（`StarBackground.tsx` / `BackgroundFx.tsx` / `Anim.tsx` / `Typewriter.tsx` / `InvitationPager.tsx` / `sections/Section0..6` / `ImagesCarousel.tsx` / `globals.css` / `admin/**`）。 |
| ③ 逐项比对 | 按 §1.2 口径给出一致性判定与差异描述。 |
| ④ 定级 | 按 §1.3 定级 P0/P1/P2。 |
| ⑤ 交叉核对 | 用两处硬证据收敛争议：<br>· **原项目是否存在该效果**（避免「补一个原项目没有的效果」）；<br>· **我方是否已有机制**（避免重复造轮子）。 |

原项目粒子/照片的 ground truth 依赖三个库（**只作事实记录，不作为引入建议**）：
- 大屏背景：`tsparticles@2.6.0` + `vue3-particles@2.6.0`（`frontend/screen/package.json` 确认），按需 `loadSlim + loadRollUpdater + loadWobbleUpdater`；
- 大屏照片墙：`swiper@7.4.1`（`Images.vue` 用 Swiper 的 `effect` + `speed=transitionMs`）；
- 邀请函：`animate.css@4.1.1`（静态 CSS，非运行时依赖）**逐元素**挂 `.animated.animation-XXX`（时长类）+ `data-animate`（关键帧名）+ `data-sec/data-sectime`（二次动画）。

### 1.2 对齐判定口径（参数级对齐的定义）

| 等级 | 名称 | 定义 | 判定 |
| --- | --- | --- | --- |
| **L0** | 参数级对齐 | 关键帧数值、时长、缓动、数量、色板、时序（ms）**逐一相等** | ✅ 已对齐 |
| **L1** | 行为级对齐（可接受） | 机制不同但观感近似：时长偏差 ≤10%、缓动等效、数量同量级、色板同色系 | ⚠️ 可接受近似 |
| **L2** | 效果缺失 | 整类效果**未实现**（连近似都没有） | ❌ 差距（P0） |
| **L3** | 参数偏差 | 效果存在但参数不符，肉眼可辨（数量差 ≥1.5×、时长差 ≥20%、时序偏移 ≥300ms、缺失元素） | ❌ 差距（P1/P2） |

> **本文「1:1」定义**：以 **L0** 为目标。允许对**实现机制**做等价替换（如 tsparticles→自绘 canvas、Swiper→CSS 3D、animate.css→内联同名 keyframes），但**对外可观测的参数（数值/时序/数量/色板/缓动）必须逐条相等**。

### 1.3 优先级定义

| 级别 | 含义 | 判据 |
| --- | --- | --- |
| **P0** | 结构性缺失 | 整类效果不存在，或一排元素的整体节奏错乱，观众一眼看出「少了东西」 |
| **P1** | 明显偏差 | 数值/数量/模板/特效种类不符，肉眼可辨，是「不像」的主要来源 |
| **P2** | 细节微调 | 时序 ±100~300ms、次要样式、低频模板、性能开关 |

---

## 2. 逐处差距表

> 每条含六字段：**效果名 / 原项目位置+常量 / 我方位置 / 差异描述 / 1:1 目标参数 / 优先级**。
> 三处分别成章：§2.1 大屏、§2.2 邀请函、§2.3 管理台。

### 2.1 大屏特效差距表

#### 2.1.A 背景粒子

| # | 效果名 | 原项目位置 + 常量 | 我方位置 | 差异描述 | 1:1 目标参数 | 优先级 |
| --- | --- | --- | --- | --- | --- | --- |
| SC-BG-01 | stars 数量 | `annimationJS/star.ts` → `particles.number.value = 140` | `screen/StarBackground.tsx` → `STAR_COUNT = 300` | 我方 300 颗，参考 140 颗（源注释明确「从 300 降到 140，因 4K 性能」）；数量差 2.14× | `STAR_COUNT = 140` | **P1** |
| SC-BG-02 | stars roll 明暗调制 | `star.ts` → `roll.darken{enable:true,value:30}` + `roll.enlighten{enable:true,value:30}` | 无 | 参考星星水平自转时按 30 幅度随机压暗/提亮（闪烁呼吸感），我方仅纯旋转、亮度恒定 | 每星 roll 时按 ±30（0.3 比例）调制亮度 | **P1** |
| SC-BG-03 | stars 水平漂移 | `star.ts` → `move.angle{offset:0,value:15}` + `move.speed:3`（方向向量偏 15°） | `StarBackground.tsx` → `vx = Math.sin(15°) * 3 * 0.2 ≈ 0.155` | 参考 15° 偏角对应水平分量 ≈ sin15°×3 ≈ **0.776**；我方人为乘 0.2 系数 → 水平漂移只有 1/5，轨迹更「直落」 | `vx = Math.sin(15π/180) * 3`（去掉 0.2 系数） | **P1** |
| SC-BG-04 | stars 景深 zIndex | `star.ts` → `zIndex{value:{min:0,max:100}, opacityRate:0, velocityRate:2}` | 无 | 参考按深度（0~100）联动速度（velocityRate 2）与透明度（opacityRate 0）→ 近星快/远星慢的纵深；我方无此层 | 按粒子深度调制 `speed×(1+velocityRate·z)`、`opacity×(1-opacityRate·z)` | **P2** |
| SC-BG-05 | stars 限帧 | `Background.vue` → `FPS_LIMIT = 30` + `detectRetina:false` | 无（`requestAnimationFrame` 全速 + dpr 缩放） | 参考氛围背景限 30fps 且不按视网膜加倍；我方 raf 全速跑到 60fps+ 并以 dpr 放大 canvas | 帧率上限 30fps；canvas 不按 dpr 放大（或等效控本） | **P2** |
| SC-BG-06 | hearts 预设 | `Background.vue` → `character ❤/Verdana`、`number:48`、`color:["#ff6b8f","#ff8fa3","#ffd3de","#e6395c"]`、`move direction:top speed:{2,5} straight:false`、`opacity:{0.35,0.85}`、`size:{10,26}`、`wobble{distance:12,speed:4}`、`background:#1f090f` | `screen/BackgroundFx.tsx` → 24 个确定性 CSS 粒子 | **整类效果仅近似**：数量 24 vs 48；无 ❤ 字符与 4 色板；无上浮方向（参考 top，我方统一下落）；无 wobble 摆动；无 per-particle opacity 0.35~0.85；无专属深红底 | 数量 48 + ❤ + 4 色 + 上浮 2~5 + wobble(12,4) + opacity 0.35~0.85 + 底 #1f090f | **P0** |
| SC-BG-07 | petals 预设 | `Background.vue` → `character 🌸`、`number:48`、`color:["#ffc2d4","#ffe3ec","#f8a5c2","#fff0f5"]`、`speed:{0.8,2.2}`、`opacity:{0.5,0.95}`、`rotate:{6,20}`、`size:{8,20}`、`wobble{16,5}`、`background:#171019` | 同上：24 CSS 粒子 | 数量 24 vs 48；无 🌸/4 色；无自转 6~20；无 wobble(16,5)；无 opacity 0.5~0.95；无底 #171019 | 数量 48 + 🌸 + 4 色 + speed 0.8~2.2 + rotate 6~20 + wobble(16,5) + opacity 0.5~0.95 + 底 #171019 | **P0** |
| SC-BG-08 | bokeh 预设 | `Background.vue` → `circle`、`number:32`、`color:["#ffd9a0","#fff3d6","#f7b267","#c9b6ff"]`、`speed:{0.15,0.55} direction:none`、`opacity:{0.1,0.5}+animation{speed:0.4~1.2,sync:false}`、`size:{24,150}`、`background:#14151f` | 同上：24 CSS 粒子 | 数量 24 vs 32；光斑尺寸未覆盖 24~150（我方固定 16~34）；**无呼吸明暗动画**（参考 opacity 随机动画 0.4~1.2）；无 4 色；无底 #14151f | 数量 32 + size 24~150 + 4 色 + opacity 呼吸动画 + 底 #14151f | **P0** |
| SC-BG-09 | snow 预设 | `Background.vue` → `circle`、`number:120`、`color:["#ffffff","#eaf4ff","#dceaff"]`、`speed:{0.6,2.8}`、`opacity:{0.3,0.95}+animation{0.3~0.9}`、`size:{1.2,6}`、`wobble{14,{2,5}}`、`background:#0e1622` | 同上：24 CSS 粒子 | 数量 **24 vs 120（差 5×）**；无 1.2~6 的细雪尺寸；无 wobble 摇曳；无 opacity 闪烁动画；无底 #0e1622 | 数量 120 + size 1.2~6 + 3 色 + speed 0.6~2.8 + wobble(14,2~5) + opacity 闪烁 + 底 #0e1622 | **P0** |
| SC-BG-10 | 4 预设共用布点 | `Background.vue` 4 预设各自独立参数 | `BackgroundFx.tsx` 4 种共用同一 `PARTICLES[24]` 常量表（同位置/时长/漂移） | 4 种背景看起来是「同一层粒子换了字形/尺寸」；参考每种数量、速度区间、摇摆、底部色都不同 | 每种预设独立参数（见 SC-BG-06~09） | **P1** |
| SC-BG-11 | 预设底色 | 4 预设各自 `background.color`（#1f090f/#171019/#14151f/#0e1622） | 仅 `none` 用 `backgroundColor`；其余沿用页面底 | 切到 hearts/petals/bokeh/snow 时背景底色不随预设变化 | 各预设切换时同步切换底色 | **P1** |
| SC-BG-12 | 视频全屏暂停粒子 | `Background.vue` → `videoPauseEffect`（全屏视频播放时 `particles.pause()`，窗口模式不暂停，可配置关闭） | 无 | 参考在视频全屏时暂停粒子省 GPU；我方粒子常开，视频期无联动（也影响 §6 视频期性能） | 视频全屏 → 暂停粒子；恢复 → 继续；开关 `videoPauseEffect` 可配 | **P1** |

> **重要更正**：任务下发时预留的「原项目无此效果 → 需确认是否保留」情形**不成立**——经核，原项目 `Background.vue` 的 `PRESETS = {stars, hearts, petals, bokeh, snow}` **六种预设全部存在**（外加 `none` 纯色）。差距是**保真度**（数量/参数/底色），不是「效果有无」。因此本项不存在「是否保留」的取舍，只有「对齐到 48/48/32/120 + 专属参数」的施工。

#### 2.1.B 照片过渡与模板动画

| # | 效果名 | 原项目位置 + 常量 | 我方位置 | 差异描述 | 1:1 目标参数 | 优先级 |
| --- | --- | --- | --- | --- | --- | --- |
| SC-IMG-01 | 照片模板种类 | `Images.vue` → 9 种 `.tpl-*`：`full/frame/polaroid/kenburns/filmstrip/glass/arch/cinematic/vintage` | `globals.css` → 仅 4 种：`.tpl-full/.tpl-frame/.tpl-polaroid/.tpl-kenburns` | **缺 5 种模板**：filmstrip（胶片格）/glass（毛玻璃）/arch（拱形）/cinematic（电影黑边）/vintage（复古）；选取这 5 种时无对应样式、退回默认观感 | 补齐 5 个 `.tpl-*`，样式数值对齐 `Images.vue` §813~899 | **P1** |
| SC-IMG-02 | 随机入场特效 | `Images.vue` → `RANDOM_FX` 11 种：`zoom/slide-left/slide-right/rot/blur/drop/flip/bounce/swing/heart/pan` | `ImagesCarousel.tsx` → `RANDOM_FX` 8 种：少了 `fx-bounce/fx-swing/fx-pan` | **缺 3 种特效**。参考：`fxBounce 1.2s cubic-bezier(.28,.84,.42,1)`、`fxSwing 1.3s ease-out`（±9° 摆+位移）、`fxPan 1.2s cubic-bezier(.22,.61,.36,1)` | 补 3 类 + keyframes；已具备的 8 类时长/缓动已对齐（zoom/slide-l/slide-r/rot 1.1s cubic-bezier(.22,.61,.36,1)、blur 1.1s ease-out、drop 1.1s cubic-bezier(.34,1.3,.64,1)、flip 1.1s cubic-bezier(.3,.7,.3,1)、heart 1.2s ease-out） | **P1** |
| SC-IMG-03 | 切换机制 | `Images.vue` → Swiper 7 原生 `effect: fade/slide/cube/flip/coverflow`，`speed=transitionMs` | `ImagesCarousel.tsx` + `globals.css` → CSS `transition: opacity` + `.effect-*` 关键帧近似 | 参考 3D cube/flip/coverflow 由 Swiper 的 transform 矩阵驱动；我方用 CSS keyframes（`carCube/carFlip/carCover`）近似，几何轨迹不完全一致 | 对齐 3D 变换参数（旋转角/透视/位移）到 Swiper 等价观感 | **P1** |
| SC-IMG-04 | fade 过渡 | Swiper `effect:'fade'`（逐张 opacity crossfade，时长=transitionMs） | `transition: opacity ${transitionMs}ms ease` | 机制近似；缓动参考为 Swiper 内部（线性/贝塞尔），我方 `ease` | 缓动对齐（保留 ease 亦可判 L1） | **P2** |
| SC-IMG-05 | transitionMs 夹取 | `Images.vue` → 默认 1000，夹 200–5000 | `ImagesCarousel.tsx` → 夹 200–5000，兜底 800 | ✅ 已对齐（区间一致） | — | ✅ L0 |
| SC-IMG-06 | 铺满阈值 | `Images.vue` → `COVER_RATIO_THRESHOLD = 0.8` | `ImagesCarousel.tsx` → `0.8` | ✅ 已对齐 | — | ✅ L0 |
| SC-IMG-07 | kenburns | `Images.vue` → `animation: kenburns 16s ease-out both`（scale 1→1.14） | `globals.css` → 同名 16s ease-out | ✅ 已对齐（抽检一致） | — | ✅ L0 |

### 2.2 邀请函 classic 时间轴差距表

> 原项目 ground truth：`invite/index.html`（逐屏 `data-time/data-animate/data-sec/data-sectime`）+ `invite/public/css/index.css`（`.animation-XXX`、`.flashing/.pulseing`）+ `invite/public/js/type.js`（打字机）。

#### 2.2.A 整页机制

| # | 效果名 | 原项目位置 + 常量 | 我方位置 | 差异描述 | 1:1 目标参数 | 优先级 |
| --- | --- | --- | --- | --- | --- | --- |
| IN-MECH-01 | **二次退场动画（data-sec）** | `index.html` → `afterChange` 中：元素 `data-time` 到点后加 `data-animate`；再按 `data-sectime` 到点 **移除 `data-animate`、加上 `data-sec`**（如「准备」`zoomOut`700ms、「甜蜜的」`zoomOutDown`500ms…） | 全站 **无 data-sec 处理**（`grep data-sec web/src` = NONE）；`Anim.tsx` 仅支持单一 `--anim` | **整类机制缺失**。参考每个元素都是「入场 → 停留 → 退场」的循环；我方元素入场后**永久停留**。这是 classic 观感差异最大的来源（第 1/3/4/5 屏几乎每个元素都带 data-sec） | 引入二次动画：元素入场后延时 `sectime` 播放 `sec` 关键帧；换屏时清除定时器重放 | **P0** |
| IN-MECH-02 | text-frame 动画 | `index.html` → page1 两个 `.text-frame`（`rotateIn`500/1200 + `pulseing`1200）；page3（`bounceInUp/bounceInDown`1000 + `fadeOutUp/Down` `sectime`9000）；page4（`lightSpeedIn`1000/2000 + `lightSpeedOut`7500/8000）；page5（`zoomInLeft/zoomInRight`1000 + `pulseing`1000/1500） | `sections/Section1/3/4/5` → `<div className="text-frame" />` 静态 | 参考的白色半透明相框是**有入场+循环节奏的**（rotateIn/bounceInUp/lightSpeedIn/zoomInLeft…），我方是死框 | 各屏 text-frame 复刻对应关键帧及时序（并入 IN-MECH-01 机制，效果名单独列便于验收） | **P1** |
| IN-MECH-03 | 翻页语义 | `index.html` → `fullpage`：`change()` 先 `clearTime()` 并给本屏 `.js-animate` 加 `hide`、移除动画类；`afterChange()` 再按 `data-time` **逐个定时重放** | `InvitationPager.tsx` → CSS `translate3d` + `is-active` 驱动动画重播 | 机制等价（离开清定时、进入重播）；但参考对**每个元素单独定时**（不同 data-time 错峰），我方依赖 `.is-active` 同时起步 + 各元素自带 delay。需核验「重进本屏是否从 0 重放」及「错峰是否一致」 | 进入本屏时清残留、按 data-time 错峰重放（等效即可） | **P1** |

#### 2.2.B 逐屏时序（差分表）

> 「参考 data-time」列为原项目 `index.html` 逐元素抄录；「我方 delay」为 `SectionN.tsx`。仅列有差异项。

**第 0 屏（page0，打字机）**

| # | 效果名 | 参考常量 | 我方实现 | 差异 | 1:1 目标 | 优先级 |
| --- | --- | --- | --- | --- | --- | --- |
| IN-P0-01 | 打字机节奏 | `type.js` → `setTimeout(..., options.speed * (index + 1))`（**累计递延**，越往后字间越长）；`speed:20`；`curSpeed:100` | `Typewriter.tsx` → 固定 `setInterval(speed=20)` | 参考为**递增延时**（第 n 字在 n×20ms），全程节奏由密到疏；我方匀速 20ms/字 | 改为递延：第 n 字延时累加 `20×(n+1)`；发字总时长 = `20×len` | **P1** |
| IN-P0-02 | 光标 | `type.js` → `hasCur:true`：`flwCur()` 每 `1.5×speed`=30ms 跟随重建 + `chCur()` 每 `curSpeed`=100ms 闪烁（`curSwitch` 交替） | `Typewriter.tsx` → 静态 `<span className="inv-cursor">_</span>`（`globals.css` 有 `cursorBlink 1s steps(1)`） | 参考光标 100ms 闪烁且跟随字尾；我方有 CSS 闪烁但周期 1s（≈参考 10×）、且不随 `curSpeed` | 光标 100ms 闪烁；跟随字尾 | **P1** |
| IN-P0-03 | 文案占位符 | `index.html` → 打字机脚本含 `{{weddingDate}}`，由 `brand.dateText` 替换 | `Section0.tsx` → 硬编码 `'System.out.println("2023年10月3日")'` | 签到文案里的日期未接配置（改了婚期不更新） | 用配置婚期替换文案中的日期 | **P2** |
| IN-P0-04 | 14s 自动翻页 | `index.html` → `setTimeout(()=>fullpage.moveNext(true),14000)`，`__INVITE_EDIT__` 下不翻 | `Section0.tsx` → `setTimeout(onNext,14000)`（active 时） | ✅ 已对齐（含编辑不翻） | — | ✅ L0 |

**第 1 屏（page1）**

| # | 效果名 | 参考 data-time | 我方 delay | 差异 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| IN-P1-01 | 准备(右)/好了吗(左) | 1500 / 1500 | 1.2s / 1.2s | 偏早 300ms（IN-P1 级） | **P2** |
| IN-P1-02 | 这/是一个 | 2500（`animation-500`=0.5s） | 2.5s（dur 0.8s） | 时间点对、**时长 0.8 vs 0.5** | **P1** |
| IN-P1-03 | 甜蜜的/婚礼/邀请函 | 3000/3500/3500（均 `animation-500`） | 3s/3.5s/3.5s（dur 0.6s） | 时间点对、时长 0.6 vs 0.5 | **P1** |
| IN-P1-04 | 各位 | 4000（`animation-500`） | 4s（dur 0.6s） | 时长 0.6 vs 0.5 | **P1** |
| IN-P1-05 | **myzoomIn 亲属序列** | **15 项**：姨娘4500 姨夫4700 伯伯4900 婶婶5100 姑姑5300 **姑爷5500 侄儿5700 侄女5900** 兄弟6100 姐妹6300 **舅舅6500 舅妈6700 同事6900 同学7100** 好友7300 | **仅 8 项**：姨娘4.6 姨夫4.8 伯伯5 婶婶5.2 姑姑5.4 兄弟5.6 姐妹5.8 好友6（dur 0.6） | **缺 7 项**（姑爷/侄儿/侄女/舅舅/舅妈/同事/同学）；起点偏 +100ms、终点 6s vs 7.3s；时长 0.6 vs 0.5 | **P0** |
| IN-P1-06 | 挚/邀请/您/携家人 | 8000/8500/9500/10000（诚挚 邀请 `animation-600`；您 携家人 `animation-600`） | 8s/8.5s/9.5s/10s（dur 0.6） | 时间点对、时长 0.6 vs **0.6/0.5 混用**（诚挚/邀请/您/携家人 参考 600=0.6 ✓） | ✅/P2 |
| IN-P1-07 | 参加我们的婚礼 | 11000（`animation-500`） | 11s（dur 0.8） | 时长 0.8 vs 0.5 | **P1** |
| IN-P1-08 | date h2 | 12500（无 `animation-XXX` → animate.css 默认 1s） | 12.5s（dur 0.8） | 时长 0.8 vs 默认 1s | **P2** |
| IN-P1-09 | page1 首图动画 | 1.jpg `zoomCycle`(data-time 0, `animation-8000`)；2.jpg `myzoomIn`(12500, `animation-2000`) | `full-bg` data-slot 1/2 仅背景图、**无动画** | 参考首屏两图有 zoomCycle 长循环 + 第二图 myzoomIn；我方静态 | **P1** |
| IN-P1-10 | data-sec（全屏） | 每个元素带 `data-sec`（见 IN-MECH-01） | 无 | 并入 IN-MECH-01 | **P0** |

**第 2 屏（page2）**

| # | 效果名 | 参考 data-time | 我方 delay | 差异 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| IN-P2-01 | wedding.png | 0（无 `animation-XXX`） | 0s（dur 0.8） | 时长 0.8 vs 默认 1s | **P2** |
| IN-P2-02 | 婚礼物/邀/请/函 minzoomCycle | 500/600/700/800/900（`animation-1000`） | 0.5~0.9s（1s infinite alternate） | ✅ 时间点对（`minzoomCycle` 关键帧需 §5 核对） | ✅/P2 |
| IN-P2-03 | radius-box rotateIn ×2 | 1500 / 2000 | 1.5s / 2s | ✅ | ✅ L0 |
| IN-P2-04 | 新娘/新郎名 + 钻戒 | 2500/2500/3000 | 2.5s/2.5s/3s | ✅ 时间点对（钻戒 `data-sec:shake`800 未实现 → 并入 IN-MECH-01） | ✅/P0 |
| IN-P2-05 | 邀请你参加 + invitation | 3800 / 5000（`animation-2000`） | 3.8s / 5s（2s） | ✅ | ✅ L0 |

**第 3 屏（page3）**

| # | 效果名 | 参考 data-time | 我方 delay | 差异 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| IN-P3-01 | 她是 | 1500（`animation-800`） | 1.5s（dur 0.8 ✓） | ✅ | ✅ L0 |
| IN-P3-02 | 人见/人爱 | 2500/3000（`animation-500`） | 2.5s/3s（0.5s ✓） | ✅ | ✅ L0 |
| IN-P3-03 | 花见花开 | 4000（`animation-500`） | 4s（0.5s ✓） | ✅ | ✅ L0 |
| IN-P3-04 | 集 | 5000（`animation-500`） | 5s（0.5s ✓） | ✅ | ✅ L0 |
| IN-P3-05 | **fadeInRight 形容词序列** | **10 项**：温柔5500 善良5700 聪明5900 美丽6100 可爱6300 **性感6500 贤惠6700 萝莉6900 御姐7100 女王7300** | **7 项**：温柔5.5 善良5.7 聪明5.9 美丽6.1 可爱6.3 **贤惠6.5 御姐6.7** | **缺 性感/萝莉/女王 3 项**；且第 6 项起**错位**（参考 6500=性感，我方 6500=贤惠） | **P0** |
| IN-P3-06 | 于一身/的/新娘 | 9000/9000/9000（`animation-800`） | 9s（0.8 ✓） | ✅ | ✅ L0 |
| IN-P3-07 | 新娘卡（fadeInDown ×2 + 名字） | 10500（`fadeInDown`；其一 `data-sec:flashing`） | 10.5s（0.8 ✓） | 时间点对；flashing 二次未实现 → 并入 IN-MECH-01 | ✅/P0 |

**第 4 屏（page4）**

| # | 效果名 | 参考 data-time | 我方 delay | 差异 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| IN-P4-01 | 他不仅 | 1500（`animation-800`） | 1.5s（0.8 ✓） | ✅ | ✅ L0 |
| IN-P4-02 | 风趣/幽默 | 2500/3000（`animation-500`） | 2.5s/3s ✓ | ✅ | ✅ L0 |
| IN-P4-03 | **fadeInRight 形容词序列** | **10 项**：英俊5500 潇洒5700 聪明5900 善良6100 诚恳6300 开朗6500 才华6700 **细心6900 勤劳7100** 总裁范7300 | **8 项**：英俊5.5 潇洒5.7 聪明5.9 善良6.1 诚恳6.3 开朗6.5 才华6.7 总裁范7.3 | **缺 细心/勤劳 2 项**（总裁范时间点正确） | **P1** |
| IN-P4-04 | 新郎卡 | 10500（`fadeInDown`；`data-sec:pulseing`） | 10.5s（0.8 ✓） | pulseing 二次未实现 → 并入 IN-MECH-01 | ✅/P0 |

**第 5 屏（page5）**

| # | 效果名 | 参考 data-time | 我方 delay | 差异 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| IN-P5-01 | 10 张照片堆叠 | 500/3000/6000/9000/12000/15000/18000/18000/21000/24000（`animation-2000`；含 rollIn/rotateInDownRight/rotateIn/zoomIn） | 0.5/3/6/9/12/15/18/18/21/24s（dur 2s） | ✅ 时间点/时长全对齐（zIndex/内容槽位已对齐） | ✅ L0 |
| IN-P5-02 | 日期/地点 | 24000（myzoomIn, `animation-2000`） | 24s（2s ✓） | ✅ | ✅ L0 |
| IN-P5-03 | text-frame ×2 | 1000（`zoomInLeft`+`pulseing`1000 / `zoomInRight`+`pulseing`1500） | 静态 `<div className="text-frame" />` | 未实现 → 并入 IN-MECH-02 | **P1** |

**第 6 屏（page6）**

| # | 效果名 | 参考 data-time | 我方 delay | 差异 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| IN-P6-01 | 4 段祝福 | 0/1000/2000/3000（bounceInDown/Left/Right/Up，无 `animation-XXX` → 默认 1s） | 0/1/2/3s（dur 0.8） | 时间点对、时长 0.8 vs 默认 1s | **P2** |
| IN-P6-02 | 图标 | 参考 iconfont `&#xe636;`（红色电话图标）+ `#map-msg` 结构 | 我方 `📞` emoji | 图标实现不同（内容级） | **P2** |

#### 2.2.C 关键帧一致性（待逐一核对）

| # | 效果名 | 参考 | 我方 | 差异 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| IN-KF-01 | 入场关键帧集 | `animate.css@4.1.1`（3465 行全量） | `globals.css` 手写同名 keyframes（bounceIn*/fadeIn*/zoom*/rotateIn*/flipOutY/rollIn/lightSpeed*/swing/shake…） | 同名不等于同值，需**逐帧**核对（置信度高，但本轮未逐条比对数值 → 列为核对项） | **P1** |
| IN-KF-02 | 循环类 | `index.css` → `.flashing{fadeIn .7s ease 0s infinite alternate}`、`.pulseing{pulse .7s ease 0s infinite alternate}`、`.bounceing{bounce 1s…}` | `globals.css` → `flashing`/`pulse` keyframes | 需确认交替方向 `alternate`、时长 0.7s、频率一致 | **P2** |
| IN-KF-03 | 起始箭头 | `index.css` → `@keyframes start`（0%,30% opacity0+translateY10px；60% opacity1；100% opacity0+translateY-5px），`2s infinite ease-in-out` | `globals.css` → `startHint 2s infinite ease-in-out` | 名称不同、需核对关键帧数值 | **P2** |
| IN-KF-04 | `.inv-section .anim` 容器规则 | 参考 `.animated` 由 animate.css 定义 + `.js-animate` 二次类 | `globals.css` → `.inv-section .anim{opacity:0}` + `.is-active .anim{animation-name:var(--anim)}` | 机制不同；需确认**非 active 时元素是否隐藏**（参考用 `.hide{display:none}`）、避免元素在切屏前「露头」 | **P2** |

### 2.3 管理台交互动效差距表

> 原项目 ground truth：`admin/css/admin.css`（3417 行），缓动变量 `--ease: cubic-bezier(.22, 1, .36, 1)`。

| # | 效果名 | 原项目位置 + 常量 | 我方位置 | 差异描述 | 1:1 目标参数 | 优先级 |
| --- | --- | --- | --- | --- | --- | --- |
| AD-01 | 卡片入场 | `.card { animation: card-in .5s var(--ease) both }`；`@keyframes card-in{from{opacity:0;transform:translateY(14px) scale(.985)} to{opacity:1;transform:none}}` | 无对应 keyframes（`globals.css` 无 `card-in`） | **整类缺失**：面板卡片无淡入上浮 | 卡片 `.5s cubic-bezier(.22,1,.36,1) both` | **P1** |
| AD-02 | Tab 面板切换 | `.pane { animation: pane-in .28s var(--ease) }` | 无 | 切换 Tab 无过渡 | `pane-in .28s` | **P1** |
| AD-03 | 弹窗入场 | `.mask{animation:mask-in .2s}`；`.modal{animation:modal-in .26s}`（`modal-in`：`translateY(16px) scale(.98)`→none） | `admin/screen/Modal.tsx` 等无入场动画 | 弹窗即时出现、无上浮缩放 | `mask-in .2s` + `modal-in .26s`（translateY16px+scale.98） | **P1** |
| AD-04 | 吐司 | `@keyframes toast-in{translateY(-12px) scale(.97)→none}` `.24s`；`.toast.leaving{toast-out .2s}` | 无 | Toast 无进出场 | `toast-in .24s` / `toast-out .2s` | **P1** |
| AD-05 | 顶部横幅 | `.banner{animation: up-in .22s}`（`up-in`：`translateY(-10px)`→none） | 无 | 顶部提示无滑入 | `up-in .22s` | **P1** |
| AD-06 | 音乐均衡条 | `.pl-eq i{animation: plEq 1s infinite ease-in-out}`；`@keyframes plEq{50%{height:4px}}` | 无 | 播放态均衡器动画缺失 | `plEq 1s infinite`（50% 高 4px） | **P1** |
| AD-07 | 不确定进度 | `@keyframes mu-indeterminate 1.4s ease-in-out infinite` | 无 | 拉取中无循环进度 | `mu-indeterminate 1.4s` | **P1** |
| AD-08 | 照片条滑动 | `.photo-strip.slide-next{animation: ph-in-right .32s}`（`translateX(12%)+opacity.25`→none）；`slide-prev` 对称 | 无 | 照片切换无滑入 | `ph-in-right/left .32s`（±12% + opacity .25） | **P1** |
| AD-09 | 全站缓动 | `--ease: cubic-bezier(.22, 1, .36, 1)`（贯穿所有 transition） | Tailwind 默认 `cubic-bezier(.4,0,.2,1)` | 缓动曲线不同，交互「手感」偏硬 | 全站统一 `cubic-bezier(.22,1,.36,1)` | **P1** |
| AD-10 | 在线脉冲 | `.live{animation: livePulse 1.6s ease-in-out infinite}` | Tailwind `animate-pulse`（2s） | 时长 1.6 vs 2s、关键帧不同 | `livePulse 1.6s` | **P2** |
| AD-11 | 音乐卡脉冲 | `.mc-*{animation: mc-pulse 1.6s}`；`@keyframes mc-pulse{50%{opacity:.35}}` | 无 | — | `mc-pulse 1.6s` | **P2** |
| AD-12 | hover/active 位移 | `.stat:hover{translateY(-2px)}`、`.quick:hover{-3px}/:active{-1px}`、`.image-cell:hover img{scale1.05}`、`.tpl-option:hover{-2px}`、`.btn:active{translateY(1px)}` | Tailwind `hover:`/`active:`（少量） | 位移量与目标元素覆盖不全 | 补齐位移量（-2/-3/-1/1px、scale1.05） | **P2** |
| AD-13 | 开关旋钮 | `.toggle-knob{transition:transform .22s}`；`[aria-pressed=true] translateX(26px)` | 有 1 处 `transition-transform` | 时长/位移需对齐（26px、.22s） | `translateX(26px) .22s` | **P2** |
| AD-14 | 进度条 | `transition: width 1s linear`（多处） | 部分 `transition-all` | 线性 1s vs 通用过渡 | `width 1s linear` | **P2** |
| AD-15 | 过渡时长 | 参考 `.16s/.18s/.22s` 系列 | Tailwind `transition-colors` 默认 150ms | 时长系统性偏短 | 按元素对齐 .16/.18/.22s | **P2** |

> 我方管理台实现现状：`grep` 统计 `web/src/components/admin/**` 仅使用 Tailwind 工具类 `transition-colors`(120) / `transition-all`(5) / `animate-pulse`(5) / `animate-spin`(2) / `transition-transform`(1) / `transition-opacity`(1)；**没有任何参考项目的自定义 keyframes**。因此管理台的差距集中在「入场/反馈类动效」整体缺失（AD-01~08、AD-11），而非个别参数。

---

## 3. 大屏背景粒子专项

### 3.1 结论

- **原项目确有此能力**（`PRESETS = {stars, hearts, petals, bokeh, snow}` 六种 + `none`），**不存在「原项目无此效果」的取舍**。
- 原项目用 `tsparticles 2.6.0`（真实物理更新器 roll/wobble）；我方是**零依赖 canvas/CSS 近似**。差异在于 4 个非星预设**仅 24 个共用 CSS 粒子**，而参考分别为 48/48/32/120 且各有独立参数与底色。

### 3.2 逐预设参数对照（1:1 目标）

| 预设 | 数量(参考/我方) | 形状/字符 | 色板 | 方向/速度 | 尺寸 | 特殊更新器 | 底色 | 定级 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| stars | **140** / 300 | star | 12 色（一致） | bottom / speed 3 / angle 15° | 16 | roll horiz 5~15 + **darken/enlighten 30** + zIndex 景深 | #000 | P1 |
| hearts | **48** / 24 | ❤ Verdana | 4 红粉色 | **top** / 2~5 | 10~26 | **wobble(12,4)** + opacity 0.35~0.85 | #1f090f | P0 |
| petals | **48** / 24 | 🌸 | 4 粉白色 | bottom / 0.8~2.2 | 8~20 | **rotate 6~20** + **wobble(16,5)** + opacity 0.5~0.95 | #171019 | P0 |
| bokeh | **32** / 24 | circle | 4 暖色 | none / 0.15~0.55 | **24~150** | **opacity 呼吸动画(0.4~1.2)** | #14151f | P0 |
| snow | **120** / 24 | circle | 3 白蓝色 | bottom / 0.6~2.8 | **1.2~6** | **wobble(14,2~5)** + opacity 闪烁(0.3~0.9) | #0e1622 | P0 |

### 3.3 stars（StarBackground.tsx）专项

- 已对齐：12 色板、`size 16`、`speed 3`、`roll` 速度区间 5~15、下落 + 回收到顶（outModes=out）。
- 待对齐：`count 300→140`（SC-BG-01）、水平漂移系数去掉 `×0.2`（SC-BG-03）、补 `darken/enlighten=30` 亮度调制（SC-BG-02）、补 `zIndex` 景深联动（SC-BG-04）、限帧 30fps（SC-BG-05）。

### 3.4 4 预设（BackgroundFx.tsx）专项

- 现状：**一张 24 点确定性常量表**被 hearts/petals/bokeh/snow 复用，`span::before` 用 `bgfxFall` 关键帧（`translate3d(drift, 118vh,0) rotate(360deg)`）。
- 目标：四预设**各自独立**的粒子集（数量 48/48/32/120）、各自的字符/形状与色板、各自的方向与速度区间、wobble 摆动、rotate、opacity 动画、专属底色。
- 参考已有 `wobble`（左右摇）与 `opacity.animation`（呼吸/闪烁）两个**更新器**，我方 `bgfxFall` 只有单一「下落 + 旋转」——需要为四预设补：**上浮（hearts）/ 左右摇曳（wobble）/ 明暗呼吸（bokeh,snow）/ 自转（petals）**。

---

## 4. 邀请函 classic 时间轴专项

### 4.1 结论（分层）

| 层 | 状态 |
| --- | --- |
| **时间点（data-time）** | **大体对齐**：page2/page5/page6 时间点全对；page1/page3/page4 时间点多数对，仅 page1「准备右/好了吗左」偏早 300ms。 |
| **时长（animation-XXX）** | **系统性不符**：参考逐元素精确时长（500/600/800/1000/2000），我方用 0.5/0.6/0.8 近似，多处差一档（见 IN-P1-02/03/04/07、IN-P2-01、IN-P6-01）。 |
| **二次动画（data-sec）** | **整类缺失**（全站无 data-sec），是最大差距。 |
| **元素完整性** | page1 缺 7 项、page3 缺 3 项并错位、page4 缺 2 项。 |
| **打字机** | 节奏（递延）+ 光标闪烁不符。 |
| **关键帧数值** | 待逐条核对 animate.css。 |

### 4.2 需调整的常量清单（可直接施工）

**A. 元素补齐与错位修正**

| 屏 | 目标序列（参考 data-time） |
| --- | --- |
| page1 myzoomIn | 姨娘4500 姨夫4700 伯伯4900 婶婶5100 姑姑5300 **姑爷5500 侄儿5700 侄女5900** 兄弟6100 姐妹6300 **舅舅6500 舅妈6700 同事6900 同学7100** 好友7300（共 15） |
| page3 fadeInRight | 温柔5500 善良5700 聪明5900 美丽6100 可爱6300 **性感6500 贤惠6700 萝莉6900 御姐7100 女王7300**（共 10） |
| page4 fadeInRight | 英俊5500 潇洒5700 聪明5900 善良6100 诚恳6300 开朗6500 才华6700 **细心6900 勤劳7100** 总裁范7300（共 10） |

**B. 时长类对齐（参考 `.animation-XXX`）**

```
page1: 准备=500 准备R=500 好了吗L=500 这/是一个=500 甜蜜的=500 婚礼=500 邀请函=500
       各位=500 myzoomIn×15=500 诚挚=600 邀请=600 您=600 携家人=600 参加=500
page2: wedding.png=默认(1s) 婚礼物/邀/请/函=1000 radius-box=500 新娘/新郎=500 钻戒=800 邀请你=默认(1s) invitation=2000
page3: 她是=800 人见=500 人爱=500 花见花开=500 集=500 fadeInRight×10=500 于一身/的/新娘=800 新娘卡=800
page4: 他不仅=800 风趣=500 幽默=500 器宇轩昂=500 而且=500 fadeInRight×10=500 能做饭/会挣钱/新郎=800 新郎卡=800
page6: 4 段=默认(1s)
```

**C. 二次动画（data-sec / data-sectime）全量清单**

| 屏 | 元素 | sec | sectime |
| --- | --- | --- | --- |
| page1 | 准备 | zoomOut | 700 |
| page1 | 准备R | bounceOutUp | 500 |
| page1 | 好了吗L | bounceOutDown | 500 |
| page1 | 这/是一个 | rotateOutDownLeft | 500 |
| page1 | 甜蜜的 | zoomOutDown | 500 |
| page1 | 婚礼 | fadeOutUpBig | 500 |
| page1 | 邀请函 | fadeOutDownBig | 500 |
| page1 | 各位 | fadeOutUp | 500 |
| page1 | myzoomIn×15 | zoomOut | 3800/3600/3400/3200/3000/2800/2600/2400/2200/2000/1800/1600/1400/1200/1000/800（递减，参考 page1 各行） |
| page1 | 诚挚 | zoomOut | 1500 |
| page1 | 邀请 | zoomOut | 1000 |
| page1 | 您 | slideOutUp | 1100 |
| page1 | 携家人 | slideOutDown | 600 |
| page1 | 参加 | zoomOutDown | 600 |
| page2 | 钻戒 circle-box | shake | 800 |
| page3 | 她是 | zoomOut | 800 |
| page3 | 人见 | flipOutY | 1000 |
| page3 | 人爱 | flipOutY | 500 |
| page3 | 花见花开 | zoomOutDown | 500 |
| page3 | 集 | zoomOut | 3000 |
| page3 | fadeInRight×10 | zoomOut | 2600/2400/2200/2000/1800/1600/1400/1200/1000/800 |
| page3 | 于一身/的/新娘 | zoomOut | 1000 |
| page3 | 新娘卡底框 | flashing | 900 |
| page4 | 他不仅 | zoomOut | 800 |
| page4 | 风趣 | flipOutY | 1000 |
| page4 | 幽默 | flipOutY | 500 |
| page4 | 器宇轩昂 | zoomOutDown | 500 |
| page4 | 而且 | zoomOut | 3000 |
| page4 | fadeInRight×10 | zoomOut | 2600/2400/…/800 |
| page4 | 能做饭/会挣钱/新郎 | zoomOut | 1000 |
| page4 | 新郎卡底框 | pulseing | 900 |

> 注：myzoomIn / fadeInRight 的 sectime 为**递减**（越早出现停留越久，使整排「同起同落」收尾整齐），务必按上表逐项落地，不能一律同值。

**D. text-frame 动画清单**

| 屏 | text-frame | 入场 | 二次 |
| --- | --- | --- | --- |
| page1 | 框 A | rotateIn 500 | — |
| page1 | 框 B | rotateIn 1200 | pulseing 1200 |
| page3 | 框 A | bounceInUp 1000 | fadeOutUp 9000 |
| page3 | 框 B | bounceInDown 1000 | fadeOutDown 9000 |
| page4 | 框 A | lightSpeedIn 1000 | lightSpeedOut 7500 |
| page4 | 框 B | lightSpeedIn 2000 | lightSpeedOut 8000 |
| page5 | 框 A | zoomInLeft 1000 | pulseing 1000 |
| page5 | 框 B | zoomInRight 1000 | pulseing 1500 |

**E. 打字机（page0）**

```
speed=20（逐字），递延 setTimeout(speed*(index+1))
hasCur=true, curStr='_', curSpeed=100（光标 100ms 闪烁）
14s 自动 moveNext（__edit 下不翻）
占位符 {{weddingDate}} → brand.dateText
```

---

## 5. 管理台动效专项

### 5.1 结论

管理台差距**不是参数级微调，而是入场/反馈动效整类缺失**。参考 `admin.css` 有一套完整的关键帧体系（card-in / pane-in / modal-in / toast-in / toast-out / up-in / livePulse / plEq / mc-pulse / mu-indeterminate / ph-in-*），我方仅用 Tailwind 基础过渡（`transition-colors` 等）近似，且缓动曲线从 `cubic-bezier(.22,1,.36,1)` 变为 Tailwind 默认。

### 5.2 关键帧对照（1:1 目标）

| keyframes | 参考定义 | 应用 | 我方 |
| --- | --- | --- | --- |
| card-in | `0.5s`：`opacity0 + translateY14px + scale(.985)` → none | `.card` | ✗ 缺失 |
| pane-in | `.28s` | `.pane`（Tab） | ✗ 缺失 |
| modal-in | `.26s`：`translateY16px + scale(.98)` → none | `.modal` | ✗ 缺失 |
| mask-in | `.2s`：opacity0→1 | `.mask` | ✗ 缺失 |
| toast-in / toast-out | `.24s`（`translateY-12px+scale.97`）/`.2s`（`translateY-8px+scale.98`） | `.toast` | ✗ 缺失 |
| up-in | `.22s`：`translateY-10px`→none | `.banner` | ✗ 缺失 |
| livePulse | `1.6s ease-in-out infinite` | `.live` | △ animate-pulse(2s) |
| plEq | `1s infinite`：50%{height:4px} | `.pl-eq i` | ✗ 缺失 |
| mc-pulse | `1.6s`：50%{opacity:.35} | `.mc-*` | ✗ 缺失 |
| mu-indeterminate | `1.4s ease-in-out infinite` | 进度 | ✗ 缺失 |
| ph-in-right/left | `.32s`：`translateX(±12%)+opacity.25`→none | `.photo-strip` | ✗ 缺失 |

### 5.3 缓动与时长

- 全站缓动变量：`--ease: cubic-bezier(.22, 1, .36, 1)`。
- 过渡时长区段：`.14s / .15s / .16s / .18s / .22s / .25s / .3s`（按组件区分）。
- 我方：Tailwind 默认 150ms + `cubic-bezier(.4,0,.2,1)`。→ 全站统一缓动（AD-09）+ 按元素时长（AD-15）。

---

## 6. 实现任务列表

> 编号规则：`FX-SC-*`（大屏）、`FX-IN-*`（邀请函）、`FX-AD-*`（管理台）。
> 已在「依赖」标出可并行项；**总目标：零新增 npm 依赖**（见 §8）。

### 6.1 大屏特效（FX-SC）

| 任务 ID | 任务名 | 覆盖差距 | 关键文件 | 依赖 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| **FX-SC-1** | 星星参数对齐 | SC-BG-01/02/03/04/05 | `web/src/components/screen/StarBackground.tsx` | — | P1 |
| **FX-SC-2** | 四预设粒子重写 | SC-BG-06/07/08/09/10/11 | `web/src/components/screen/BackgroundFx.tsx` + `web/src/app/globals.css` | — | P0 |
| **FX-SC-3** | 视频全屏暂停粒子 | SC-BG-12 | `BackgroundFx.tsx` + `web/src/app/screen/page.tsx`(视频态) | FX-SC-1/2 | P1 |
| **FX-SC-4** | 照片模板补齐 | SC-IMG-01 | `web/src/app/globals.css`(tpl-*) + `web/src/types/models.ts` | — | P1 |
| **FX-SC-5** | 随机特效补齐 + 过渡对齐 | SC-IMG-02/03/04 | `web/src/components/screen/ImagesCarousel.tsx` + `globals.css`(fx-*) | — | P1 |

### 6.2 邀请函 classic（FX-IN）

| 任务 ID | 任务名 | 覆盖差距 | 关键文件 | 依赖 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| **FX-IN-1** | 二次动画引擎（data-sec） | IN-MECH-01 | `web/src/components/invitation/Anim.tsx` + `sections/Section1..5.tsx` | — | **P0** |
| **FX-IN-2** | text-frame 动画补齐 | IN-MECH-02 | `sections/Section1/3/4/5.tsx` + `globals.css` | FX-IN-1 | P1 |
| **FX-IN-3** | 逐屏元素补齐与时长对齐 | IN-P1-01~09、IN-P3-05、IN-P4-03、IN-P2/P6 时长、IN-MECH-03 | `sections/Section1/2/3/4/6.tsx` + `InvitationPager.tsx` | FX-IN-1 | P0/P1 |
| **FX-IN-4** | 打字机时序对齐 | IN-P0-01/02/03 | `web/src/components/invitation/Typewriter.tsx` + `sections/Section0.tsx` | — | P1 |
| **FX-IN-5** | 关键帧逐条核对与补齐 | IN-KF-01~04 | `web/src/app/globals.css` | FX-IN-1/2 | P1 |

### 6.3 管理台（FX-AD）

| 任务 ID | 任务名 | 覆盖差距 | 关键文件 | 依赖 | 优先级 |
| --- | --- | --- | --- | --- | --- |
| **FX-AD-1** | 卡片/面板入场 | AD-01/02 | `globals.css` + `web/src/components/admin/*Tab.tsx` + `AdminShell.tsx` | — | P1 |
| **FX-AD-2** | 弹窗/吐司/横幅入场 | AD-03/04/05 | `globals.css` + `admin/screen/Modal.tsx` + `ConfirmDialog.tsx` + `ListStates.tsx` | — | P1 |
| **FX-AD-3** | 状态类微动效 | AD-06/07/08/11 | `globals.css` + `admin/screen/MusicConsoleCard.tsx` + `VideoConsoleCard.tsx` + `StatusBand.tsx` | — | P1 |
| **FX-AD-4** | 全站缓动/时长统一 + 位移 | AD-09/10/12/13/14/15 | `globals.css` + `tailwind.config.ts`（新增 `transitionTimingFunction`） | — | P1/P2 |

---

## 7. 验证手段

> 目标：把「1:1」变成**可自动断言**的判据，覆盖 数值 / 时序 / 数量 三类，避免「肉眼看差不多」。

### 7.1 参数级静态核对（CI 友好）

| 手段 | 适用 | 做法 |
| --- | --- | --- |
| 常量表快照 | 粒子数量/色板/尺寸/时序 | 对 `StarBackground.tsx` / `BackgroundFx.tsx` 导出的常量（`STAR_COUNT`、各预设 `PARTICLES`）与 `sections/*` 的 `delay/dur` 做**快照测试**，与参考常量表逐项 diff |
| CSS keyframes 提取比对 | IN-KF-01 | 用 `postcss`/正则提取 `globals.css` 与参考 `animate.css`+`index.css` 的同名 `@keyframes`，逐帧数值 diff（`0%/60%/100%` 的 transform/opacity） |

### 7.2 运行时断言（headless CDP / Playwright）

| 场景 | 断言 |
| --- | --- |
| 大屏背景 | 打开 `/screen`，用 `document.querySelectorAll('.bgfx span').length` 断言粒子数（hearts=48、petals=48、bokeh=32、snow=120）；`getComputedStyle(canvas)` / `__SCREEN_BG__` 断言 stars 参数 |
| 邀请函逐屏 | 用 `?__edit=1&__goto=N` 直接定位到第 N 屏，`getComputedStyle(el).animationName/animationDuration/animationDelay` 断言每个元素的关键帧名/时长/延迟；元素数量断言（page1 myzoomIn=15、page3 fadeInRight=10、page4=10） |
| 二次动画 | 注入假时钟（Playwright `clock`）推进到 `data-time+sectime`，断言元素 `className` 含 `sec` 关键帧、已移除 `data-animate` |
| 打字机 | 断言第 n 字出现时间 ≈ `20×(n+1)`；光标 `animation-duration=100ms` |
| 管理台 | `getComputedStyle` 断言 `.card` 的 `animation-name=card-in`、时长 `.5s`；`.pane`/`.modal`/`.toast` 同理；全站 `--ease` 生效 |

### 7.3 视觉回归（截图对比）

| 手段 | 用法 |
| --- | --- |
| 帧序列截图 | 大屏：在 0s/1s/3s/6s 截屏对比 6 预设；邀请函：进入每屏后在 `data-time` 关键点各截 1 帧，与原 H5（手机壳 frame.html 内）同刻对比 |
| 差分阈值 | 用像素级 diff（如 `pixelmatch`）设阈值；**仅作辅助**——动画中间帧允许渲染时序抖动，以 §7.1/§7.2 的数值断言为准 |

### 7.4 回归红线（不得触碰）

- 后端 8899 / 前端 3000 **不得 kill**；
- 既有验收用例（`docs/05` §2.3、`docs/08` §6/§10.3 的回归红线）全绿；
- 不改业务逻辑、不动数据结构（本轮仅动「表现层」）；
- 邀请函 Q7「解析期同步加载」等既有硬约束保持不变。

---

## 8. 风险与待确认

### 8.1 风险

| # | 风险 | 说明 | 缓解 |
| --- | --- | --- | --- |
| R1 | **粒子库引入 vs 零依赖** | 真正 1:1 需 tsparticles 的 roll/wobble/opacity 更新器；零依赖需自绘 canvas + CSS 复刻这些更新器（工作量大、且 4K 性能需自证） | 见 §8.2 Q1；默认走零依赖，若拍板引库则单列依赖 |
| R2 | **animate.css 全量 1:1** | 邀请函参考用 animate.css 全量；我方手写同名 keyframes 存在「同名不同值」风险 | 优先**原样引入 animate.css 静态文件**（非 npm 运行时依赖，见 Q2），规避逐帧手抄 |
| R3 | **Swiper → CSS 3D 等价** | cube/flip/coverflow 的 Swiper 变换矩阵与 CSS keyframes 观感可能有差 | FX-SC-5 以「同刻截图 + 关键帧数值」收敛；必要时接受 L1 |
| R4 | **性能** | snow 120 + stars 140 + 4K 屏 + 视频同开 | 复刻参考的 30fps 限帧（SC-BG-05）+ 视频期暂停（SC-BG-12） |
| R5 | **时序 ±300ms 累积** | page1 myzoomIn 15 项、page3/4 fadeInRight 10 项错峰密集，逐项手抄易错 | 用「参考常量表 → 代码表」机器派生 + §7.2 断言 |
| R6 | **管理台动效「整类补」回归** | 补入场动画可能影响既有视觉基线 | 动效仅作用于入场/反馈，不改布局尺寸；截图回归 |
| R7 | **hydraion/SSR 抖动** | 背景粒子若改随机将触发 SSR/CSR 不一致 | 维持确定性常量表（我方已如此）或改 `useEffect` 内生成 |

### 8.2 待确认（Q）

| # | 问题 | 建议（供主理人拍板） |
| --- | --- | --- |
| **Q1** | **是否引入 tsparticles？** 原项目大屏依赖 `tsparticles@2.6.0`+`vue3-particles`。1:1 引入会新增 npm 依赖；零依赖需自绘 4 预设 + wobble/roll/opacity 动画。 | **建议坚持零依赖**：`stars` 用 canvas 自绘（已具备）、4 预设用 CSS 粒子但**按参考数量(48/48/32/120)+专属参数**重写。若主理人认为 4 预设保真度必须 100%，再单列 `tsparticles` 依赖另行裁决。 |
| **Q2** | **animate.css 能否作为静态资源引入？** 参考 `animate.css@4.1.1` 是随页面分发的**静态 CSS 文件**（非运行时 npm 依赖）。 | **建议允许**：把同一份 `animate.css` 放入 `web/public`（或作为 `.css` 直接 import），获得逐帧 1:1；这不违反「零新增 npm 依赖」。请确认。 |
| **Q3** | **管理台动效范围** | 参考 `admin.css` 关键帧较多，是否有「必做子集」优先？建议 P1（AD-01~08、AD-11）全做，P2 微调随行。 |
| **Q4** | **page6 地图图标** | 参考用 iconfont `&#xe636;`（红色电话），我方用 `📞` emoji。是否需引入 iconfont 字体（静态资源）？建议保留 emoji（内容级、非「特效」）。 |
| **Q5** | **`.start` 起始箭头位置** | 参考 `left:34%; top:95%`（fixed），我方 `.inv-start-hint` 为自适应底部。是否需要像素级对齐？ |
| **Q6** | **页面配色模板** | 参考 `body[data-template]` 驱动配色（`invite-runtime.js`）。本轮测绘未展开配色模板的动效影响，若「1:1」含配色需另立测绘项。 |
| **Q7** | **`prefers-reduced-motion`** | 是否需要对无障碍降级（关闭动画）？参考项目未处理。建议本阶段不引入（保持 1:1）。 |

---

## 附录 A · 关键参考文件清单（ground truth）

| 处 | 文件 | 用途 |
| --- | --- | --- |
| 大屏 | `frontend/screen/package.json` | 确认 tsparticles 2.6.0 / vue3-particles / swiper 7.4.1 |
| 大屏 | `frontend/screen/src/annimationJS/star.ts` | stars 参数 |
| 大屏 | `frontend/screen/src/components/Background.vue` | 6 预设参数 + videoPauseEffect |
| 大屏 | `frontend/screen/src/components/Images.vue` | 9 模板 + 11 特效 + transitionMs |
| 邀请函 | `frontend/invite/index.html` | 逐屏 data-time/data-sec + 打字机 options |
| 邀请函 | `frontend/invite/public/js/type.js` | 打字机递延 + 光标 |
| 邀请函 | `frontend/invite/public/css/index.css` | `.animation-XXX` + `.flashing/.pulseing` |
| 邀请函 | `frontend/invite/public/css/animate.css` | 关键帧全量 |
| 管理台 | `frontend/admin/css/admin.css` | card-in/pane-in/modal-in/… + `--ease` |

## 附录 B · 我方实现清单

| 处 | 文件 |
| --- | --- |
| 大屏背景 | `web/src/components/screen/StarBackground.tsx`、`BackgroundFx.tsx` |
| 大屏照片 | `web/src/components/screen/ImagesCarousel.tsx` + `web/src/app/globals.css`（`tpl-*`/`fx-*`/`car*`） |
| 邀请函 | `web/src/components/invitation/Anim.tsx`、`Typewriter.tsx`、`InvitationPager.tsx`、`sections/Section0..6.tsx` |
| 邀请函样式 | `web/src/app/globals.css`（`.inv-*` + 40+ keyframes） |
| 管理台 | `web/src/components/admin/**`（含 `admin/screen/**`）+ Tailwind 工具类 |

---

## 2026-11-09 · 第 2 屏「文字重叠」复盘（`swing` 的 opacity:1 陷阱）

现场：邀请函第 2 屏一进去（0.7s，还没到 3s）就已经有「❤️甜蜜的❤️ / 婚礼 / 邀请函」三行红字叠在一起，
和 0.5s 入场的「准备」压成一团。

| # | 根因 | 为什么会这样 | 修法 |
| --- | --- | --- | --- |
| ① | `@keyframes swing` 的 0% 就写了 `opacity: 1` | 它主要给 `data-sec="shake"` 用（元素那时本来就在显示，必须不透明）。而入场元素带 `animation-fill-mode: both` ⇒ **delay 期间按 0% 帧渲染** ⇒ delay 3s/3.5s 的三个元素从头就在屏幕上 | 新增入场版 `@keyframes swingIn`（0% 改 `opacity: 0`，摆动轨迹不变），第 2 屏三处改用 `swingIn`；`swing` 原样保留给 `data-sec="shake"` |
| ② | 左右那对「准备 / 好了吗」入场方向写反 | 左边的用 `bounceInRight`、右边的用 `bounceInLeft` ⇒ 两句都斜穿整屏，1.85s 在正中相遇（各 48% 交叠） | 改成各从自己那侧进场（左 `bounceInLeft` / 右 `bounceInRight`） |
| ③ | 「❤️甜蜜的❤️」退场 `zoomOutDown` | 它是「边缩边往下掉 2000px」，从 20% 一路掉穿 30% 的「婚礼」——实测 3.95s 两行压在一起（旧字还剩 0.89 不透明度） | 退场改 `zoomOut`（原地缩小淡出），无穿行 |

**通用规则**：`animation-fill-mode: both` 下，**任何 `delay` 都会先把 0% 帧画出来**。
所以「入场关键帧」的 0% 必须 `opacity: 0`；0% 写死 `opacity: 1` 的关键帧只能用于
「退场 / 待机 / 循环」这类元素本来就该可见的场合。同一个名字两头都要用时，拆成两条。

**验收**：`web/scripts/verify-invite-classic-sequence.mjs`（8 项）。核心是页面内每 110ms 采一次
「所有可见文本的**文字自身盒**（Range，而非块级 100% 宽）」两两算交叠 —— 用块级盒会把整行都算成
占位，隔着 84px 的两行也会被误判重叠。最后一项是**反证**：把 `swingIn` 的 0% 注入回 `opacity: 1`，
断言必须重新报出重叠（实测 865ms 就报「准备 × 邀请函 90%」），否则说明断言本身是假绿。
另附探针 `web/scripts/probe-classic-overlap.mjs`（可指定屏号，逐帧打印重叠明细）。

---

## 2026-11-09（续）· 第 3 屏「钻石不在圆中间」+ 经典主题「图片不显示」

### ① 钻石偏心：`line-height` 撑行框 + 内联图片

`.circle-box`（40×40、`border-box`，内容区 36×36）上写了 `line-height: 44px` + `text-align: center`，
图片是内联元素、`vertical-align: middle` ⇒ 它按**行框中线**摆放，而行框（44px）比内容盒高 8px。
实测偏移：**上 7.1px、左 3.8px**（左右偏移来自行内盒与 `text-align` 的亚像素舍入叠加）。

改法：`display: flex; align-items: center; justify-content: center;`，删掉 `line-height`；
`img` 同时约束 `max-width` / `max-height`（只写 `max-width` 时竖图会顶出圆）。
改后偏移 **dx=0 / dy=-0.01px**。

### ② 经典主题照片「手机上看不到」：SSR 与客户端算出两串不同的地址

`mediaUrl()` 早先是 `${API_BASE_URL}${url}`：

- **服务端**（无 `window`）`toViewerHost()` 原样返回 ⇒ SSR 的 HTML 里是 `http://localhost:8899/image/raw/9106`；
- **客户端**水合时改写成 `http://<当前主机>:3000/...`；
- React 水合**不修正属性**；随后 `setConfig(真实配置)` 的重渲染又和「水合时的虚拟 DOM」
  （已经是新地址）比较，判定「没变」⇒ **真实 DOM 永远停在 `localhost:8899`**。

症状因此非常迷惑：本机（localhost / 127.0.0.1）一切正常，**手机/别的电脑打开全部裂图**
（`localhost` 指的是设备自己）。静态模板没这问题——它们的 `invite-runtime.js` 一直产出相对路径。

改法：`mediaUrl()` 只返回站内**路径**（`/image/raw/9106`），同源请求交给 `next.config.mjs`
的 rewrites 转发。SSR 与客户端产出的字符串完全一致，水合没有分歧；局域网 / HTTPS 反代 /
自定义域名三种场景都不再关心后端端口。

★ 排查这类问题的正确入口是 **SSR 直出的 HTML**：`curl` 一下看里面写的是什么地址，
比在浏览器里看 DOM 快得多（DOM 可能已经被水合「冻」在错误值上）。

### ③ 顺带补齐：classic 不认 `__draft`（管理台预览选完照片不更新）

管理台「照片」页签每改一张就重载预览 iframe，把未保存的槽位以 `?__draft=[{n,url}]` 传进去；
静态模板的 `invite-runtime.js` 一直在读，**classic（React 版）此前没读** ⇒
「照片选好了，右边预览还是旧图」，看着就是「这个主题的图片不显示」。

现在 `InviteConfigContext` 在**挂载后**解析 `__draft`（不在渲染期读，避免 SSR/CSR 产出不同），
按「槽位精确匹配 → 已填槽位循环 → 显式空草稿即空」的规则替换照片，与静态模板一致。

验证：`web/scripts/verify-invite-classic-fixes.mjs`（14 项：静态写法 / SSR HTML 无 `localhost:8899`
/ 钻石偏移 < 1.5px / 逐屏照片全同源加载 / 全程 0 次 8899 请求 / `__draft` 真的替换照片）。
