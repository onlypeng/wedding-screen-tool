'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import BackgroundFx, { normalizeBackground } from '@/components/screen/BackgroundFx';
import ImagesCarousel from '@/components/screen/ImagesCarousel';
import BulletLayer from '@/components/screen/BulletLayer';
import ShakeOverlay from '@/components/screen/ShakeOverlay';
import QuizOverlay from '@/components/screen/QuizOverlay';
import CatchOverlay from '@/components/screen/CatchOverlay';
import VoteOverlay from '@/components/screen/VoteOverlay';
import MusicPlayer from '@/components/screen/MusicPlayer';
import VideoOverlay from '@/components/screen/VideoOverlay';
import AnnounceBanner from '@/components/screen/AnnounceBanner';
import WinnersOverlay from '@/components/screen/WinnersOverlay';
import PasswordGate, { SCREEN_UNLOCK_KEY } from '@/components/screen/PasswordGate';
import type { WinnerShow } from '@/components/screen/WinnersOverlay';
import { WS_CODE } from '@/types/api';
import { subscribe, onOpen, sendRaw } from '@/lib/ws';
import { fetchPublicConfig } from '@/lib/publicConfig';
import { getScreenState } from '@/lib/screenApi';
import { collectCacheUrls, syncCache, clearCache } from '@/lib/screenCache';
import { PREVIEW_MSG_TYPE } from '@/components/admin/screen/PreviewCard';
import type {
  PublicScreen,
  ScreenCacheProgress,
  ScreenLiveMedia,
  ScreenSnapshot,
} from '@/types/models';

/**
 * 婚礼大屏（/screen）—— **权威快照的渲染器**。
 *
 * 架构（本次改造）：后端「大屏服务」持有唯一权威展示状态，现场大屏与控制台预览窗
 * 跑的是同一份页面代码、渲染**同一份快照**（WS code 21），因此两者逐帧一致。
 *
 * 与改造前最大的差别：
 *   - 以前服务端只广播「动作」（code 10/11/12/13/14：下一曲、跳第 3 张…），本页把动作
 *     翻译成命令对象下发给子树，由**子树自己维护状态**（自己的轮播计时器、自己的 audio）。
 *     后果是大屏与预览窗各跑各的、刷新即回到默认态；
 *   - 现在服务端下发**状态本身**，本页只负责把它交给各子组件渲染，本地不再做任何决策。
 *     断线重连 / 刷新后拉一次 `/config/screen-state` 的 `snapshot` 就能完全对齐。
 *
 * 职责划分（刻意保持）：
 *   - 配置（模板 / 动画 / 背景样式与颜色 / 照片间隔 / 歌单 / 音量 / 播放模式）仍走
 *     `/config/public`，code 2 通知重拉；
 *   - 动态状态（照片第几张、音乐播到哪、视频在不在播、公告/中奖/弹幕、环节）走快照；
 *   - 上行只当**传感器**：周期性回报实际播放进度（供服务端纠偏）与「播完了」（服务端据此切片）。
 */
type Phase = 'booting' | 'locked' | 'ready';

/**
 * 大屏内容的**额外缩放系数**——只是「口味微调」，不是自适应的主力。
 *
 * 自适应靠 CSS 设计单位 `--u = min(1vw, 1.7778vh)`（见 globals.css 的 `.screen-root`）：
 * 覆盖层的字号 / 尺寸全部以它为基准，而它随视口宽高自动变化，于是 1366×768 / 1920×1080 /
 * 4K 三种分辨率下版式**完全等比**；预览窗同理（iframe 的视口就是它自己的尺寸）。
 *
 * 本系数是叠在自适应之上的整体乘数，用于「这一场觉得再小一点更好看」这类主观微调：
 *   ① URL 参数 `?scale=0.85` —— 现场逐台调：在大屏机器上把地址改成带参数的即可；
 *   ② 本机记忆 `wedding-screen-scale`（URL 带参数时顺手记下来，下次打开仍是这个值）；
 *   ③ `?scale=auto` —— 清掉本机记忆、回到纯自动（换场地 / 换屏幕尺寸时用）；
 *   ④ 默认 1 = 不额外缩放。
 *
 * 为什么不做成后台配置项：后端 `SiteConfigProp.Screen` 是**强类型**的，新增字段要改 Java
 * 并重启现场服务；而这是「这块屏自己多大多远」的物理属性，本来就适合在本机调。
 */
const SCREEN_SCALE_KEY = 'wedding-screen-scale';
const SCALE_MIN = 0.5;
const SCALE_MAX = 1;

function readScreenScale(): number {
  if (typeof window === 'undefined') return 1;
  const pick = (v: unknown): number | null => {
    const n = Number(v);
    return Number.isFinite(n) && n >= SCALE_MIN && n <= SCALE_MAX ? n : null;
  };
  const raw = new URLSearchParams(window.location.search).get('scale');
  // `?scale=auto` —— 回到自动（清掉本机记忆的手动值）。现场机器上一旦用 `?scale=0.8`
  // 调过，值会长期生效；换场地、换屏幕尺寸时需要一个明确的复位入口。
  if (raw === 'auto') {
    try {
      window.localStorage.removeItem(SCREEN_SCALE_KEY);
    } catch {
      // 隐私模式忽略
    }
    return 1;
  }
  const fromUrl = pick(raw);
  if (fromUrl != null) {
    try {
      window.localStorage.setItem(SCREEN_SCALE_KEY, String(fromUrl));
    } catch {
      // 隐私模式忽略
    }
    return fromUrl;
  }
  let saved: string | null = null;
  try {
    saved = window.localStorage.getItem(SCREEN_SCALE_KEY);
  } catch {
    // 忽略
  }
  return pick(saved) ?? 1;
}

export default function ScreenPage() {
  const [phase, setPhase] = useState<Phase>('booting');
  /** 整体缩放（默认 1；`?scale=` 或本机记忆生效） */
  const [screenScale, setScreenScale] = useState(1);
  useEffect(() => {
    setScreenScale(readScreenScale());
  }, []);
  const [screen, setScreen] = useState<PublicScreen | null>(null);
  /** 权威快照（唯一状态源，来自 code 21 或首屏 screen-state） */
  const [snapshot, setSnapshot] = useState<ScreenSnapshot | null>(null);
  /**
   * 最新快照的 ref。
   *
   * <p>`handleEnded` 是依赖 `[]` 的稳定回调（要传给子树，不能每次渲染都换引用），
   * 闭包里读不到 state；而「播完了」这条上报**必须带上它说的是哪一首**（url/seq），
   * 否则服务端无法认领、只能退回按自己推算的进度判断 —— 那正是切歌前空窗的来源。
   */
  const snapshotRef = useRef<ScreenSnapshot | null>(null);
  /** 管理台预览静音（postMessage 通知；初值也可来自 URL —— 见 {@link initialPreviewMuted}） */
  const [previewMuted, setPreviewMuted] = useState(() => initialPreviewMuted());

  /** 音乐实时态（子树回报，本页 2s 一次上行供服务端纠偏） */
  const mediaRef = useRef<ScreenLiveMedia | null>(null);
  /** 视频实时态（同上） */
  const videoRef = useRef<ScreenLiveMedia | null>(null);
  /** 资源缓存预取进度（本页 2s 一次上行） */
  const cacheRef = useRef<ScreenCacheProgress | null>(null);
  /** 照片墙地址列表（ImagesCarousel 回报，供 code 15 预取用） */
  const imageUrlsRef = useRef<string[]>([]);
  /** 当前 phase（供稳定回调读取最新值，避免闭包旧值） */
  const phaseRef = useRef<Phase>('booting');
  phaseRef.current = phase;
  /** 最新 screen 配置（供 WS 回调读取，避免闭包旧值） */
  const screenRef = useRef<PublicScreen | null>(null);
  screenRef.current = screen;
  /** 最新快照版本号（用于丢弃过期快照） */
  const revRef = useRef(-1);

  const loadConfig = useCallback(async () => {
    const config = await fetchPublicConfig();
    setScreen(config.screen);
  }, []);

  /**
   * 应用一份权威快照。**只接受更新（rev 更大）的快照**：WS 推送与首屏拉取可能交错到达，
   * 若让旧快照覆盖新快照，画面会莫名其妙地回退一帧。
   */
  const applySnapshot = useCallback((next: ScreenSnapshot | null | undefined) => {
    if (!next || typeof next.rev !== 'number') return;
    if (next.rev < revRef.current) return;
    revRef.current = next.rev;
    snapshotRef.current = next;
    setSnapshot(next);
  }, []);

  /** 用服务端运行态覆盖本地（公告 / 名单 / 弹幕开关 + 权威快照） */
  const applyScreenState = useCallback(async () => {
    const state = await getScreenState();
    if (!state) return;
    applySnapshot(parseSnapshot(state.snapshot));
  }, [applySnapshot]);

  // 首屏：拉配置 + 运行态（含权威快照），并据此决定是否叠加密码门
  useEffect(() => {
    let alive = true;
    void (async () => {
      const config = await fetchPublicConfig();
      const state = await getScreenState();
      if (!alive) return;
      setScreen(config.screen);
      applySnapshot(parseSnapshot(state?.snapshot));
      const passwordRequired = state ? state.screenPasswordSet : config.screen.passwordRequired;
      let unlocked = false;
      try {
        unlocked = sessionStorage.getItem(SCREEN_UNLOCK_KEY) === '1';
      } catch {
        unlocked = false;
      }
      setPhase(Boolean(passwordRequired) && !unlocked ? 'locked' : 'ready');
    })();
    return () => {
      alive = false;
    };
  }, [applySnapshot]);

  // 预览静音：管理台预览 iframe 的 postMessage（只影响本机预览）
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; muted?: boolean } | null;
      if (data && data.type === PREVIEW_MSG_TYPE) {
        setPreviewMuted(Boolean(data.muted));
      }
    };
    window.addEventListener('message', onMessage);
    // 握手：告诉父页「我的监听已就绪」，请它把当前静音态重发一次。
    // 这一步专治「父页在 load 时发的消息早于本页注册监听而丢失」。
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ type: PREVIEW_MSG_TYPE, hello: true }, '*');
      }
    } catch {
      // 被嵌入方限制时忽略：初值仍由地址上的 pvMuted 兜底
    }
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // 放行后：订阅实时指令 + 每次连上通道重新拉齐权威状态
  useEffect(() => {
    if (phase !== 'ready') return undefined;

    const offOpen = onOpen(() => {
      // 首开 / 断线重连：广播覆盖不到「已经发生过的状态」，重新拉齐（这正是快照的意义）
      void applyScreenState();
      void loadConfig();
    });

    const offMessage = subscribe((message) => {
      switch (message.code) {
        case WS_CODE.SCREEN_SNAPSHOT: {
          // 权威状态快照：现场大屏与预览窗收到的都是这一份
          applySnapshot(parseJson<ScreenSnapshot>(message.data));
          break;
        }
        case WS_CODE.UPDATE_IMG:
          // code 2：配置（模板/背景/歌单/音量…）或图片墙有变，重拉配置即可；
          // 动态状态另有快照，不受影响
          void loadConfig();
          break;
        case WS_CODE.CACHE_SYNC: {
          // code 15：预取「现在要用到的资源」（幂等，只补差额）
          const urls = collectCacheUrls({
            imageUrls: imageUrlsRef.current,
            screen: screenRef.current,
          });
          void syncCache(urls, (progress) => {
            cacheRef.current = progress;
          });
          break;
        }
        case WS_CODE.CACHE_CLEAR:
          cacheRef.current = null;
          void clearCache();
          break;
        default:
          // 其余（含旧的动作类 code 3/4/5/6/8/10/11/12/13/14）一律忽略：
          // 状态已由快照承载，重复处理会导致「同一件事做两遍」。
          // 未知 code 静默忽略是既有兼容红线（未来 code 到达旧大屏不会被打挂）。
          //
          // 例外由子树自己消费，不走这里：
          //   · code 23~26 各互动玩法（摇一摇 / 默契问答 / 接福气 / 心动投票）
          //     → 各自的 Overlay（高频事件，独立通道）
          // 它们的订阅是自包含的，所以本页对这些 code 的「忽略」是**正确行为**，
          // 不是漏接 —— 将来别为了「统一」把它们的处理搬到这里来。
          break;
      }
    });

    return () => {
      offOpen();
      offMessage();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, loadConfig, applyScreenState, applySnapshot]);

  /** 照片列表就绪 → 记录地址（供 code 15 预取） */
  const handleImages = useCallback((urls: string[]) => {
    imageUrlsRef.current = urls;
  }, []);

  /** 子树发现「这一首/这一段播完了」→ 立刻上报，由服务端决定下一步放什么 */
  const handleEnded = useCallback((kind: 'music' | 'video') => {
    if (phaseRef.current !== 'ready') return;
    const snap = snapshotRef.current;
    const media = kind === 'music' ? snap?.music : snap?.video;
    /*
     * 带上 url/seq —— 这是「我这条上报说的是当前这一份媒体」的认领。
     *
     * 服务端据此可以直接采信「播完了」，不必等它自己推算的进度追上片尾：
     * 客户端才是解码方，它的 ended 是事实；而服务端推算值在 seek 后缓冲、
     * 标签节流、网络抖动时会落后好几秒，一旦被拒，只能等 500ms 的 tick 兜底，
     * 现场听到的就是切歌前那 3~5 秒空白。
     */
    const payload: Record<string, unknown> = { ended: true };
    if (media && media.url) {
      payload.url = media.url;
      payload.seq = media.seq;
    }
    sendRaw({ code: WS_CODE.MEDIA_STATE, msg: '', data: { [kind]: payload } });
  }, []);

  // 上报：每 2s 把子树回报的媒体/缓存态经 WS 上行 code 17（仅放行后）。
  // 服务端只拿它做「卡顿纠偏」——权威值仍在服务端。
  useEffect(() => {
    if (phase !== 'ready') return undefined;
    const timer = window.setInterval(() => {
      const data: {
        music?: ScreenLiveMedia;
        video?: ScreenLiveMedia;
        cache?: ScreenCacheProgress;
      } = {};
      if (mediaRef.current) data.music = mediaRef.current;
      if (videoRef.current) data.video = videoRef.current;
      if (cacheRef.current) data.cache = cacheRef.current;
      if (!data.music && !data.video && !data.cache) return;
      sendRaw({ code: WS_CODE.MEDIA_STATE, msg: '', data });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [phase]);

  const overlay = snapshot?.overlay;
  // 背景：环节临时覆盖优先（也在快照里），否则用配置
  const effectiveBackground = (overlay?.cueStyle || '') || screen?.background || 'stars';
  const bgKind = normalizeBackground(effectiveBackground);
  const bgColor = screen?.backgroundColor || '#000000';
  // 视频占屏期间「照片让位」（videoPhotoYield 开时）
  const videoVisible = Boolean(snapshot?.video.visible);
  const photoYield = videoVisible && Boolean(screen?.videoPhotoYield);
  // 「全屏静效」：只在**整屏**视频期间冻住背景粒子 —— 窗口模式画面本来就不满，动了反而显空
  const bgPaused = videoVisible && snapshot?.video.mode !== 'window' && Boolean(screen?.videoPauseEffect);

  return (
    <main
      className={`screen-root screen-bg-${bgKind}`}
      style={
        {
          // 整体等比缩小：所有层（照片墙 / 视频 / 弹幕 / 公告 / 中奖）一起按它缩放
          '--screen-scale': screenScale,
          ...(bgKind === 'none' ? { backgroundColor: bgColor } : null),
        } as CSSProperties
      }
    >
      <BackgroundFx background={effectiveBackground} backgroundColor={bgColor} paused={bgPaused} />
      <ImagesCarousel
        display={screen}
        photo={snapshot?.photo ?? null}
        yielded={photoYield}
        onImagesChange={handleImages}
      />
      <BulletLayer
        enabled={overlay ? overlay.bulletEnabled : true}
        clearSignal={overlay ? overlay.clearSeq : 0}
      />
      {/* 摇一摇榜单（code 23）—— 高频事件，刻意不进快照，所以也不从这里传 props：
          每条上报都递增 rev 会把快照刷爆，服务端把它聚合成整轮状态后按 500ms 节流推送，
          并每 2s 心跳重播，因此它本身就是可覆盖的状态。
          组件自己订阅 WS，本页只负责把它放进图层顺序里。 */}
      <ShakeOverlay />
      {/* 另外三款互动玩法（code 24/25/26）—— 与摇一摇同一套约定：
          高频事件、刻意不进快照，所以同样不从这里传 props，各自订阅 WS。
          本页只负责把它们按 z-index 排进图层（问答 13 / 接福气 14 / 投票 15：
          都在弹幕 10 之上、视频 20 之下，视频在播时游戏层不会糊住画面）。 */}
      <QuizOverlay />
      <CatchOverlay />
      <VoteOverlay />
      {/* masterMute = 大屏声音总开关（配置 screen.masterMute）。
          音乐与视频**各自都要**把它接进去 —— 它是全场静音，不是「音乐专用」。
          musicMute = **只静音背景音乐**（配置 screen.musicMute），只接给音乐 ——
          它就是音乐控制台那枚独立的喇叭按钮，与总开关是两个东西。
          判定逻辑统一在 lib/screenAudioGate，组件内不再手写静音来源的 || 链。
          ⚠️ 将来新增任何会出声的组件（提示音 / 音效等）必须同样接 masterMute。 */}
      <MusicPlayer
        musicEnabled={Boolean(screen?.musicEnabled)}
        musicVolume={screen?.musicVolume ?? 60}
        masterMute={Boolean(screen?.masterMute)}
        musicMute={Boolean(screen?.musicMute)}
        previewMuted={previewMuted}
        active={phase === 'ready'}
        snapshot={snapshot?.music ?? null}
        onMediaState={(state) => {
          mediaRef.current = state;
        }}
        onEnded={() => handleEnded('music')}
        // 歌单地址给播放器做后台预热：司仪在列表里点任意一首都不用等下载
        playlist={(screen?.musicPlaylist ?? []).map((t) => t.url).filter(Boolean)}
      />
      <VideoOverlay
        volume={screen?.videoVolume ?? 80}
        masterMute={Boolean(screen?.masterMute)}
        previewMuted={previewMuted}
        active={phase === 'ready'}
        snapshot={snapshot?.video ?? null}
        onMediaState={(state) => {
          videoRef.current = state;
        }}
        onEnded={() => handleEnded('video')}
      />
      <AnnounceBanner
        announce={overlay?.announce ?? ''}
        position={screen?.announcePosition ?? 'bottom'}
      />
      <WinnersOverlay winners={parseWinners(overlay?.winners ?? '')} />
      {phase === 'locked' ? <PasswordGate onUnlock={() => setPhase('ready')} /> : null}
    </main>
  );
}

/**
 * 首屏预览静音初值 —— 管理台预览 iframe 会在地址里带上 `&pvMuted=0|1`。
 *
 * <p>为什么不能只靠 `postMessage`：iframe 的 `load` 事件只保证「资源加载完」，
 * 不保证本页的 `message` 监听器已经注册好——父页在 load 那一下发的消息会丢，
 * 于是「第一次打开大屏控制，之前设好的静音不生效」。把初值放进 URL 就与消息时序无关了；
 * 父页另有一次 hello 握手兜底（见下面的 message 监听）。
 */
function initialPreviewMuted(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('pvMuted') === '1';
  } catch {
    return false;
  }
}

/**
 * 解析快照。后端 `GET /config/screen-state` 以**字符串**下发 `snapshot`（避免二次序列化），
 * WS 则是对象；两种形态都认。解析失败返回 `null`（沿用当前画面，绝不打白大屏）。
 */
function parseSnapshot(raw: unknown): ScreenSnapshot | null {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'object') return raw as ScreenSnapshot;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as ScreenSnapshot) : null;
  } catch {
    return null;
  }
}

/**
 * 解析中奖名单。`data` 可能是 JSON 字符串（广播与 screen-state 均为字符串形态）
 * 或直接是数组；解析失败 / 非数组一律视为「不展示」，绝不让坏数据把大屏打白。
 */
function parseWinners(raw: unknown): WinnerShow[] {
  if (raw == null || raw === '') return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is WinnerShow => Boolean(item) && typeof item === 'object');
  } catch {
    return [];
  }
}

/** 指令载荷解析：字符串（后端广播形态）或对象皆可，失败返回 null（忽略该指令） */
function parseJson<T>(raw: unknown): T | null {
  if (raw == null) return null;
  if (typeof raw === 'object') return raw as T;
  if (typeof raw !== 'string') return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as T) : null;
  } catch {
    return null;
  }
}
