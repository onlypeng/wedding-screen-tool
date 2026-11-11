'use client';

import { useEffect, useRef, useState } from 'react';
import { subscribe } from '@/lib/ws';
import { WS_CODE } from '@/types/api';
import type { ShakeRow, ShakeState } from '@/types/models';

/**
 * 宽松载荷：WS 上的 JSON 可能缺字段（老后端 / 网关改写），先按「可能缺」的形状接住，
 * 下面再逐字段归一成完整的 {@link ShakeState} —— 直接断言成 ShakeState 只是把风险藏起来。
 */
type ShakePayload = Partial<ShakeState>;

/** 面板上展示前几名：一屏放得下，也不会盖住照片墙 */
const SHOW_TOP = 8;

/** 本地倒计时刷新间隔。服务端 2 秒才心跳重播一次，2 秒的刻度配倒计时太粗，所以本地推算 */
const TICK_MS = 500;

/**
 * 大屏摇一摇榜单（WS code 23）。
 *
 * <h3>为什么它是一块「侧栏」而不是像祝福那样的居中卡片</h3>
 * 摇一摇是**持续进行**的集体游戏（自动循环的短轮次），不是一次性事件 ——
 * 整屏遮挡会让人没法看照片，而它本身的信息量（谁在前八名）只值一条侧栏。
 *
 * <h3>显隐只有一个依据：state.active</h3>
 * `active` = 本轮有人摇过。静默的现场不该常年挂着一块空榜单，而「有人摇就自动出现」
 * 让司仪完全不必管这个开关。另外还要 `enabled` —— 站点开关关掉时服务端会下发
 * `active=false, enabled=false`，面板随之收掉。
 *
 * <h3>倒计时为什么在客户端算</h3>
 * 服务端只在有变化时推（外加每 2 秒心跳重播），拿 2 秒的刻度画每秒倒计时会一跳一跳。
 * 所以状态只给 `endAt`（服务端时钟）与 `serverTs`（服务端当前时刻），
 * 客户端用两者的差值把本机时钟校正后再本地推算 —— 本机时间被改过也不会算歪。
 */
export default function ShakeOverlay() {
  const [state, setState] = useState<ShakeState | null>(null);
  /** 剩余秒数（本地推算） */
  const [leftSec, setLeftSec] = useState(0);
  /** 剩余比例（0–100，进度条宽度） */
  const [progress, setProgress] = useState(0);
  /** 服务端时钟 - 本机时钟（毫秒） */
  const offsetRef = useRef(0);

  // 收状态
  useEffect(
    () =>
      subscribe((message) => {
        if (message.code !== WS_CODE.SHAKE || message.data == null) return;
        let payload: ShakePayload;
        try {
          payload =
            typeof message.data === 'string'
              ? (JSON.parse(message.data) as ShakePayload)
              : (message.data as ShakePayload);
        } catch {
          // 坏数据丢掉，沿用上一份状态（绝不让它把大屏打白）
          return;
        }
        if (!payload || typeof payload.roundId !== 'number') return;
        // 时钟偏移只信「服务端相对本机的差」：本机时间被改过也不会把倒计时算歪
        offsetRef.current = Number(payload.serverTs || Date.now()) - Date.now();
        setState({
          roundId: Number(payload.roundId) || 0,
          running: Boolean(payload.running),
          enabled: payload.enabled !== false,
          // 手动开轮模式下「下一轮」不会自己来，底部文案要据此改口（见下方 foot）
          manual: Boolean(payload.manual),
          active: Boolean(payload.active),
          startAt: Number(payload.startAt) || 0,
          endAt: Number(payload.endAt) || 0,
          serverTs: Number(payload.serverTs) || Date.now(),
          durationSec: Number(payload.durationSec) || 30,
          total: Number(payload.total) || 0,
          totalCount: Number(payload.totalCount) || 0,
          ranking: Array.isArray(payload.ranking) ? payload.ranking : [],
        });
      }),
    [],
  );

  // 本地倒计时：只在「显示值真的变了」时才 setState，否则每 500ms 都会白重渲染一次
  useEffect(() => {
    if (!state) return undefined;
    const duration = Math.max(1, Number(state.durationSec) || 30) * 1000;
    const compute = () => {
      const left = state.running
        ? Math.max(0, Number(state.endAt || 0) - (Date.now() + offsetRef.current))
        : 0;
      const sec = Math.ceil(left / 1000);
      const pct = Math.max(0, Math.min(100, Math.round((left / duration) * 100)));
      setLeftSec((prev) => (prev === sec ? prev : sec));
      setProgress((prev) => (prev === pct ? prev : pct));
    };
    compute();
    const timer = window.setInterval(compute, TICK_MS);
    return () => window.clearInterval(timer);
  }, [state]);

  const rows: ShakeRow[] = (state?.ranking ?? []).slice(0, SHOW_TOP);
  const on = Boolean(state && state.enabled && state.active && rows.length > 0);

  return (
    <aside
      className={`shake-layer${on ? ' is-on' : ''}`}
      data-testid="shake-layer"
      data-on={on ? '1' : '0'}
      data-active={state?.active ? '1' : '0'}
      data-enabled={state?.enabled === false ? '0' : '1'}
      data-round={state?.roundId ?? 0}
      data-left={leftSec}
      aria-hidden={!on}
    >
      <div className="shake-head">
        <span className="shake-title">摇一摇榜</span>
        <span className="shake-total">{state?.total ?? 0} 人 · {state?.totalCount ?? 0} 次</span>
      </div>

      <div className="shake-rows">
        {rows.map((row) => (
          <div className="shake-row" key={`${row.rank}-${row.nickName}`}>
            <span className={`shake-rank${row.rank <= 3 ? ' is-top' : ''}`}>{row.rank}</span>
            {row.avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="shake-avatar" src={row.avatarUrl} alt="" />
            ) : (
              <span className="shake-avatar" aria-hidden="true" />
            )}
            <span className="shake-nick">{row.nickName}</span>
            <span className="shake-times">{row.count}</span>
          </div>
        ))}
      </div>

      {/* 进度条与文案由「本轮是否进行中」决定：结算期榜单冻结着给全场看几秒 */}
      <div className="shake-bar">
        <div className="shake-bar-fill" style={{ width: `${state?.running ? progress : 100}%` }} />
      </div>
      {/*
        底部文案三档，别合并：手动模式下「马上开始下一轮」是一句兑现不了的承诺 ——
        司仪不点开始，这张榜单会一直挂在这里（那正是手动模式想要的效果）。
        写死一句自动模式的文案，现场就会对着不动的榜单以为卡住了。
      */}
      <div className="shake-foot">
        {state?.running
          ? `本轮还剩 ${leftSec} 秒`
          : state?.manual
            ? '本轮结束 · 等主持人开始下一轮'
            : '本轮结束 · 马上开始下一轮'}
      </div>
    </aside>
  );
}
