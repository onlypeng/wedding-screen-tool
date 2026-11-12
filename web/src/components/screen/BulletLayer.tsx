'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { asData, onOpen, subscribe } from '@/lib/ws';
import { getRecentBullets } from '@/lib/screenApi';
import { WS_CODE } from '@/types/api';
import type { BulletPayload } from '@/types/models';

interface BulletItem extends BulletPayload {
  /** 本地自增唯一 key */
  id: number;
  /** 轨道纵坐标（px，已按屏幕等比换算） */
  top: number;
  /** 单条弹幕滚动时长（秒） */
  duration: number;
}

/** 复刻 Bullet.vue 的 7 条随机轨道 [0,100,200,300,400,500,600]（单位：设计单位，非 px） */
const TRACK_COUNT = 7;
/** 轨道高度（设计单位）：1920×1080 下 100px ÷ 19.2 = 5.2083 */
const TRACK_UNITS = 100 / 19.2;
/** 滚动速度（设计单位/秒）：1920×1080 下 1000px/s ÷ 19.2 = 52.083 —— 与原观感一致 */
const SPEED_UNITS = 1000 / 19.2;
/** 量不到 CSS 设计单位时的兜底：1920×1080 的基准值 */
const UNIT_FALLBACK = 19.2;
/** 同时最多保留的弹幕条数：婚礼可能连跑一整天，不设上限会越飘越卡 */
const MAX_BULLETS = 40;
/** 单条最短在屏时长（秒）：太短会一闪而过，看不清写的是什么 */
const MIN_DURATION = 6;
/** 正文字号（设计单位）＝ 1.6 unit，见 globals.css 的 .bullet-text */
const FONT_UNITS = 1.6;
/** 昵称最多占 10em（`.bullet-nick` 的 max-width），换算成设计单位 */
const NICK_MAX_UNITS = 10 * FONT_UNITS;
/** 头像 + 内外边距 + 昵称与正文间距的固定开销（设计单位） */
const CHROME_UNITS = 6.3;
/**
 * 同轨道安全间隔（秒）：上一条的**尾巴完全离开右边缘**之后再多留这么点。
 *
 * <p>只按「整条时长」算间隔是不够的：一条走完要 6 秒，但它的尾巴在 1 秒后就已经进屏了，
 * 中间这 5 秒完全可以放下一条。所以间隔要按「自身宽度占整段行程的比例」折算。
 */
const TRACK_SAFE_GAP = 0.35;
/** 回放逐条投放的间隔（毫秒）：一次性全塞进去会糊成一坨，逐条才有「弹幕飘来」的观感 */
const REPLAY_INTERVAL_MS = 520;
/** 回放去重窗口（毫秒）：这段时间内播过的同一条，重连时不再重复放 */
const DEDUPE_WINDOW_MS = 3 * 60 * 1000;
/** 回放请求节流（毫秒）：WS 频繁抖动时不要每次都打一遍接口 */
const REPLAY_THROTTLE_MS = 60 * 1000;

/** 一条弹幕的估算宽度（设计单位）：用于算滚动时长与同轨道间隔 */
function estimateWidthUnits(payload: BulletPayload): number {
  const nick = payload.nickName ?? '';
  const text = payload.text ?? '';
  // 昵称会被 CSS 截断到 10em，估算同样要截，否则超长昵称会让这一条算得异常慢
  let units = 0;
  for (const ch of nick) units += /[\u0000-\u00ff]/.test(ch) ? 0.8 : FONT_UNITS;
  units = Math.min(units, NICK_MAX_UNITS) + FONT_UNITS * 0.6; // + 昵称后的冒号
  for (const ch of text) units += /[\u0000-\u00ff]/.test(ch) ? 0.8 : FONT_UNITS;
  return CHROME_UNITS + units;
}

/** 去重键：同一个人发的同一句话视为同一条 */
function textKey(payload: BulletPayload): string {
  return `${payload.nickName ?? ''}\u0000${payload.text ?? ''}`;
}

interface BulletLayerProps {
  /** 弹幕是否开放（code 6 开关 / screen-state 拉齐；false 时清空并拒收在途弹幕） */
  enabled: boolean;
  /** 清屏信号：父级收到 code 3 时自增，触发本层清空当前飘动弹幕 */
  clearSignal: number;
}

/**
 * 大屏弹幕层。
 *
 * <p>复刻 bigScreen/src/components/Bullet.vue，并补齐三处现场必需的行为：
 *
 * - **code 1 收弹幕**：`data` 为 BulletPayload 的 JSON 字符串（经 `asData` 解信封第二层）；
 * - **code 3 清屏**：由父级递增 `clearSignal` 驱动，立即清空正在飘的一屏；
 * - **code 6 开关**：由父级下发 `enabled`，静默时清空并丢弃在途弹幕；重新开放时补一次回放。
 *
 * <h3>轨道分配：从「随机」改成「避让」</h3>
 * 原实现是 `Math.floor(Math.random() * 7)`。弹幕稀疏时看不出问题，但敬酒、抽奖这类环节
 * 几十个人同时发，随机算法必然把两条塞进同一条轨道——它们速度相近、间距为零，就叠在一起，
 * 现场看上去是一团糊字。这里改成记录每条轨道的「可再出发时刻」，永远选最早空出来的那条；
 * 7 条都占着就把弹幕先排进队列，等有轨道空出来再放。
 *
 * <h3>刷新 / 重连回放</h3>
 * 实时弹幕只投给「当时在线」的连接，屏幕刷新、切全屏、Wi-Fi 抖动期间的弹幕本来会永久丢失。
 * 现在每次连上（首开 + 重连）都向 `/bullet/recent` 要最近 20 条，逐条补放；
 * 3 分钟内已经播过的同一条会被去重，所以短暂重连不会把看过的内容再刷一遍。
 *
 * <h3>等比适配</h3>
 * 字号与头像由 CSS 按设计单位 `--u` 缩放，但**轨道位置与滚动速度在 JS 里算**，
 * 两者必须同单位，否则屏幕一大弹幕就全挤在顶部一小条、且相对移动变慢。
 * 这里不重抄公式，而是用一个探针元素把 `--u` 直接量成像素：公式只有一处（CSS）。
 */
export default function BulletLayer({ enabled, clearSignal }: BulletLayerProps) {
  const [bullets, setBullets] = useState<BulletItem[]>([]);
  const idRef = useRef(0);
  /** 供 WS 回调读取最新开关状态（回调只在挂载时注册一次） */
  const enabledRef = useRef(enabled);
  /** 探针：高度 = 1 个设计单位，用来把 CSS 变量量成 px */
  const probeRef = useRef<HTMLDivElement>(null);
  const unitRef = useRef(0);
  /** 等待上屏的弹幕（7 条轨道都占满时在这里排队） */
  const queueRef = useRef<BulletPayload[]>([]);
  /** 每条轨道的「可再出发时刻」（performance.now() 毫秒基准） */
  const trackFreeAtRef = useRef<number[]>(new Array(TRACK_COUNT).fill(0));
  /** 队列泵定时器 */
  const pumpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 回放的逐条投放定时器（清屏/静默时要一起撤掉） */
  const replayTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());
  /** 去重表：文本键 → 最近一次上屏时刻 */
  const lastShownAtRef = useRef<Map<string, number>>(new Map());
  /** 上次拉回放的时刻（节流用）。初值必须是 -Infinity：`performance.now()` 从页面加载起算，
   *  用 0 当初值会让「打开后 60 秒内的第一次回放」被自己挡掉——恰是刷新后最需要回放的那一次 */
  const lastReplayAtRef = useRef(-Infinity);

  /** 读取并缓存「1 个设计单位 = 多少 px」；量不到时回落到设计基准值 */
  const unitPx = useCallback(() => {
    const probe = probeRef.current;
    if (probe) {
      const h = probe.offsetHeight;
      if (h > 0) unitRef.current = h;
    }
    return unitRef.current || UNIT_FALLBACK;
  }, []);

  /**
   * 队列泵：在有空闲轨道时把排队的弹幕放上屏。
   *
   * <p>用「具名函数表达式」是为了让 setTimeout 能引用它自己——队列里还有弹幕、
   * 但 7 条轨道都还在占用时，要等到最早空出的那一刻再跑一轮。
   */
  const pump = useCallback(
    function pumpFn() {
      if (typeof window === 'undefined') return;
      if (pumpTimerRef.current) {
        clearTimeout(pumpTimerRef.current);
        pumpTimerRef.current = null;
      }
      const unit = unitPx();
      const trackHeight = unit * TRACK_UNITS;
      const speed = unit * SPEED_UNITS;
      const viewport = window.innerWidth;
      const now = performance.now();
      const freeAt = trackFreeAtRef.current;
      const ready: BulletItem[] = [];

      while (queueRef.current.length > 0) {
        // 选「最早空出来」的轨道（不是随机的——随机就会叠字）
        let track = 0;
        for (let i = 1; i < TRACK_COUNT; i += 1) {
          if (freeAt[i] < freeAt[track]) track = i;
        }
        // 最早的那条也还在占用 → 整队等着，别再算下去
        if (freeAt[track] > now + 16) break;

        const payload = queueRef.current.shift();
        if (!payload) break;
        const widthPx = estimateWidthUnits(payload) * unit;
        const distance = viewport + widthPx;
        // 距离与速度同单位 → 时长与屏幕大小无关（大屏上不会变得「慢慢爬」）
        const duration = Math.max(MIN_DURATION, distance / speed);
        /*
         * 这条的尾巴离开右边缘需要走 widthPx，占整段行程的比例 × 时长 = 「下一条可以出发」的秒数。
         * ★ 单位陷阱：`freeAt` / `now` 都是**毫秒**，而 duration 是**秒** ——
         *   漏乘 1000 会让间隔从 1.4 秒变成 1.4 毫秒，表现为「同一轨道两条几乎同时出发、叠成一团」。
         */
        const gapMs = (duration * (widthPx / distance) + TRACK_SAFE_GAP) * 1000;
        freeAt[track] = now + gapMs;
        ready.push({
          id: idRef.current,
          top: track * trackHeight,
          duration,
          nickName: payload.nickName,
          url: payload.url,
          text: payload.text,
        });
        idRef.current += 1;
      }

      if (ready.length > 0) {
        setBullets((prev) => {
          const next = [...prev, ...ready];
          return next.length > MAX_BULLETS ? next.slice(next.length - MAX_BULLETS) : next;
        });
      }

      if (queueRef.current.length > 0) {
        const earliest = Math.min(...freeAt);
        pumpTimerRef.current = setTimeout(pumpFn, Math.max(16, earliest - now));
      }
    },
    [unitPx],
  );

  /** 收一条弹幕：记录上屏时刻（去重用）后入队，交给泵调度 */
  const enqueue = useCallback(
    (payload: BulletPayload) => {
      lastShownAtRef.current.set(textKey(payload), performance.now());
      queueRef.current.push(payload);
      pump();
    },
    [pump],
  );

  /** 清空：撤掉所有定时器、重置轨道与队列（清屏 / 静默都走这里） */
  const reset = useCallback(() => {
    queueRef.current = [];
    if (pumpTimerRef.current) {
      clearTimeout(pumpTimerRef.current);
      pumpTimerRef.current = null;
    }
    replayTimersRef.current.forEach((timer) => clearTimeout(timer));
    replayTimersRef.current.clear();
    trackFreeAtRef.current = new Array(TRACK_COUNT).fill(0);
    setBullets([]);
  }, []);

  /**
   * 回放最近弹幕：刷新 / 重连后把「错过的」补回来。
   *
   * <p>去重键是「昵称 + 内容」，窗口 3 分钟：短暂断线重连时几乎全部命中去重，
   * 屏上不会出现「刚看过的一批又从头飘一遍」；而真正的刷新（本地记录为空）则完整回放。
   */
  const replay = useCallback(async () => {
    if (!enabledRef.current) return;
    const now = performance.now();
    if (now - lastReplayAtRef.current < REPLAY_THROTTLE_MS) return;
    lastReplayAtRef.current = now;
    const items = await getRecentBullets();
    if (!enabledRef.current || items.length === 0) return;

    // 顺手清掉过期的去重记录，避免婚礼跑一整天后这张表越攒越大
    const shown = lastShownAtRef.current;
    shown.forEach((at, key) => {
      if (now - at > DEDUPE_WINDOW_MS) shown.delete(key);
    });

    let slot = 0;
    items.forEach((item) => {
      const key = textKey(item);
      const last = shown.get(key);
      if (last !== undefined && now - last < DEDUPE_WINDOW_MS) return;
      shown.set(key, now);
      const timer = setTimeout(() => {
        replayTimersRef.current.delete(timer);
        enqueue(item);
      }, slot * REPLAY_INTERVAL_MS);
      replayTimersRef.current.add(timer);
      slot += 1;
    });
  }, [enqueue]);

  // 开关变化：静默时把正在飘的一并清掉并清空队列，让「关闭」在视觉上立即且彻底；
  // 重新开放时补一次回放，避免开放后大屏长时间空白
  useEffect(() => {
    enabledRef.current = enabled;
    if (!enabled) {
      reset();
      return;
    }
    void replay();
  }, [enabled, reset, replay]);

  /**
   * 清屏信号：只在**值变化**时清空。
   *
   * <p>不能「挂载即清」：`clearSignal` 来自服务端运行态的 `clearSeq`，现场只要按过一次清屏，
   * 这个号就不是 0；页面上电时它从默认 0 变成真实值，会把**刚刚回放出来的那批弹幕立刻抹掉**——
   * 表现为「刷新后偶尔能看到历史弹幕、偶尔一条都没有」，取决于首屏回放与状态到达谁先谁后。
   */
  const lastClearRef = useRef(clearSignal);
  useEffect(() => {
    if (clearSignal === lastClearRef.current) return;
    lastClearRef.current = clearSignal;
    reset();
  }, [clearSignal, reset]);

  // 视口变化（全屏切换 / 换投影分辨率）后设计单位会变，重新量一次
  useEffect(() => {
    const onResize = () => unitPx();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [unitPx]);

  // WS 实时弹幕
  useEffect(() => {
    return subscribe((message) => {
      if (message.code !== WS_CODE.BULLET || message.data === null) return;
      // 静默期间到达的弹幕直接丢弃
      if (!enabledRef.current) return;
      const payload = asData<BulletPayload>(message.data);
      if (!payload || !payload.text) return;
      enqueue(payload);
    });
  }, [enqueue]);

  // 每次连上（首开 + 断线重连）补一次回放：这段时间的广播这块屏是收不到的
  useEffect(() => onOpen(() => void replay()), [replay]);

  // 卸载：只撤定时器与队列，**不 setState**（组件已经在拆了）
  useEffect(
    () => () => {
      queueRef.current = [];
      if (pumpTimerRef.current) {
        clearTimeout(pumpTimerRef.current);
        pumpTimerRef.current = null;
      }
      replayTimersRef.current.forEach((timer) => clearTimeout(timer));
      replayTimersRef.current.clear();
    },
    [],
  );

  const remove = useCallback((id: number) => {
    setBullets((prev) => prev.filter((item) => item.id !== id));
  }, []);

  return (
    // data-enabled 是给端到端脚本读的「这一层现在是开着还是收着」，
    // 光看 DOM 节点在不在判断不出来（层始终挂载，只是不再收弹幕）
    <div
      className="bullet-layer"
      data-testid="bullet-layer"
      data-enabled={enabled ? '1' : '0'}
      data-count={bullets.length}
      data-queued={queueRef.current.length}
    >
      {/* 量尺：高度 = 1 个设计单位（跟随 .screen-root 的 --u 解析），不参与视觉 */}
      <div
        ref={probeRef}
        aria-hidden="true"
        data-testid="bullet-unit-probe"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: 0,
          height: 'var(--u, 19.2px)',
          visibility: 'hidden',
          pointerEvents: 'none',
        }}
      />
      {bullets.map((bullet) => (
        <div
          key={bullet.id}
          className="bullet-item"
          style={{ top: bullet.top, animationDuration: `${bullet.duration}s` }}
          onAnimationEnd={() => remove(bullet.id)}
        >
          <div className="bullet-badge">
            {bullet.url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="bullet-avatar" src={bullet.url} alt="头像" />
            ) : (
              <div className="bullet-avatar bullet-avatar--fallback" aria-hidden="true">
                ❤
              </div>
            )}
            <div className="bullet-nick">{bullet.nickName}：</div>
            <div className="bullet-text">{bullet.text}</div>
          </div>
        </div>
      ))}
    </div>
  );
}
