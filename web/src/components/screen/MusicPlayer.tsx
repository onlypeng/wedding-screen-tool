'use client';

/**
 * 大屏背景音乐 —— **权威状态的执行器**（不再是「歌单管理器」）。
 *
 * 改造前后最大的差别：
 *   - 以前本组件自己持有「歌单下标 / 推送曲目 / 已停止」三份状态，并自行决定 prev/next、
 *     播完切哪首（`onEnded` 里按 `musicMode` 分支）。两块屏若一个在缓冲、一个没缓冲，
 *     就会各自切到**不同的下一首**，音乐彻底对不上；
 *   - 现在这些都归后端「大屏服务」：它给出 `{url, playing, stopped, position, positionedAt}`，
 *     本组件只做一件事——**把 `<audio>` 对齐到这个状态**。播完不自己切片，上报服务端等它下命令。
 *
 * 时间轴：进度由 `position + (now - positionedAt)/1000` 推算（暂停态不加），
 * 因此服务端不必高频推送；每秒做一次漂移检查（超过容差才 seek），缓冲卡顿会被服务端纠偏。
 *
 * <h3>自动播拦截（「大屏不出声」的真实原因）</h3>
 * 现场大屏几乎总是「开机即全屏、全程无人点击」，而浏览器（Chrome/Safari/Edge 同一套策略）
 * 默认**禁止无用户激活的有声自动播**——`audio.play()` 直接抛 `NotAllowedError`。
 * 改造前这一支只做了一件事：把 `needsGesture` 置真、在大屏正中盖一层
 * 「点击屏幕任意位置开启背景音乐」。婚礼现场没人去点，于是表现就是「音乐放不出来」，
 * 而且那层提示和右上角的 🎵 按钮本身就是投屏画面上的脏东西。
 *
 * 现在的策略是**不带任何 UI 的三级兜底**：
 *   1. 直接起播（有声）；
 *   2. 被拦 → **静音起播**：静音自动播是所有浏览器都放行的，于是播放头照常走、
 *      服务端时间轴与现场其余屏幕保持对齐，只是暂时没声音；
 *   3. 一旦探测到用户激活（`navigator.userActivation.hasBeenActive`，或任意一次
 *      点击/按键/触摸）→ 立刻解除静音。现场只要有人碰过一次屏幕（哪怕是调个窗口），
 *      音乐就在**正确的进度上**响起来，而不是从头开始。
 *
 * 另外补了一条**看门狗**：服务端说「在播」而本地 `audio` 停着（自动播被拦、缓冲卡死、
 * 播完服务端还没切片）时，每 1.5 秒重新起一次播。以前这类状态只能等到下一次
 * 快照的 `seq` 变化才被纠正，现场表现为「音乐断了就没再响过」。
 *
 * 保留的现场铁律：`masterMute`（**大屏声音总开关**，见 `lib/screenAudioGate`）、
 * `musicMute`（**只静音背景音乐**，视频不受影响）与
 * `previewMuted`（管理台预览）都只改 `audio.muted`，保留 currentTime；
 * M 键是留给现场操作的本地静音快捷键（无 UI）。
 * 静音判定一律经闸口 `isGated()`/`applyGate()`，不要在本组件里手写 `||` 链。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { mediaUrl } from '@/lib/publicConfig';
import { applyGate, isGated } from '@/lib/screenAudioGate';
import type { ScreenLiveMedia, ScreenSnapshotMusic } from '@/types/models';

interface MusicPlayerProps {
  /** 是否启用背景音乐（配置开关；关则不播） */
  musicEnabled: boolean;
  /** 音量 0–100（配置） */
  musicVolume: number;
  /** 大屏声音总开关（配置 `screen.masterMute`；关 = 全场静音，不打断播放） */
  masterMute: boolean;
  /**
   * 背景音乐静音（配置 `screen.musicMute`）。
   *
   * <p>**只关音乐**：视频照常出声。对应管理台音乐控制台那枚独立的喇叭按钮 ——
   * 与「大屏声音」总开关是两个东西（总开关让全场没声）。两者都只改
   * `audio.muted`，保留 currentTime、不打断播放。
   */
  musicMute: boolean;
  /** 管理台预览静音（postMessage 通知，仅本机预览） */
  previewMuted: boolean;
  /** 是否允许播放（密码门放行且配置就绪后为 true） */
  active: boolean;
  /** 权威音乐状态（快照）；null = 尚未拿到快照 */
  snapshot: ScreenSnapshotMusic | null;
  /** 实时态回报给父页（父页 2s 一次经 WS 上行，服务端据此纠偏） */
  onMediaState: (state: ScreenLiveMedia | null) => void;
  /** 播完通知：下一首放什么由服务端决定，本组件不自行切片 */
  onEnded: () => void;
}

/** 音量兜底：后端值可能越界，统一夹到 0–100 */
function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 60;
  return Math.min(Math.max(Math.round(value), 0), 100);
}

/** 与服务端一致的漂移容差（秒）：小于它不动，避免与正常播放互相打架 */
const DRIFT_TOLERANCE = 2.0;

/** 一次 seek 之后静默这么久，避免缓冲期间反复纠正（越纠越乱） */
const SEEK_COOLDOWN_MS = 2000;

/** 播放看门狗间隔（毫秒）：服务端说在播而本地停着时重新起播 */
const PLAY_RETRY_MS = 1500;

/** 自动播解锁探测间隔（毫秒）：静音起播后按此频率试探能否解除静音 */
const UNLOCK_PROBE_MS = 2000;

export default function MusicPlayer({
  musicEnabled,
  musicVolume,
  masterMute,
  musicMute,
  previewMuted,
  active,
  snapshot,
  onMediaState,
  onEnded,
}: MusicPlayerProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  /** M 键本地静音（现场应急用，无 UI） */
  const [muted, setMuted] = useState(false);
  /**
   * 自动播被浏览器拦下：正在以「静音」方式播放（播放头照常走，只是没声音）。
   * 一旦探测到用户激活就解除——见类注释的三级兜底。
   */
  const [blocked, setBlocked] = useState(false);
  /** 与 {@link blocked} 同源的 ref：命令式代码（play 前后）要在渲染前读到最新值 */
  const blockedRef = useRef(false);

  const onMediaStateRef = useRef(onMediaState);
  onMediaStateRef.current = onMediaState;
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;
  /** 最新快照（供定时器读取，避免闭包旧值） */
  const snapRef = useRef<ScreenSnapshotMusic | null>(snapshot);
  snapRef.current = snapshot;
  /** 上次 seek 时刻（缓冲冷却） */
  const lastSeekAtRef = useRef(0);
  /** 静音三源的合并值：命令式起播时要按它决定「解除静音到什么状态」 */
  const wantMutedRef = useRef(false);
  wantMutedRef.current = isGated({ masterMute, musicMute, previewMuted, localMuted: muted, autoplayBlocked: blocked });

  /**
   * 静音**随时**同步到元素上，而不是只在下一次起播时才写。
   *
   * 为什么补这一条：原来 `audio.muted` 只在起播路径里赋值，于是「音乐暂停着的时候」
   * 管理台把总开关设上，元素上的 `muted` 仍是旧值（虽然起播时会按 `wantMutedRef` 修正、
   * 不会真的漏音，但属性与实际意图不一致，也让「首开即静音」在未播状态下无法成立）。
   *
   * 判定统一走 `isGated()`（大屏声音总闸口），不再在本组件里手写 `||` 链 ——
   * 手写链每加一个静音来源就要记得往这里补一处，漏了就是「关了总开关还在响」。
   * `blocked`（自动播被拦时正在静音播放）同样要算进去，见闸口模块注释。
   */
  useEffect(() => {
    applyGate(audioRef.current, {
      masterMute,
      musicMute,
      previewMuted,
      localMuted: muted,
      autoplayBlocked: blocked,
    });
  }, [blocked, muted, masterMute, musicMute, previewMuted]);

  /** 同步设置「自动播被拦」标记（ref 供命令式读取，state 供静音 effect 重算） */
  const markBlocked = useCallback((value: boolean) => {
    if (blockedRef.current === value) return;
    blockedRef.current = value;
    setBlocked(value);
  }, []);

  const url = snapshot?.url ?? '';
  const playing = Boolean(snapshot?.playing);
  /**
   * 服务端走带：每次「切片 / 播放头重定位」都会 +1。
   *
   * <p><b>同一首曲子从头重播时 {@code url} 是不变的</b>（单曲歌单尤其常见），
   * 所以只按 url 变化对齐是发现不了的——那正是「播完就再也不响」的根因。
   */
  const seq = snapshot?.seq ?? 0;
  const ready = active && musicEnabled && Boolean(url);

  /** 把实时态回报给父页（父页负责 2s 上行） */
  const report = useCallback(() => {
    const audio = audioRef.current;
    const state = snapRef.current;
    if (!audio || !state || !state.url) {
      onMediaStateRef.current(null);
      return;
    }
    onMediaStateRef.current({
      name: state.name || '',
      current: Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
      duration: Number.isFinite(audio.duration) ? audio.duration : 0,
      playing: !audio.paused && !audio.ended && !state.stopped,
      stopped: Boolean(state.stopped),
      ts: Date.now(),
      // 认领「我这条上报说的是哪一份媒体」：服务端据此丢弃过期上报
      // （我刚切过去之前、还在放上一首时发出的那些），否则会把权威状态带偏
      url: state.url,
      seq: state.seq,
    });
  }, []);

  /**
   * 起播（三级兜底，见类注释）。
   *
   * <p>关键在于**被拦之后仍然要播**：静音自动播是浏览器放行的，播放头继续走，
   * 服务端时间轴与现场其余屏幕就不会脱节；等拿到用户激活再解除静音即可。
   * 改造前「被拦就停在那儿等一次点击」正是「大屏不出声」的根因。
   */
  const ensurePlaying = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (blockedRef.current) {
      // 仍处于静音起播态：只保证没停，静音由静音 effect 管着
      if (audio.paused || audio.ended) {
        try {
          await audio.play();
        } catch {
          // 连静音都起不来（无源 / 解码失败）：留给看门狗下一轮
        }
      }
      return;
    }
    audio.muted = wantMutedRef.current;
    try {
      await audio.play();
      return;
    } catch {
      // 自动播被拦：静音起播，进度照走
    }
    audio.muted = true;
    blockedRef.current = true;
    setBlocked(true);
    try {
      await audio.play();
    } catch {
      // 无源 / 解码失败：留给看门狗下一轮
    }
  }, []);

  /**
   * 试探解除静音：只在**确有用户激活**时尝试（否则只会让 Safari 把正在播的音频暂停，
   * 再由看门狗静音重启，来回闪）。
   */
  const tryUnlock = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !blockedRef.current) return;
    const activation = (
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } }).userActivation
        : undefined
    );
    // 明确「从未有过用户激活」时不要白试；不支持该 API 的浏览器由手势监听器兜底
    if (activation && activation.hasBeenActive === false) return;
    audio.muted = wantMutedRef.current;
    try {
      await audio.play();
      markBlocked(false);
    } catch {
      // 仍不允许：静回去，等下一次激活
      audio.muted = true;
    }
  }, [markBlocked]);

  /** 对齐播放头：元数据没就绪就等 `loadedmetadata` 再拨 */
  const seekTo = useCallback((audio: HTMLAudioElement, target: number) => {
    const apply = () => {
      try {
        audio.currentTime = Math.max(0, target);
      } catch {
        // 未加载完时可能抛，忽略
      }
    };
    if (audio.readyState >= 1) apply();
    else audio.addEventListener('loadedmetadata', apply, { once: true });
    lastSeekAtRef.current = Date.now();
  }, []);

  // 音量即时生效（不重载、不重启播放）
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) audio.volume = clampVolume(musicVolume) / 100;
  }, [musicVolume]);

  // 静音落到元素上：本地 M 键 ∪ 大屏声音总开关 ∪ **音乐静音** ∪ 预览静音 ∪ 自动播静音兜底（都保留 currentTime）。
  // 与上面那条 effect 同一口径，统一走闸口判定（下面那条负责「随时同步」，这条负责「重新起播后补写」）。
  useEffect(() => {
    applyGate(audioRef.current, {
      masterMute,
      musicMute,
      previewMuted,
      localMuted: muted,
      autoplayBlocked: blocked,
    });
  }, [muted, masterMute, musicMute, previewMuted, blocked]);

  // 曲源同步：**只在 url 变化时换源**（音量/静音/播放态变化都不重载，避免音乐重头播）。
  // 换源后立刻对齐播放头——这就是「大屏刷新/预览窗重开能接着播」而不是从 0 开始的原因。
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!ready) {
      audio.pause();
      audio.removeAttribute('src');
      try {
        audio.load();
      } catch {
        // 空源 load() 的浏览器差异，忽略
      }
      markBlocked(false);
      report();
      return;
    }
    const abs = mediaUrl(url);
    // 用 getAttribute 比较而不是 audio.src：后者会被浏览器补成绝对地址，比不准
    if (audio.getAttribute('src') !== abs) {
      audio.src = abs;
      try {
        audio.load();
      } catch {
        // 忽略
      }
      const state = snapRef.current;
      const target = state && state.playing
        ? state.position + (Date.now() - state.positionedAt) / 1000
        : (state?.position ?? 0);
      if (target > 0.5) seekTo(audio, target);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ready]);

  // 播放 / 暂停态对齐：服务端说播就播（被自动播策略拦下则走静音兜底），说停就停
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !ready) return;
    if (playing) {
      if (audio.paused || audio.ended) void ensurePlaying();
    } else if (!audio.paused) {
      audio.pause();
      report();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, ready]);

  // 走带对齐（快照 seq 变化）：服务端说「从头重播 / 跳到某处」时，把 audio 对齐过去。
  //
  // 为什么必须有这一条：换曲目时 url 变了、上面的换源 effect 会处理；但**同一首重播时 url 没变**
  // ——单曲歌单（现场很常见）播完一轮后，服务端把播放头归零、url 原样，这里若不显式对齐，
  // 客户端的 audio 会永远停在 ended 状态：既不出声，还持续把旧播放头上报给服务端，
  // 把服务端刚做的决定纠回去，来回拉锯。
  useEffect(() => {
    const audio = audioRef.current;
    const state = snapRef.current;
    if (!audio || !state || !state.url || !ready) return;
    const target = state.playing
      ? state.position + (Date.now() - state.positionedAt) / 1000
      : state.position;
    if (Math.abs(audio.currentTime - target) > 0.3) seekTo(audio, target);
    // 已播完的同一个源：seek 回起点并不会让它自己复播，必须显式 play
    if (state.playing && (audio.paused || audio.ended)) void ensurePlaying();
    // 只在服务端走带时触发；play/seek 自身不在这里做防抖（这是显式动作，不是漂移）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seq, ready]);

  // 漂移纠正：每秒核对一次「实际播放头 vs 服务端推算值」，超容差才 seek（缓冲卡顿由服务端兜底）
  useEffect(() => {
    if (!ready) return undefined;
    const timer = window.setInterval(() => {
      const audio = audioRef.current;
      const state = snapRef.current;
      if (!audio || !state || !state.playing || audio.readyState < 1) return;
      if (audio.seeking || Date.now() - lastSeekAtRef.current < SEEK_COOLDOWN_MS) return;
      const expected = state.position + (Date.now() - state.positionedAt) / 1000;
      if (Math.abs(audio.currentTime - expected) > DRIFT_TOLERANCE) seekTo(audio, expected);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [ready, seekTo]);

  // 播放看门狗：服务端说「在播」而本地停着 → 重新起播。
  //
  // 覆盖三类现场故障：① 自动播被拦后一直没人点击；② 缓冲卡死（readyState 掉回 0 后不再恢复）；
  // ③ 播完了但服务端的切片广播丢失。以前这些只能等下一次 seq 变化才被纠正，
  // 现场的直接观感就是「音乐断了就没再响过」。
  useEffect(() => {
    if (!ready || !playing) return undefined;
    const timer = window.setInterval(() => {
      const audio = audioRef.current;
      if (!audio) return;
      if (audio.paused || audio.ended) void ensurePlaying();
    }, PLAY_RETRY_MS);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, playing, ensurePlaying]);

  // 自动播解锁：静音起播后，一旦有用户激活（任意点击/按键/触摸，或 userActivation 变真）就解除静音。
  // 解除后不重新起播、不 seek——直接从**当前进度**出声，与其余屏幕保持对齐。
  useEffect(() => {
    if (!ready || !blocked) return undefined;
    const onGesture = () => {
      void tryUnlock();
    };
    const timer = window.setInterval(() => {
      void tryUnlock();
    }, UNLOCK_PROBE_MS);
    window.addEventListener('pointerdown', onGesture, true);
    window.addEventListener('keydown', onGesture, true);
    window.addEventListener('touchstart', onGesture, true);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pointerdown', onGesture, true);
      window.removeEventListener('keydown', onGesture, true);
      window.removeEventListener('touchstart', onGesture, true);
    };
  }, [ready, blocked, tryUnlock]);

  // M 键本地静音（现场应急快捷键；大屏画面上不再有任何音乐/音量控件）
  useEffect(() => {
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'm' || event.key === 'M') setMuted((prev) => !prev);
    };
    window.addEventListener('keydown', onKeydown);
    return () => window.removeEventListener('keydown', onKeydown);
  }, []);

  return (
    <audio
      ref={audioRef}
      preload="auto"
      onEnded={() => {
        // 不在这里按 musicMode 切片：两块屏若各自切片就会各切到不同的下一首。
        // 只把「播完了」告诉服务端，等它按播放模式下发新状态。
        onEndedRef.current?.();
        report();
      }}
      onLoadedMetadata={report}
      onTimeUpdate={report}
      onPlay={report}
      onPause={report}
    />
  );
}
