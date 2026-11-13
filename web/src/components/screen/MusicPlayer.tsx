'use client';

/**
 * 大屏背景音乐 —— 权威状态的执行器（不是歌单管理器）。
 *
 * <p>歌单下标 / 下一首 / 播放位置全部由后端「大屏服务」决定，本组件只把 `<audio>`
 * 对齐到快照 `{url, playing, stopped, position, positionedAt}`；播完只上报，不自己切片。
 * 进度用 `position + (now - positionedAt)/1000` 推算，每秒检查一次漂移（超容差才 seek）。
 *
 * <p>自动播：浏览器禁止无用户激活的有声自动播，所以走三级兜底 ——
 * 直接播 → 被拦则静音播（时间轴照常对齐）→ 检测到用户激活立即解除静音，全程无 UI。
 * 另有 1.5s 看门狗：服务端说在播而本地停着就重新起播。
 *
 * <p>静音一律经 `lib/screenAudioGate`（总开关 / 音乐静音 / 预览静音都只改
 * `audio.muted`，保留 currentTime）。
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
   * 背景音乐静音（只关音乐，视频照常出声）。与 `masterMute`（全场静音）是两个开关，
   * 都只改 `audio.muted`、不打断播放。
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
  /** 歌单地址（顺序与后台一致）：用于后台预热，让「点列表里任意一首」也不用等下载 */
  playlist?: string[];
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

/**
 * 播完之后等这么久还没等到新状态，就重新上报一次「播完了」。
 *
 * <p>为什么不是重播：对已经 <b>ended</b> 的 `<audio>` 调 `play()` 会**从 0 重新开始**，
 * 现场听起来就是「切歌前上一首又响了一下」。服务端才是切歌的决策方，客户端只负责催。
 */
const ENDED_REPORT_RETRY_MS = 5000;

/**
 * 等播放头拨到位的最长时间（毫秒）。
 *
 * <p>超过就不再等：加载失败、目标与当前等值（浏览器不发 `seeked`）都可能让它永远不完成，
 * 那时按当前状态起播，总比一声不响强。
 */
const SEEK_WAIT_MS = 2500;

/**
 * 预取下一首的延迟（毫秒）：刚起播这一首时先别抢带宽，等首包/缓冲稳定了再拉下一首。
 * 一首歌通常 3~5 分钟，这个延迟完全来得及。
 */
const PREFETCH_DELAY_MS = 5000;

/**
 * 歌单后台预热时，两首之间的间隔（毫秒）：别一次把带宽打满，正在播的那首要优先。
 * 命中缓存的地址几乎瞬时返回，所以这个间隔只在「真的在下」时才起作用。
 */
const PREFETCH_GAP_MS = 1200;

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
  playlist,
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
  /**
   * 「正在等播放头拨到位」的令牌：非 0 表示有一次 seek 还没落地（新源刚 load、
   * 目标位置等 `loadedmetadata` 才能设）。
   *
   * <p>为什么必须有：`play()` 不等 seek。新源还没定位时起播，会**从 0 开始播**、
   * 等元数据到了再跳到目标位置 —— 现场听到的就是「先响一下、然后跳/切」。
   */
  const seekTokenRef = useRef(0);
  /** 本段音频自然播完的时刻（0 = 没播完）；用于「播完后长时间没新状态就重发上报」 */
  const endedAtRef = useRef(0);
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
  /** 下一首（顺序播放时由服务端给出；其它模式为空串） */
  const nextUrl = snapshot?.nextUrl ?? '';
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

  /** 等播放头拨到位（最多 {@link SEEK_WAIT_MS}）；没有在途 seek 时立即返回 */
  const waitSeekReady = useCallback((audio: HTMLAudioElement) => {
    if (seekTokenRef.current === 0) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        audio.removeEventListener('seeked', finish);
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(finish, SEEK_WAIT_MS);
      audio.addEventListener('seeked', finish);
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
    /*
     * ★ 已播完的源一律不 play()：对 ended 的 <audio> 调 play() 会**从 0 重新开始**。
     * 现场表现就是「切歌前上一首又响了一下」—— 看门狗每 1.5 秒探一次，
     * 从播完到新状态到达之间只要探到一次就会重播。
     *
     * 例外：**已经在等播放头定位**（服务端把播放头拨回头部重播同一首）——
     * 此时 ended 马上就要被 seek 清掉，等它落地照常起播即可。
     */
    if (audio.ended && seekTokenRef.current === 0) return;
    // 播放头还没拨到位（新源刚 load）就先出声会从 0 播一下再跳，等它落地
    await waitSeekReady(audio);
    if (blockedRef.current) {
      // 仍处于静音起播态：只保证没停，静音由静音 effect 管着
      if (audio.paused) {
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
  }, [waitSeekReady]);

  /**
   * 试探解除静音：只在**确有用户激活**时尝试（否则只会让 Safari 把正在播的音频暂停，
   * 再由看门狗静音重启，来回闪）。
   */
  const tryUnlock = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !blockedRef.current) return;
    // 播完了就别再试：play() 会让它从头重播（同 ensurePlaying 的处理）
    if (audio.ended) return;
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

  /**
   * 对齐播放头：元数据没就绪就等 `loadedmetadata` 再拨。
   *
   * <p>同时登记一枚令牌（{@link seekTokenRef}），让 {@link ensurePlaying} 知道
   * 「这次定位还没落地」——否则会在定位生效前就先出声，从 0 播一下再跳过去。
   * 目标与当前位置等值时浏览器可能压根不发 `seeked`，所以另配超时兜底。
   */
  const seekTo = useCallback((audio: HTMLAudioElement, target: number) => {
    const token = seekTokenRef.current + 1;
    seekTokenRef.current = token;
    const settle = () => {
      if (seekTokenRef.current === token) seekTokenRef.current = 0;
    };
    audio.addEventListener('seeked', settle, { once: true });
    window.setTimeout(settle, SEEK_WAIT_MS);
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

  /**
   * 预取下一首。
   *
   * <p>切歌的空白几乎全花在「新曲目下载 + 缓冲」上：本地已缓存实测 ~500ms，现场未缓存时
   * 能到 3~5 秒。这里提前把下一首拉一遍，让浏览器把它写进 HTTP 缓存
   * （媒体响应带 `cache-control: max-age=604800`），真正切过去时只剩解码。
   *
   * <p>★ 不能用「游离 `<audio preload='auto'>`」：实测 Chrome 对**没有播放意图**的
   * audio 元素只取 300 字节头部（`transferSize=300`），正文一点不缓冲，等于没预热。
   * 必须用 `fetch` 把它完整读一遍，响应才会进缓存。
   *
   * <p>地址由服务端在快照里给出（`nextUrl`，只有顺序播放模式有值）。客户端不自己猜歌单顺序——
   * 猜错就是白下 9 MB，还可能把带宽从正在播的那首那儿抢走。
   */
  useEffect(() => {
    if (!ready || !nextUrl) return undefined;
    const abs = mediaUrl(nextUrl);
    // 正在播的就是它（单曲歌单）：没必要再拉一份
    if (abs === audioRef.current?.getAttribute('src')) return undefined;
    const ctl = new AbortController();
    // 等几秒再拉：别跟「刚起播这一首」的首包抢带宽
    const timer = window.setTimeout(() => {
      void fetch(abs, { signal: ctl.signal })
        .then((res) => (res.ok ? res.blob() : null))
        .catch(() => null); // 预取失败无所谓，切歌时照常加载
    }, PREFETCH_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      ctl.abort();
    };
  }, [ready, nextUrl]);

  /** 歌单拼接键：数组引用每次渲染都变，用字符串当依赖，避免 effect 反复重跑 */
  const playlistKey = (playlist ?? []).filter(Boolean).join('|');

  /**
   * 后台把**整个歌单**预热一遍。
   *
   * <p>「预取下一首」只解决自动切歌；现场更常见的是司仪在列表里随手点某一首——
   * 那一首可能排在歌单第 4 位、从没被预取过，点下去要等整首 9 MB 下载完才出声。
   * 这里按歌单顺序逐首拉进 HTTP 缓存，点哪首都是现成的。
   *
   * <p>顺序拉、每首之间留 {@link PREFETCH_GAP_MS}，不和正在播的那首抢带宽；
   * 已在缓存里的地址几乎瞬时返回（`transferSize=0`），重复执行也便宜。
   *
   * <p>★ 必须消费响应体（`blob()`）才会真正写入 HTTP 缓存 —— 只 `await fetch()` 的话
   * 浏览器会认为没人要这份内容，在 GC 时取消下载，进度看着跑完、缓存里一个字节都没有。
   */
  useEffect(() => {
    if (!ready || !playlistKey) return undefined;
    const urls = playlistKey.split('|');
    const ctl = new AbortController();
    let stopped = false;
    (async () => {
      for (const raw of urls) {
        if (stopped) return;
        const abs = mediaUrl(raw);
        // 正在播的那首不用再拉
        if (abs === audioRef.current?.getAttribute('src')) continue;
        try {
          const res = await fetch(abs, { signal: ctl.signal });
          if (res.type !== 'opaque' && res.ok) await res.blob();
        } catch {
          // 被取消 / 网络抖动：不影响播放，切歌时照常加载
        }
        if (stopped) return;
        await new Promise((r) => window.setTimeout(r, PREFETCH_GAP_MS));
      }
    })();
    return () => {
      stopped = true;
      ctl.abort();
    };
  }, [ready, playlistKey]);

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
      endedAtRef.current = 0;
      markBlocked(false);
      report();
      return;
    }
    const abs = mediaUrl(url);
    // 用 getAttribute 比较而不是 audio.src：后者会被浏览器补成绝对地址，比不准
    if (audio.getAttribute('src') !== abs) {
      // 换源前先停：即使同一个 src 被重新赋值，也绝不让上一首的残余声音漏出来
      audio.pause();
      audio.src = abs;
      endedAtRef.current = 0;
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
      /*
       * ★ 本地已经播完就别再纠偏。
       *
       * 播完到服务端切歌广播到达之间（慢网络下可能好几秒），服务端推算值还在往前走、
       * 已经越过片尾；这里一 seek 过去（浏览器把 currentTime 钳到 duration）就会把
       * `ended` 清成 false，看门狗下一轮就把它当成「卡住了暂停」重新起播 ——
       * 现场听到的就是「切歌前又响一下（在片尾，几乎无声的一下）+ 立刻再 ended」。
       */
      if (audio.ended) return;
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
      /*
       * ★ 「播完」不是故障，绝不在这里 play()。
       *
       * 对已经 ended 的 <audio> 调 play() 会**从 0 重新开始播**——看门狗 1.5 秒探一次，
       * 从播完到新状态到达之间只要探到一次，现场就会听到「切歌前上一首又响了一下」。
       * 正确做法：把「播完了」再报一次，让服务端切歌；长时间仍没动静说明广播丢了。
       */
      if (audio.ended) {
        if (!endedAtRef.current) endedAtRef.current = Date.now();
        if (Date.now() - endedAtRef.current > ENDED_REPORT_RETRY_MS) {
          endedAtRef.current = Date.now();
          onEndedRef.current?.();
        }
        return;
      }
      endedAtRef.current = 0;
      if (audio.paused) void ensurePlaying();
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
        endedAtRef.current = Date.now();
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
