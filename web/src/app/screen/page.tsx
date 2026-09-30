'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import BackgroundFx, { normalizeBackground } from '@/components/screen/BackgroundFx';
import ImagesCarousel from '@/components/screen/ImagesCarousel';
import BulletLayer from '@/components/screen/BulletLayer';
import MusicPlayer from '@/components/screen/MusicPlayer';
import VideoOverlay from '@/components/screen/VideoOverlay';
import ConnectionBadge from '@/components/screen/ConnectionBadge';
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
  PublicCue,
  PublicScreen,
  ScreenCacheProgress,
  ScreenLiveMedia,
} from '@/types/models';

/**
 * 婚礼大屏（/screen）—— 状态容器（PORT-SC-1/2 + 一期 SC1-FE-2/3/4 + 二期 SC2-FE-1/2 + 三期 SC3-FE-1）。
 *
 * 组件树（docs/08 §6.1）：
 *   PasswordGate（passwordRequired 时拦截，sessionStorage 记忆）
 *   ├─ BackgroundFx        6 种动态背景 + 纯色（SC1-FE-2；环节背景可临时覆盖）
 *   ├─ ImagesCarousel      模板/动画/填充/直链 + code 14 + 上传进度 code 9（SC1-FE-3 / SC3-FE）
 *   ├─ BulletLayer         弹幕（code 1 收、code 3 清、code 6 开关）
 *   ├─ AnnounceBanner      主持人公告条（code 4，常挂）
 *   ├─ WinnersOverlay      中奖名单覆盖层（code 5）
 *   ├─ MusicPlayer         背景音乐（musicMode 四态 + code 10/11/12，SC1-FE-4）
 *   ├─ VideoOverlay        推送视频层（code 7/13，SC2-FE-1）
 *   └─ ConnectionBadge     WS 状态角标 + 断线提示
 *
 * 数据流：
 * 1. 配置：进页拉 /config/public → screen.* / cue.*（含新字段）；code 2 重拉；
 * 2. 运行态拉齐：进页 + 每次连上通道都拉 /config/screen-state；
 * 3. 实时指令：code 2/3/4/5/6/7/8/10/11/12/13/14/15/16 在此分发（7/8/10/11/12/13/14 转成命令对象下传子树）；
 * 4. 上报：大屏每 2s 经 WS 上行 code 17 上报媒体态（music/video/cache）；照片墙翻页上行 code 9；
 *    **只在上报通道同一会话（默认 role=screen）**，未放行（密码门）时不上报（R5）；
 * 5. 预览静音：管理台预览 iframe 经 `postMessage` 通知本页静音（仅本机预览，现场不受影响）。
 *
 * 展示层整棵常挂：公屏骨架不回退；密码门只在 `screenPasswordSet && !sessionStorage` 时叠加。
 */
type Phase = 'booting' | 'locked' | 'ready';

/** 下发给 {@link MusicPlayer} 的音乐命令（page 负责分发，子树负责执行） */
export interface MusicCommand {
  seq: number;
  type: 'seek' | 'push' | 'ctrl';
  current?: number;
  url?: string;
  name?: string;
  /** ctrl：prev/next/pause/resume/stop；push：""/"pause"/"stop"（环节绑定音乐动作） */
  action?: string;
}

/** 下发给 {@link ImagesCarousel} 的照片墙命令 */
export interface PhotoCommand {
  seq: number;
  action: 'pause' | 'resume' | 'jump';
  index?: number;
}

/** 下发给 {@link VideoOverlay} 的视频命令（code 7 play / code 13 ctrl） */
export interface VideoCommand {
  seq: number;
  type: 'play' | 'ctrl';
  url?: string;
  mode?: 'full' | 'window';
  name?: string;
  loop?: boolean;
  muted?: boolean;
  action?: string;
}

/** code 8 环节切换载荷（docs/08 §3.2） */
interface CuePayload {
  cueId: string;
  action: 'start' | 'stop' | string;
  restore?: { backgroundStyle?: string; musicIntent?: boolean };
}

export default function ScreenPage() {
  const [phase, setPhase] = useState<Phase>('booting');
  const [screen, setScreen] = useState<PublicScreen | null>(null);
  const [cue, setCue] = useState<PublicCue | null>(null);
  const [announce, setAnnounce] = useState('');
  const [winners, setWinners] = useState<WinnerShow[]>([]);
  const [bulletEnabled, setBulletEnabled] = useState(true);
  /** code 3 清屏信号：每次自增驱动 BulletLayer 清空 */
  const [clearSignal, setClearSignal] = useState(0);
  /** 管理台预览静音（postMessage 通知） */
  const [previewMuted, setPreviewMuted] = useState(false);
  /** 下传给子树的即时命令 */
  const [musicCommand, setMusicCommand] = useState<MusicCommand | null>(null);
  const [photoCommand, setPhotoCommand] = useState<PhotoCommand | null>(null);
  const [videoCommand, setVideoCommand] = useState<VideoCommand | null>(null);
  /** 视频是否占屏（code 7 推入 / 收起）；用于照片让位判定 */
  const [videoActive, setVideoActive] = useState(false);
  /** 环节背景临时覆盖（code 8 start 设置 / stop 清除）——不落库，仅本地渲染 */
  const [cueBackground, setCueBackground] = useState<string | null>(null);

  /** 命令序号：同一命令重复到达也能触发子树 effect 重跑 */
  const seqRef = useRef(0);
  /** 音乐实时态（子树回报，本页 2s 一次上行） */
  const mediaRef = useRef<ScreenLiveMedia | null>(null);
  /** 视频实时态（子树回报，本页 2s 一次上行） */
  const videoRef = useRef<ScreenLiveMedia | null>(null);
  /** 资源缓存预取进度（本页 2s 一次上行；code 15 触发、code 16 清空） */
  const cacheRef = useRef<ScreenCacheProgress | null>(null);
  /** 照片墙地址列表（ImagesCarousel 回报，供 code 15 预取用） */
  const imageUrlsRef = useRef<string[]>([]);
  /** 当前 phase（供稳定回调读取最新值，避免闭包旧值） */
  const phaseRef = useRef<Phase>('booting');
  phaseRef.current = phase;
  /** 最新 screen / cue 配置（供 WS 回调读取，避免闭包旧值） */
  const screenRef = useRef<PublicScreen | null>(null);
  screenRef.current = screen;
  const cueRef = useRef<PublicCue | null>(null);
  cueRef.current = cue;
  /** 上次已上行的照片下标（去重，避免同张重复上报） */
  const lastPhotoIndexRef = useRef(-1);

  const loadConfig = useCallback(async () => {
    const config = await fetchPublicConfig();
    setScreen(config.screen);
    setCue(config.cue ?? null);
  }, []);

  /** 用服务端运行态覆盖本地（公告 / 名单 / 弹幕开关） */
  const applyScreenState = useCallback(async () => {
    const state = await getScreenState();
    if (!state) return;
    setAnnounce(state.announce || '');
    setWinners(parseWinners(state.winners));
    setBulletEnabled(state.bulletEnabled !== false);
  }, []);

  // 首屏：拉配置 + 运行态，并据此决定是否叠加密码门
  useEffect(() => {
    let alive = true;
    void (async () => {
      const config = await fetchPublicConfig();
      const state = await getScreenState();
      if (!alive) return;
      setScreen(config.screen);
      setCue(config.cue ?? null);
      if (state) {
        setAnnounce(state.announce || '');
        setWinners(parseWinners(state.winners));
        setBulletEnabled(state.bulletEnabled !== false);
      }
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
  }, []);

  // 预览静音：管理台预览 iframe 的 postMessage（只影响本机预览）
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; muted?: boolean } | null;
      if (data && data.type === PREVIEW_MSG_TYPE) {
        setPreviewMuted(Boolean(data.muted));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // 放行后：订阅实时指令 + 每次连上通道重新拉齐运行态
  useEffect(() => {
    if (phase !== 'ready') return undefined;

    const offOpen = onOpen(() => {
      // 首开 / 断线重连：广播覆盖不到运行态，重新拉齐（P3-04、P3-10）
      void applyScreenState();
      void loadConfig();
    });

    const offMessage = subscribe((message) => {
      switch (message.code) {
        case WS_CODE.UPDATE_IMG:
          // code 2：模板/动画/填充/音乐/背景/环节配置变更后的重拉，或图片墙有更新
          void loadConfig();
          break;
        case WS_CODE.CLEAR_BULLET:
          setClearSignal((prev) => prev + 1);
          break;
        case WS_CODE.ANNOUNCE:
          setAnnounce(message.data == null ? '' : String(message.data));
          break;
        case WS_CODE.SHOW_WINNERS:
          setWinners(parseWinners(message.data));
          break;
        case WS_CODE.BULLET_SWITCH:
          setBulletEnabled(String(message.data) === 'true');
          break;
        case WS_CODE.MEDIA_SEEK: {
          // code 10：媒体跳转（只处理 music；video 归走带按钮，忽略）
          const payload = parseJson<{ type?: string; current?: number }>(message.data);
          if (payload && payload.type !== 'video') {
            seqRef.current += 1;
            setMusicCommand({
              seq: seqRef.current,
              type: 'seek',
              current: Number(payload.current) || 0,
            });
          }
          break;
        }
        case WS_CODE.MUSIC_PUSH: {
          // code 11：推送指定音乐（url 空 = 停止推送、歌单接回）
          const payload = parseJson<{ url?: string; name?: string }>(message.data);
          if (payload) {
            seqRef.current += 1;
            setMusicCommand({
              seq: seqRef.current,
              type: 'push',
              url: payload.url || '',
              name: payload.name || '',
            });
          }
          break;
        }
        case WS_CODE.MUSIC_CTRL: {
          // code 12：音乐走带 prev/next/pause/resume/stop
          const payload = parseJson<{ action?: string }>(message.data);
          if (payload?.action) {
            seqRef.current += 1;
            setMusicCommand({ seq: seqRef.current, type: 'ctrl', action: payload.action });
          }
          break;
        }
        case WS_CODE.VIDEO: {
          // code 7：播放 / 停止推送视频（url 空 = 收起视频）
          const payload = parseJson<{
            url?: string;
            mode?: string;
            name?: string;
            loop?: boolean;
            muted?: boolean;
          }>(message.data);
          if (payload) {
            const url = payload.url || '';
            seqRef.current += 1;
            setVideoCommand({
              seq: seqRef.current,
              type: 'play',
              url,
              mode: payload.mode === 'window' ? 'window' : 'full',
              name: payload.name || '',
              loop: Boolean(payload.loop),
              muted: Boolean(payload.muted),
            });
            setVideoActive(Boolean(url));
          }
          break;
        }
        case WS_CODE.VIDEO_CTRL: {
          // code 13：推送视频走带 prev/next/pause/resume/stop
          const payload = parseJson<{ action?: string }>(message.data);
          if (payload?.action) {
            seqRef.current += 1;
            setVideoCommand({ seq: seqRef.current, type: 'ctrl', action: payload.action });
          }
          break;
        }
        case WS_CODE.PHOTO_CTRL: {
          // code 14：照片墙 pause/resume/jump
          const payload = parseJson<{ action?: string; index?: number }>(message.data);
          const action = payload?.action;
          if (action === 'pause' || action === 'resume' || action === 'jump') {
            seqRef.current += 1;
            setPhotoCommand({
              seq: seqRef.current,
              action,
              index: typeof payload?.index === 'number' ? payload.index : undefined,
            });
          }
          break;
        }
        case WS_CODE.CUE: {
          // code 8：环节切换——按 /config/public 的 cue 段展开绑定（音乐 / 公告 / 弹幕 / 背景）
          const payload = parseJson<CuePayload>(message.data);
          if (!payload || !payload.action) break;
          if (payload.action === 'start') applyCueStart(payload.cueId);
          else if (payload.action === 'stop') applyCueStop(payload.restore);
          break;
        }
        case WS_CODE.CACHE_SYNC: {
          // code 15：预取「现在要用到的资源」（照片墙 / 歌单 / 单曲）——幂等，只补差额
          const urls = collectCacheUrls({
            imageUrls: imageUrlsRef.current,
            screen: screenRef.current,
          });
          void syncCache(urls, (progress) => {
            cacheRef.current = progress;
          });
          break;
        }
        case WS_CODE.CACHE_CLEAR: {
          // code 16：清空本地资源缓存（并清空上报台账）
          cacheRef.current = null;
          void clearCache();
          break;
        }
        default:
          // 未知 code 静默忽略（向后兼容：未来 code 到了一期大屏无感）
          break;
      }
    });

    return () => {
      offOpen();
      offMessage();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, loadConfig, applyScreenState]);

  /** code 8 start：按环节绑定展开（公告 / 弹幕 / 背景 / 音乐） */
  const applyCueStart = useCallback((cueId: string) => {
    const item = cueRef.current?.list?.find((c) => c.id === cueId) ?? null;
    if (!item) return;
    // 公告 / 弹幕：服务端在 cue/start 时已各自广播 code 4 / code 6，这里兜底再对齐一次（幂等）
    if (item.announce && item.announce.trim()) setAnnounce(item.announce.trim());
    if (!item.keepBullet) setBulletEnabled(false);
    // 背景切换：本地叠加「环节背景」覆盖，结束环节时清除（回落当前生效配置）
    if (item.background && item.background.trim()) setCueBackground(item.background.trim());
    // 音乐：有绑定曲目 → 推送切歌（可带 pause/stop 动作）；无曲目但有动作 → 直接控制当前音乐
    if (item.musicUrl) {
      seqRef.current += 1;
      setMusicCommand({
        seq: seqRef.current,
        type: 'push',
        url: item.musicUrl,
        name: item.musicName || '',
        action: item.musicAction || '',
      });
    } else if (item.musicAction === 'pause' || item.musicAction === 'stop') {
      seqRef.current += 1;
      setMusicCommand({ seq: seqRef.current, type: 'ctrl', action: item.musicAction });
    }
  }, []);

  /** code 8 stop：按快照回落（背景清除覆盖 / 音乐续播） */
  const applyCueStop = useCallback(
    (restore?: { backgroundStyle?: string; musicIntent?: boolean }) => {
      // 背景：清除环节背景覆盖 → 回落当前生效配置（服务端已在 stop 时把背景写回配置并广播 code 2）
      setCueBackground(null);
      // 音乐：切入前若在放，则恢复续播（普通环节由 restore.musicIntent 指示；仪式模式服务端直接广播 code 12，此处幂等）
      if (restore?.musicIntent) {
        seqRef.current += 1;
        setMusicCommand({ seq: seqRef.current, type: 'ctrl', action: 'resume' });
      }
    },
    [],
  );

  /** 照片墙翻页 → 上行 code 9（管理台当前张高亮 / 三联缩略跟翻）；未放行不上报（R5） */
  const handlePhotoIndex = useCallback((index: number) => {
    if (phaseRef.current !== 'ready') return;
    if (index < 0 || index === lastPhotoIndexRef.current) return;
    lastPhotoIndexRef.current = index;
    sendRaw({
      code: WS_CODE.PROGRESS,
      msg: '',
      data: { hash: '', index, fx: '', ts: Date.now() },
    });
  }, []);

  /** 照片列表就绪 → 记录地址（供 code 15 预取） */
  const handleImages = useCallback((urls: string[]) => {
    imageUrlsRef.current = urls;
  }, []);

  // 上报：每 2s 把子树回报的媒体/缓存态经 WS 上行 code 17（仅放行后）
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

  const effectiveBackground = cueBackground ?? screen?.background ?? 'stars';
  const bgKind = normalizeBackground(effectiveBackground);
  const bgColor = screen?.backgroundColor || '#000000';
  // 视频占屏期间「照片让位」（videoPhotoYield 开时）
  const photoYield = videoActive && Boolean(screen?.videoPhotoYield);

  return (
    <main
      className={`screen-root screen-bg-${bgKind}`}
      style={bgKind === 'none' ? { backgroundColor: bgColor } : undefined}
    >
      <BackgroundFx background={effectiveBackground} backgroundColor={bgColor} />
      <ImagesCarousel
        display={screen}
        command={photoCommand}
        yielded={photoYield}
        onIndexChange={handlePhotoIndex}
        onImagesChange={handleImages}
      />
      <BulletLayer enabled={bulletEnabled} clearSignal={clearSignal} />
      <MusicPlayer
        musicUrl={screen?.musicUrl ?? ''}
        musicName={screen?.musicName ?? ''}
        musicEnabled={Boolean(screen?.musicEnabled)}
        musicVolume={screen?.musicVolume ?? 60}
        musicMode={screen?.musicMode ?? 'sequence'}
        musicPlaylist={screen?.musicPlaylist ?? []}
        masterMute={Boolean(screen?.masterMute)}
        previewMuted={previewMuted}
        active={phase === 'ready'}
        command={musicCommand}
        onMediaState={(state) => {
          mediaRef.current = state;
        }}
      />
      <VideoOverlay
        volume={screen?.videoVolume ?? 80}
        masterMute={Boolean(screen?.masterMute)}
        previewMuted={previewMuted}
        active={phase === 'ready'}
        command={videoCommand}
        onMediaState={(state) => {
          videoRef.current = state;
        }}
      />
      <AnnounceBanner announce={announce} position={screen?.announcePosition ?? 'bottom'} />
      <WinnersOverlay winners={winners} />
      <ConnectionBadge />
      {phase === 'locked' ? <PasswordGate onUnlock={() => setPhase('ready')} /> : null}
    </main>
  );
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
