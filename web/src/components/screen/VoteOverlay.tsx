'use client';

import { useEffect, useRef, useState } from 'react';
import { asData, subscribe } from '@/lib/ws';
import { WS_CODE } from '@/types/api';
import type { VoteState } from '@/types/models';

/**
 * 宽松载荷：WS 上的 JSON 可能缺字段（老后端 / 网关改写），先按「可能缺」的形状接住，
 * 下面再逐字段归一成完整的 {@link VoteState} —— 直接断言成 VoteState 只是把风险藏起来。
 */
type VotePayload = Partial<VoteState>;

/** 本地倒计时刷新间隔。服务端 2 秒才心跳重播一次，2 秒的刻度配倒计时太粗，所以本地推算 */
const TICK_MS = 500;

/**
 * 柱子最小可见宽度（百分比）。
 *
 * 票数全为 0（刚开局还没人投）时 `countA/(countA+countB)` 会除零，
 * 直接拿 NaN 当宽度会让柱子消失；两侧都给同一条最小宽度，
 * 观众看到的是「两条空柱」而不是「画面缺了一块」。
 */
const MIN_BAR_PCT = 6;

/**
 * 大屏心动投票（WS code 26）。
 *
 * <h3>为什么是两根横条而不是饼图</h3>
 * 大屏是**远看**的：两根横条的长短差在十米外也一眼可读，百分比数字反而只是辅助。
 * 而且长条随票数增长是「长出来」的动感，比饼图转角度更适合现场气氛。
 *
 * <h3>显隐看三个条件：active / enabled / roundId</h3>
 * `active=false` = 服务端没有进行中的话题；`enabled=false` = 站点开关关掉；`roundId=0` = 从未开过。
 * 任一成立整层不显示 —— 现场不该常年挂着一块空投票板。
 *
 * <h3>倒计时为什么在客户端算</h3>
 * 服务端只在有变化时推（外加每 2 秒心跳重播），拿 2 秒的刻度画每秒倒计时会一跳一跳。
 * 所以状态只给 `endAt`（服务端时钟）与 `serverTs`（服务端当前时刻），
 * 客户端用两者的差值把本机时钟校正后再本地推算 —— 本机时间被改过也不会算歪。
 */
export default function VoteOverlay() {
  const [state, setState] = useState<VoteState | null>(null);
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
        if (message.code !== WS_CODE.VOTE || message.data == null) return;
        // ⚠️ `message.data` 是**第二层 JSON 字符串**，必须再解一次：
        // 直接 `as VotePayload` 硬转不报错，字段却全是 undefined —— 症状是「点了没反应」。
        const payload = asData<VotePayload>(message.data);
        if (!payload || typeof payload.roundId !== 'number') return;
        // 时钟偏移只信「服务端相对本机的差」：本机时间被改过也不会把倒计时算歪
        offsetRef.current = Number(payload.serverTs || Date.now()) - Date.now();
        setState({
          roundId: Number(payload.roundId) || 0,
          running: Boolean(payload.running),
          enabled: payload.enabled !== false,
          active: Boolean(payload.active),
          startAt: Number(payload.startAt) || 0,
          endAt: Number(payload.endAt) || 0,
          serverTs: Number(payload.serverTs) || Date.now(),
          durationSec: Number(payload.durationSec) || 30,
          question: String(payload.question ?? ''),
          optionA: String(payload.optionA ?? ''),
          optionB: String(payload.optionB ?? ''),
          countA: Number(payload.countA) || 0,
          countB: Number(payload.countB) || 0,
          totalCount: Number(payload.totalCount) || 0,
          revealed: Boolean(payload.revealed),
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

  const countA = state?.countA ?? 0;
  const countB = state?.countB ?? 0;
  // 分母自己加，不直接用 totalCount：两个口径偶尔不一致时，柱子与百分比至少**互相自洽**
  const sum = countA + countB;
  const pctA = sum > 0 ? Math.round((countA / sum) * 100) : 0;
  const pctB = sum > 0 ? 100 - pctA : 0;
  const widthA = sum > 0 ? Math.max(MIN_BAR_PCT, pctA) : MIN_BAR_PCT;
  const widthB = sum > 0 ? Math.max(MIN_BAR_PCT, pctB) : MIN_BAR_PCT;
  // 平票时两边都不高亮：硬选一边等于宣布一个不存在的胜者
  const winA = Boolean(state?.revealed) && countA > countB;
  const winB = Boolean(state?.revealed) && countB > countA;
  const on = Boolean(state && state.enabled && state.active && state.roundId > 0);

  return (
    <section
      className={`vote-layer${on ? ' is-on' : ''}`}
      data-testid="vote-layer"
      data-on={on ? '1' : '0'}
      data-active={state?.active ? '1' : '0'}
      data-enabled={state?.enabled === false ? '0' : '1'}
      data-round={state?.roundId ?? 0}
      data-left={leftSec}
      data-revealed={state?.revealed ? '1' : '0'}
      aria-hidden={!on}
    >
      <div className="vote-head">
        <span className="vote-title">心动投票</span>
        <span className="vote-total">{state?.totalCount ?? 0} 票</span>
      </div>

      <div className="vote-question">{state?.question ?? ''}</div>

      <div className="vote-bars">
        <div className={`vote-row${winA ? ' is-win' : ''}`}>
          <div className="vote-track">
            <div className="vote-fill" style={{ width: `${widthA}%` }} />
            <span className="vote-text">{state?.optionA ?? ''}</span>
            <span className="vote-num">
              {countA} · {pctA}%
            </span>
          </div>
        </div>
        <div className={`vote-row${winB ? ' is-win' : ''}`}>
          <div className="vote-track">
            <div className="vote-fill" style={{ width: `${widthB}%` }} />
            <span className="vote-text">{state?.optionB ?? ''}</span>
            <span className="vote-num">
              {countB} · {pctB}%
            </span>
          </div>
        </div>
      </div>

      <div className="vote-bar">
        <div className="vote-bar-fill" style={{ width: `${state?.running ? progress : 100}%` }} />
      </div>
      <div className="vote-foot">
        {state?.running ? `本轮还剩 ${leftSec} 秒` : state?.revealed ? '结果已揭晓' : '本轮已结束'}
      </div>
    </section>
  );
}
