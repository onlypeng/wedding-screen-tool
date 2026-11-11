'use client';

/**
 * 视频缩略图 —— 画面是视频的**首帧快照**，页面上不留任何可播放的 `<video>`。
 *
 * <p>用于：媒体库视频网格、大屏控制「视频库」列表。两处都只该看到一张静态图；
 * 播放是另一个显式动作（点开预览 / 让大屏播）。
 *
 * <h3>★ 为什么不是「渲染一个 video，再想办法别让它播」（2026-11-08 第三轮）</h3>
 * 前两轮是「`<video>` 放在页面里 + `#t=` 取帧 / seek 取帧 + `onPlay` 里 `pause()`」，
 * 普通浏览器没问题，但**鸿蒙浏览器（ArkWeb）拦不住**：
 * <ul>
 *   <li>ArkWeb 的媒体策略默认允许无手势起播，muted + playsInline + 在视口内就可能自己播；</li>
 *   <li>`pause()` 未必停得住，一旦播起来还会带出**系统播放器浮窗**，把页面上的操作面板
 *       一起盖住（现场反馈「还会自动播放，并且操作窗也被屏蔽了」）；</li>
 *   <li>为兜底加的 `disablePictureInPicture` / `disableRemotePlayback` 又会把系统播放器
 *       小窗关掉 —— 在这个平台上，「拦自动播」和「能用播放器」天然对立。</li>
 * </ul>
 * 结论：**只要元素还在文档里、还有 src，就有风险**。所以改成「拍一张图，然后把视频销毁」：
 * <ol>
 *   <li>临时造一个**离屏**（`position:fixed;left:-10000px` + `opacity:0`）的 `<video>`，
 *       连容器一起 append 到 body —— 不可见、不参与命中测试；</li>
 *   <li>`loadedmetadata` 后 seek 到 0.1s（`#t=` 是「从这秒开始**播**」的媒体片段语义，绝不用）；</li>
 *   <li>`loadeddata` / `seeked` / `canplay` 时 `drawImage` 到 canvas，`toDataURL('image/jpeg')` 出图；</li>
 *   <li>**立刻 `pause()` + 摘 src + `load()` + 移除容器**，React 只渲染 `<img>`。</li>
 * </ol>
 * 页面上自始至终没有可播的视频元素 ⇒ 任何浏览器策略都无从下手（自动播、浮窗、控件屏蔽一并消失），
 * 首帧依然是真的那一帧。
 *
 * <p>三条工程上的注意（都是实测踩出来的）：
 * <ul>
 *   <li><b>`videoWidth === 0` 立即判失败</b>：音频文件（媒体库切页签时列表会短暂混入）与
 *       无解码器的编码（实测库里两段 HEVC 片）永远拿不到画面，等超时只会白占 8 秒队列；</li>
 *   <li><b>取帧限流（并发 2）</b>：一进媒体库二三十段视频同时拉元数据会把带宽打满；</li>
 *   <li><b>结果进模块级缓存</b>：开发模式 StrictMode 会把 effect 跑两遍、切页签也会重挂，
 *       缓存让同一段视频只拍一次。</li>
 * </ul>
 * 失败就显示 🎬 占位 —— **绝不**回退成 `<video>`（那就又回到老问题了）。
 */
import { useEffect, useState } from 'react';

/** 取首帧的时间点（秒）：太靠近 0 有些编码画不出内容，0.1s 足够且基本不耗流量 */
const THUMB_AT = 0.1;

/** 快照最长边（px）：列表里缩略最多显示 ~300 CSS px，480 足够，再大只是白占内存 */
const MAX_WIDTH = 480;

const JPEG_QUALITY = 0.82;

/** 单段取帧超时（ms）：正常几百毫秒就出图，8s 已是「肯定没戏」的量级 */
const TIMEOUT_MS = 8000;

/** 同时进行的取帧任务数 */
const CONCURRENCY = 2;

// ---------------------------------------------------------------- 任务队列

let running = 0;
const waiting: Array<() => void> = [];

function acquire(): Promise<void> {
  if (running < CONCURRENCY) {
    running += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waiting.push(() => {
      running += 1;
      resolve();
    });
  });
}

function release(): void {
  running -= 1;
  const next = waiting.shift();
  if (next) next();
}

/** 成功过的首帧：同一段视频只拍一次（StrictMode 双跑、切页签重挂都命中这里） */
const posterCache = new Map<string, string>();

// ---------------------------------------------------------------- 取帧

/**
 * 把一段视频的首帧拍成 dataURL。**过程结束后页面上不留下 video**。
 *
 * <p>失败一律 reject，由调用方显示占位。
 */
async function grabFirstFrame(src: string): Promise<string> {
  const hit = posterCache.get(src);
  if (hit) return hit;

  await acquire();
  try {
    return await new Promise<string>((resolve, reject) => {
      /** 离屏宿主：不可见、不参与布局与命中测试（但给个正常尺寸，避免解码器按 0 尺寸优化掉） */
      const host = document.createElement('div');
      host.setAttribute('aria-hidden', 'true');
      host.setAttribute('data-video-capture', '1');
      host.style.cssText =
        'position:fixed;left:-10000px;top:0;width:320px;height:180px;overflow:hidden;opacity:0;pointer-events:none;';

      const video = document.createElement('video');
      video.muted = true;
      video.defaultMuted = true;
      video.autoplay = false;
      video.controls = false;
      video.playsInline = true;
      video.preload = 'auto';
      // iOS 认这两个老属性；不加会在 seek 时被丢进全屏播放器
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');

      host.appendChild(video);
      document.body.appendChild(host);

      let settled = false;

      const teardown = () => {
        try {
          video.pause();
        } catch {
          /* 未就绪时 pause 可能抛，忽略 */
        }
        try {
          video.removeAttribute('src');
          video.load(); // 真正断开下载、释放解码器
        } catch {
          /* 同上 */
        }
        host.remove();
      };

      const settle = (fn: () => void) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        teardown();
        fn();
      };

      /** 画一帧到 canvas；拿不到可用帧就返回 false，继续等下一个事件 */
      const draw = (): boolean => {
        try {
          const w = video.videoWidth;
          const h = video.videoHeight;
          if (!w || !h || video.readyState < 2) return false;
          const scale = Math.min(1, MAX_WIDTH / w);
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(w * scale));
          canvas.height = Math.max(1, Math.round(h * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) return false;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const url = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
          // 有内容的 jpeg dataURL 至少有几百字节；过短说明画了个空图
          if (url.length < 256) return false;
          posterCache.set(src, url);
          settle(() => resolve(url));
          return true;
        } catch {
          return false;
        }
      };

      const timer = window.setTimeout(() => settle(() => reject(new Error('取帧超时'))), TIMEOUT_MS);

      /**
       * 有数据了却仍没有尺寸 ⇒ 没有可解码的视频画面（音频文件、或本机缺解码器的编码，
       * 实测库里两段 HEVC 就是这样）。这种立刻放弃，别让它白占 8 秒队列。
       *
       * ★ 判据用 `readyState >= 2`：有的浏览器要到 loadeddata 才把 videoWidth 填上，
       * 在 loadedmetadata 就判死会误伤正常视频。
       */
      const bailIfNoTrack = (): boolean => {
        if (video.readyState >= 2 && (!video.videoWidth || !video.videoHeight)) {
          settle(() => reject(new Error('没有可解码的视频画面')));
          return true;
        }
        return false;
      };

      video.addEventListener('loadedmetadata', () => {
        if (!video.videoWidth) return; // 尺寸还没出来：等 loadeddata
        // 只是 seek，不会起播（★ 绝不把时间点写进 URL 的 `#t=`）
        try {
          const d = Number.isFinite(video.duration) ? video.duration : 0;
          video.currentTime = d > 0.2 ? THUMB_AT : 0;
        } catch {
          /* 还不可 seek：等 loadeddata */
        }
      });
      video.addEventListener('loadeddata', () => {
        if (bailIfNoTrack()) return;
        if (!draw()) {
          // 首帧还画不出来（尚未解码够）：再 seek 一次，等 seeked 再试
          try {
            video.currentTime = THUMB_AT;
          } catch {
            /* 忽略 */
          }
        }
      });
      video.addEventListener('seeked', draw);
      video.addEventListener('canplay', () => {
        if (bailIfNoTrack()) return;
        draw();
      });
      video.addEventListener('error', () => settle(() => reject(new Error('视频加载失败'))));

      video.src = src;
    });
  } finally {
    release();
  }
}

// ---------------------------------------------------------------- 组件

interface VideoThumbProps {
  src: string;
  alt: string;
}

export default function VideoThumb({ src, alt }: VideoThumbProps) {
  const [poster, setPoster] = useState<string | null>(() => posterCache.get(src) ?? null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const cached = posterCache.get(src);
    if (cached) {
      setPoster(cached);
      setFailed(false);
      return;
    }
    let cancelled = false;
    setFailed(false);
    grabFirstFrame(src)
      .then((url) => {
        if (!cancelled) setPoster(url);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [src]);

  return (
    <span
      className="absolute inset-0 block bg-black/85"
      data-video-thumb="1"
      data-video-thumb-state={poster ? 'poster' : failed ? 'failed' : 'loading'}
    >
      <span
        className={
          'absolute inset-0 flex items-center justify-center text-lg transition-opacity duration-200 ' +
          (poster ? 'opacity-0' : 'opacity-100')
        }
        aria-hidden="true"
      >
        🎬
      </span>
      {poster ? (
        // eslint-disable-next-line @next/next/no-img-element -- dataURL 快照，不走图片优化
        <img
          src={poster}
          alt={alt}
          data-video-poster="1"
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : null}
    </span>
  );
}
