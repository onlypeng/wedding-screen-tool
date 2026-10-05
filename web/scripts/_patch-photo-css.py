"""把 globals.css 里「照片墙」整段（1824-2147 行）替换成三层合成的新实现。

只做一次行区间替换，替换完打印首尾行以便核对。
"""
import io, sys

PATH = r"C:\Users\yuanlupeng\WorkBuddy\Worktrees\WeddingShow\master-545916e7\web\src\app\globals.css"
START = 1824  # 1-based，含
END = 2147    # 1-based，含

NEW = r'''/* ============================================================
   大屏 · 照片墙（PORT-SC-2）—— 三层合成
   ------------------------------------------------------------
   ① 舞台留白  --stage-pad（挂在 .screen-carousel 上，铺底层与照片层共用）
        屏幕四周让出的一圈，动态背景在这一圈里可见。
   ② 铺底层    .carousel-bed（与 slides 平级）
        独立于照片层：只做「上一张 → 当前张」的交叉淡入淡出，
        绝不参与切换动画（立方体翻转 / 滑入时铺底不再跟着一起动）；
        而且是半透明的（--bed-o），动态背景能从铺底里透出来。
   ③ 照片层    .carousel-slide → .carousel-card（相框）→ img
        切换动画只作用在这一层；模板的卡片底色 / 装饰属于「相框」，跟着照片走。
   ------------------------------------------------------------
   为什么拆成三层：老结构里铺底是 slide 的子元素、模板底色也挂在整屏，
   两者互相盖 —— 杂志的米白纸被铺底吃掉、动态背景被铺底吃掉；而且动画
   作用在 slide 上时整块铺底跟着一起翻、一起滑、一起缩放。现在每层各管
   一段可见范围：舞台留白 → 背景；卡片 → 模板；照片框 → 铺底。
   ------------------------------------------------------------
   硬约束：**照片永不裁切**。完整显示族前景一律 object-fit: contain；
   铺满族（crop / face）是显式选择，会裁边。
   ============================================================ */

/* 设计单位别名：模板的圆角 / 边框 / 投影都按它走，跟着屏幕缩放 */
.screen-carousel {
  --uu: var(--u, 19.2px);
}

.screen-carousel .carousel-slide {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  /* 舞台留白：动态背景在这一圈里可见。装饰模板统一 6vh 8vw ——
     照片可用的框一致，换模板时照片不会忽大忽小（full / kenburns 另有定义）。 */
  padding: var(--stage-pad, 6vh 8vw);
  overflow: hidden;
  opacity: 0;
  z-index: 1;
  transform-style: preserve-3d;
  backface-visibility: hidden;
  /* 时长由后台「过渡时长」驱动（--carousel-ms），不再写死 0.8s */
  transition: opacity var(--carousel-ms, 900ms) ease;
}

.screen-carousel .carousel-slide.active {
  opacity: 1;
  z-index: 3;
}

/* 刚被换下的那张：整段保持不透明、播配对出场动画，末帧才归零。
   少了 opacity:1 这条，它在入场动画期间就已经是 0 了 —— 画面会先黑一下再出图。 */
.carousel-slide.leaving {
  opacity: 1;
  z-index: 2;
  animation: lvHold var(--carousel-ms, 900ms) linear both;
}

/* ---------- 独立铺底层 ----------
   与照片层平级：只有 opacity 过渡，没有任何 transform —— 切换动画再花哨，
   铺底也只做柔和的交叉淡变（以前它跟着 slide 一起翻 / 滑，看着像整块背景在动）。 */
.carousel-bed {
  position: absolute;
  /* 与照片层共用 --stage-pad，保证铺底与卡片严格对齐 */
  inset: var(--stage-pad, 6vh 8vw);
  z-index: 1;
  overflow: hidden;
  border-radius: var(--card-radius, 0);
  pointer-events: none;
}

.carousel-bed-item {
  position: absolute;
  inset: 0;
}

.carousel-bed-item.is-in {
  animation: bedIn var(--carousel-ms, 900ms) ease both;
}

.carousel-bed-item.is-out {
  animation: bedOut var(--carousel-ms, 900ms) ease both;
}

@keyframes bedIn {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@keyframes bedOut {
  from {
    opacity: 1;
  }
  to {
    opacity: 0;
  }
}

/* ---------- 卡片（相框）：模板底色 / 圆角 / 投影 / 装饰 ----------
   模板只给这几个变量赋值，渲染逻辑统一写在这里 —— 加一个模板不用再复制
   五条属性，也不会出现「某个模板忘了投影」这类不一致。 */
.carousel-card {
  position: relative;
  z-index: 3;
  flex: 1 1 auto;
  align-self: stretch;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  padding: var(--card-pad, 0);
  background: var(--card-bg, none);
  border-radius: var(--card-radius, 0);
  box-shadow: var(--card-shadow, none);
}

/* ---------- 照片本体 ----------
   两类填充：
     · 完整显示族（blur / contain / gradient / mirror / tiled / solid）
       前景一律 contain，一个像素都不切；
     · 铺满族（crop / face）object-fit: cover，会裁边。
   face 的焦点由前端 {@link smartFocus} 检测得出（--focus-x/--focus-y），
   检测不到（跨域读不了像素 / 没检出人脸）就落到正中的 50%。 */
.carousel-img {
  position: relative;
  z-index: 3;
  display: block;
  max-width: 100%;
  max-height: 100%;
  width: auto;
  height: auto;
  /* 关键：contain 而不是 cover —— 完整显示，绝不裁切 */
  object-fit: contain;
  /* 统一的「浮起」投影：让照片从铺底 / 动态背景里分离出来（模板可覆盖） */
  box-shadow: var(--img-shadow, 0 26px 80px rgba(0, 0, 0, 0.55));
}

.carousel-img.fill-blur,
.carousel-img.fill-contain,
.carousel-img.fill-gradient,
.carousel-img.fill-mirror,
.carousel-img.fill-tiled,
.carousel-img.fill-solid {
  object-fit: contain;
}

/* 铺满裁切：元素撑满容器，object-fit: cover 生效（否则元素自身等于图片比例，cover 无从发挥） */
.carousel-img.fill-crop,
.carousel-img.fill-face {
  width: 100%;
  height: 100%;
  max-width: 100%;
  max-height: 100%;
  object-fit: cover;
}

/* 智能聚焦：裁切窗口按检测到的人脸中心偏移（百分比），没人脸就是正中 */
.carousel-img.fill-face {
  object-position: var(--focus-x, 50%) var(--focus-y, 50%);
}

/* ---------- 铺底（都在独立铺底层里，只填空、不抢戏）----------
   --bed-o = 铺底不透明度。**刻意小于 1**：铺底是「氛围色」而不是第二张照片，
   下面的动态背景能从铺底里透出来，两者不再是你死我活的关系。 */
.carousel-bg {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  /* 放大一点再模糊：否则 blur 会在四周采样到透明，出现灰边 */
  transform: scale(1.2);
  /* 模糊更狠 + 压暗：铺底只留色彩氛围，看不出原图细节 */
  filter: blur(78px) saturate(1.15) brightness(0.44) contrast(1.05);
  opacity: var(--bed-o, 0.6);
  pointer-events: none;
}

/* 镜像铺底：同一张图上下翻转 + 放大模糊，像播放器的「反射底」 */
.carousel-bg--mirror {
  transform: scale(1.32) scaleY(-1);
  filter: blur(62px) saturate(1.2) brightness(0.46);
  opacity: var(--bed-o, 0.54);
}

/* 主色渐变铺底 / 纯色铺底：颜色由前端从照片算出（--fill-c1/--fill-c2） */
.carousel-grad {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(155deg, var(--fill-c1, #232a3d) 0%, var(--fill-c2, #0a0d16) 100%);
  opacity: var(--bed-o, 0.78);
}

.carousel-grad--solid {
  background: var(--fill-c1, #0f1118);
  opacity: var(--bed-o, 0.9);
}

/* 平铺铺底：把同一张图缩小平铺成马赛克背景（用 div 的 background-repeat，img 做不到重复） */
.carousel-tile {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background-repeat: repeat;
  background-position: center;
  background-size: 17% auto;
  filter: blur(3px) saturate(1.2) brightness(0.42);
  opacity: var(--bed-o, 0.5);
}

/* 铺底之上的柔和暗角：压住四周、把视线收进照片（铺底越亮越需要它） */
.carousel-veil {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: radial-gradient(ellipse at 50% 50%, rgba(0, 0, 0, 0.06) 0%, rgba(0, 0, 0, 0.42) 82%);
}

/* ---------- 12 模板 ----------
   基础 4：full / frame / polaroid / kenburns
   装饰 8：film / magazine / shadow / gold / neon / vintage（不裁切）
          + heart / circle（形状蒙版，按装饰意图裁掉四角）
   每个模板只写「舞台留白 + 卡片变量 + 照片样式」三段，其余交给上面的统一样式。 */

/* —— 基础 ①全屏：不留白，铺底铺满整屏（但仍是半透明的） —— */
.tpl-full {
  --stage-pad: 0;
}
.tpl-full .carousel-img {
  /* 照片常贴到屏幕边，投影会被裁掉一圈亮边，索性不加 */
  --img-shadow: none;
}

/* —— 基础 ②相框（白边 + 柔和暗托） —— */
.tpl-frame {
  --stage-pad: 6vh 8vw;
  --card-radius: calc(1.6 * var(--uu));
  --card-bg: radial-gradient(
    ellipse 120% 100% at 50% 44%,
    rgba(0, 0, 0, 0.5) 0%,
    rgba(0, 0, 0, 0.12) 62%,
    rgba(0, 0, 0, 0) 100%
  );
}
.tpl-frame .carousel-img {
  border: calc(0.625 * var(--uu)) solid #fff;
  border-radius: calc(0.8333 * var(--uu));
  box-sizing: border-box;
  --img-shadow: 0 26px 70px rgba(0, 0, 0, 0.5);
}

/* —— 基础 ③拍立得（白相纸 + 歪一点） —— */
.tpl-polaroid {
  --stage-pad: 6vh 8vw;
  --card-bg: radial-gradient(
    ellipse 120% 100% at 50% 46%,
    rgba(0, 0, 0, 0.42) 0%,
    rgba(0, 0, 0, 0.1) 62%,
    rgba(0, 0, 0, 0) 100%
  );
}
.tpl-polaroid .carousel-img {
  padding: calc(0.8333 * var(--uu)) calc(0.8333 * var(--uu)) calc(3.3333 * var(--uu));
  background: #fff;
  border-radius: calc(0.2083 * var(--uu));
  transform: rotate(-1.6deg);
  box-sizing: border-box;
  --img-shadow: 0 22px 60px rgba(0, 0, 0, 0.45);
}

/* —— 基础 ④缓慢推近 —— */
.tpl-kenburns {
  --stage-pad: 2.5vh 2.5vw;
  --card-radius: calc(0.6 * var(--uu));
  --card-shadow: 0 30px 90px rgba(0, 0, 0, 0.6);
}
/* scale 只在 [0.94, 1] 之间走 —— 超过 1 就会把照片边缘切掉，与「永不裁切」冲突。
   时长由停留时长驱动（--kb-ms），奇偶张反向。 */
.tpl-kenburns .carousel-slide.active .carousel-img {
  animation: kenburnsIn var(--kb-ms, 12s) ease-out both;
}
.tpl-kenburns .carousel-slide.kb-out.active .carousel-img {
  animation-name: kenburnsOut;
}
@keyframes kenburnsIn {
  from {
    transform: scale(0.94);
  }
  to {
    transform: scale(1);
  }
}
@keyframes kenburnsOut {
  from {
    transform: scale(1);
  }
  to {
    transform: scale(0.94);
  }
}

/* —— 装饰 ①胶片：黑卡片当片基，上下两条齿孔落在片基留白里（不压画面） —— */
.tpl-film {
  --stage-pad: 1vh 5vw;
  --card-pad: 5vh 3vw;
  --card-bg: #0b0b0f;
  --card-radius: calc(1.4 * var(--uu));
  --card-shadow: 0 34px 90px rgba(0, 0, 0, 0.7);
}
.tpl-film .carousel-card::before,
.tpl-film .carousel-card::after {
  content: '';
  position: absolute;
  left: 3vw;
  right: 3vw;
  height: 2.4vh;
  border-radius: calc(0.3 * var(--uu));
  /* 齿孔：等距白色小方块横排（用 rgba(255,255,255,0) 收尾，免得渐变插出灰边） */
  background-image: repeating-linear-gradient(
    to right,
    #e8e8ec 0 calc(0.78 * var(--uu)),
    rgba(255, 255, 255, 0) calc(0.78 * var(--uu)) calc(1.82 * var(--uu))
  );
  opacity: 0.92;
}
.tpl-film .carousel-card::before {
  top: 1.2vh;
}
.tpl-film .carousel-card::after {
  bottom: 1.2vh;
}
.tpl-film .carousel-img {
  border: calc(0.26 * var(--uu)) solid #1a1a20;
  --img-shadow: 0 12px 46px rgba(0, 0, 0, 0.65);
}

/* —— 装饰 ②杂志：米白纸卡片，底部一条金色分隔线 —— */
.tpl-magazine {
  --stage-pad: 4vh 5vw;
  --card-pad: 0 3vw 4vh;
  --card-bg: #f5f2ea;
  --card-radius: calc(0.5 * var(--uu));
  --card-shadow: 0 34px 88px rgba(0, 0, 0, 0.55);
}
.tpl-magazine .carousel-img {
  --img-shadow: 0 22px 58px rgba(40, 30, 12, 0.3);
}
.tpl-magazine .carousel-card::after {
  content: '';
  position: absolute;
  left: 3vw;
  right: 3vw;
  bottom: 1.5vh;
  height: calc(0.16 * var(--uu));
  border-radius: 999px;
  background: linear-gradient(90deg, #b08d57 0%, rgba(176, 141, 87, 0) 100%);
}

/* —— 装饰 ③悬浮投影（无边框，圆角 + 大投影） —— */
.tpl-shadow {
  --stage-pad: 6vh 8vw;
}
.tpl-shadow .carousel-img {
  border-radius: calc(1.04 * var(--uu));
  --img-shadow: 0 42px 96px rgba(0, 0, 0, 0.55), 0 10px 26px rgba(0, 0, 0, 0.35);
}

/* —— 装饰 ④金色画框（深金卡片 + 双层金框） —— */
.tpl-gold {
  --stage-pad: 6vh 8vw;
  --card-radius: calc(0.8 * var(--uu));
  /* 卡片底色向外淡出：边缘透出动态背景，不再是一整块死板的深色 */
  --card-bg: radial-gradient(
    ellipse 100% 90% at 50% 42%,
    #3d2e15 0%,
    #1d1509 60%,
    rgba(18, 12, 6, 0.5) 100%
  );
  --card-shadow: 0 0 70px rgba(217, 178, 94, 0.22), 0 30px 80px rgba(0, 0, 0, 0.65);
}
.tpl-gold .carousel-img {
  border: calc(0.42 * var(--uu)) solid #d9b25e;
  outline: calc(0.16 * var(--uu)) solid rgba(217, 178, 94, 0.45);
  outline-offset: calc(0.4 * var(--uu));
  border-radius: calc(0.21 * var(--uu));
  --img-shadow: 0 0 60px rgba(217, 178, 94, 0.32), 0 26px 62px rgba(0, 0, 0, 0.6);
}

/* —— 装饰 ⑤霓虹发光（紫底卡片 + 粉青描边） —— */
.tpl-neon {
  --stage-pad: 6vh 8vw;
  --card-radius: calc(1.2 * var(--uu));
  --card-bg: radial-gradient(
    circle at 50% 50%,
    rgba(26, 16, 48, 0.96) 0%,
    rgba(5, 3, 12, 0.85) 60%,
    rgba(5, 3, 12, 0.5) 100%
  );
  --card-shadow: 0 0 90px rgba(168, 85, 247, 0.18), 0 30px 80px rgba(0, 0, 0, 0.6);
}
.tpl-neon .carousel-img {
  border-radius: calc(0.62 * var(--uu));
  border: calc(0.16 * var(--uu)) solid rgba(255, 255, 255, 0.86);
  --img-shadow:
    0 0 calc(1.1 * var(--uu)) rgba(236, 72, 153, 0.9),
    0 0 calc(2.3 * var(--uu)) rgba(56, 189, 248, 0.75),
    0 0 calc(3.4 * var(--uu)) rgba(168, 85, 247, 0.55);
}

/* —— 装饰 ⑥复古（暖白卡片 + 棕褐色调 + 暗角） —— */
.tpl-vintage {
  --stage-pad: 6vh 8vw;
  --card-radius: calc(0.4 * var(--uu));
  --card-bg: #ece1cd;
  --card-shadow: 0 34px 88px rgba(0, 0, 0, 0.5);
}
.tpl-vintage .carousel-img {
  border: calc(0.83 * var(--uu)) solid #fffdf7;
  filter: sepia(0.34) contrast(1.05) saturate(0.92) brightness(1.02);
  --img-shadow: 0 18px 46px rgba(90, 60, 20, 0.38);
}
/* 暗角只压在卡片内（以前挂在整屏上，连背景一起压暗了） */
.tpl-vintage .carousel-card::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 4;
  pointer-events: none;
  border-radius: inherit;
  background: radial-gradient(ellipse at 50% 45%, rgba(0, 0, 0, 0) 52%, rgba(70, 45, 15, 0.4) 100%);
}

/* —— 装饰 ⑦爱心（形状蒙版，四角按装饰意图裁掉） ——
   卡片底色做成向外淡出的玫瑰光晕：既托住心形，又不挡住动态背景。 */
.tpl-heart {
  --stage-pad: 6vh 8vw;
  --card-bg: radial-gradient(
    circle at 50% 46%,
    rgba(84, 14, 34, 0.9) 0%,
    rgba(60, 12, 27, 0.42) 48%,
    rgba(60, 12, 27, 0) 78%
  );
}
.tpl-heart .carousel-img {
  -webkit-mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='%23ffffff' d='M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z'/%3E%3C/svg%3E");
  mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath fill='%23ffffff' d='M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z'/%3E%3C/svg%3E");
  -webkit-mask-repeat: no-repeat;
  mask-repeat: no-repeat;
  -webkit-mask-position: center;
  mask-position: center;
  -webkit-mask-size: contain;
  mask-size: contain;
  /* 蒙版下 box-shadow 会被一起裁成怪形状，改用 drop-shadow 投影 */
  --img-shadow: none;
  filter: drop-shadow(0 22px 48px rgba(0, 0, 0, 0.55));
}

/* —— 装饰 ⑧圆形（形状蒙版 + 白色柔光） —— */
.tpl-circle {
  --stage-pad: 6vh 8vw;
  --card-bg: radial-gradient(
    circle at 50% 46%,
    rgba(27, 35, 64, 0.9) 0%,
    rgba(7, 10, 22, 0.42) 48%,
    rgba(7, 10, 22, 0) 78%
  );
}
.tpl-circle .carousel-img {
  -webkit-mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Ccircle cx='12' cy='12' r='11' fill='%23ffffff'/%3E%3C/svg%3E");
  mask-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Ccircle cx='12' cy='12' r='11' fill='%23ffffff'/%3E%3C/svg%3E");
  -webkit-mask-repeat: no-repeat;
  mask-repeat: no-repeat;
  -webkit-mask-position: center;
  mask-position: center;
  -webkit-mask-size: contain;
  mask-size: contain;
  --img-shadow: none;
  filter: drop-shadow(0 0 calc(1.6 * var(--uu)) rgba(255, 255, 255, 0.35))
    drop-shadow(0 26px 50px rgba(0, 0, 0, 0.6));
}'''

with io.open(PATH, "r", encoding="utf-8") as f:
    lines = f.readlines()

print("首行(1824):", lines[START - 1].rstrip())
print("末行(2147):", lines[END - 1].rstrip())

out = lines[: START - 1] + [NEW + "\n"] + lines[END:]
with io.open(PATH, "w", encoding="utf-8") as f:
    f.writelines(out)
print("已替换 %d 行 → %d 行" % (END - START + 1, len(NEW.splitlines())))
