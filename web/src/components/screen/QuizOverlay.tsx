'use client';

import { useEffect, useRef, useState } from 'react';
import { asData, subscribe } from '@/lib/ws';
import { WS_CODE } from '@/types/api';
import type { QuizRow, QuizState } from '@/types/models';

/**
 * 宽松载荷：WS 上的 JSON 可能缺字段（老后端 / 网关改写），先按「可能缺」的形状接住，
 * 下面再逐字段归一成完整的 {@link QuizState} —— 直接断言成 QuizState 只是把风险藏起来。
 */
type QuizPayload = Partial<QuizState>;

/** 答对榜展示前几名：一屏放得下，也不会盖住照片墙 */
const SHOW_TOP = 8;

/** 本地倒计时刷新间隔。服务端 2 秒才心跳重播一次，2 秒的刻度配倒计时太粗，所以本地推算 */
const TICK_MS = 500;

/** 选项前缀：A/B/C/D（后端只给下标，字母是纯展示） */
const OPTION_LABELS = ['A', 'B', 'C', 'D'];

/**
 * 大屏默契问答（WS code 24）。
 *
 * <h3>为什么它是一块居中卡片</h3>
 * 与摇一摇不同，问答是**一次性**的环节：题目必须让全场同时读得到，所以占中央偏上；
 * 答对榜只是它的附属信息，放在卡片下方而不是另开一条侧栏。
 *
 * <h3>显隐看三个条件：active / enabled / roundId</h3>
 * `active=false` = 服务端没有可展示的题；`enabled=false` = 站点开关关掉；
 * `roundId=0` = 从未开过题。任一成立就整层不显示 ——
 * 现场不该常年挂着一张空题卡，司仪也因此不必管这个开关。
 *
 * <h3>倒计时为什么在客户端算</h3>
 * 服务端只在有变化时推（外加每 2 秒心跳重播），拿 2 秒的刻度画每秒倒计时会一跳一跳。
 * 所以状态只给 `endAt`（服务端时钟）与 `serverTs`（服务端当前时刻），
 * 客户端用两者的差值把本机时钟校正后再本地推算 —— 本机时间被改过也不会算歪。
 */
export default function QuizOverlay() {
  const [state, setState] = useState<QuizState | null>(null);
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
        if (message.code !== WS_CODE.QUIZ || message.data == null) return;
        // ⚠️ `message.data` 是**第二层 JSON 字符串**，必须再解一次：
        // 直接 `as QuizPayload` 硬转不报错，字段却全是 undefined —— 症状是「点了没反应」。
        const payload = asData<QuizPayload>(message.data);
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
          options: Array.isArray(payload.options) ? payload.options.map(String) : [],
          revealed: Boolean(payload.revealed),
          answerIndex: Number.isFinite(Number(payload.answerIndex)) ? Number(payload.answerIndex) : -1,
          total: Number(payload.total) || 0,
          correctCount: Number(payload.correctCount) || 0,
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

  const rows: QuizRow[] = (state?.ranking ?? []).slice(0, SHOW_TOP);
  const options: string[] = state?.options ?? [];
  const on = Boolean(state && state.enabled && state.active && state.roundId > 0);

  return (
    <section
      className={`quiz-layer${on ? ' is-on' : ''}`}
      data-testid="quiz-layer"
      data-on={on ? '1' : '0'}
      data-active={state?.active ? '1' : '0'}
      data-enabled={state?.enabled === false ? '0' : '1'}
      data-round={state?.roundId ?? 0}
      data-left={leftSec}
      data-revealed={state?.revealed ? '1' : '0'}
      aria-hidden={!on}
    >
      <div className="quiz-head">
        <span className="quiz-title">默契问答</span>
        <span className="quiz-total">
          {state?.total ?? 0} 人答题 · {state?.correctCount ?? 0} 人答对
        </span>
      </div>

      <div className="quiz-question">{state?.question ?? ''}</div>

      <div className="quiz-options">
        {options.map((text, index) => (
          <div
            className={`quiz-option${state?.revealed && index === state.answerIndex ? ' is-correct' : ''}`}
            key={`${index}-${text}`}
          >
            <span className="quiz-option-key">{OPTION_LABELS[index] ?? String(index + 1)}</span>
            <span className="quiz-option-text">{text}</span>
          </div>
        ))}
      </div>

      <div className="quiz-board">
        <div className="quiz-board-title">答对榜</div>
        {rows.length > 0 ? (
          rows.map((row) => (
            <div className="quiz-row" key={`${row.rank}-${row.nickName}`}>
              <span className={`quiz-rank${row.rank <= 3 ? ' is-top' : ''}`}>{row.rank}</span>
              {row.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="quiz-avatar" src={row.avatarUrl} alt="" />
              ) : (
                <span className="quiz-avatar" aria-hidden="true" />
              )}
              <span className="quiz-nick">{row.nickName}</span>
              {/* 后端 `seconds` 是 double（毫秒级计时归一成秒），直接打印会出现 3.2700001 这种数 */}
              <span className="quiz-sec">{row.seconds.toFixed(1)} 秒</span>
            </div>
          ))
        ) : (
          /* 榜单为空也要占住版位：不然「有人答题 → 第一名出现」那一帧会把整张卡片顶高一截 */
          <div className="quiz-empty">还没有人答对</div>
        )}
      </div>

      <div className="quiz-bar">
        <div className="quiz-bar-fill" style={{ width: `${state?.running ? progress : 100}%` }} />
      </div>
      <div className="quiz-foot">
        {state?.running ? `本轮还剩 ${leftSec} 秒` : '本轮已结束'}
      </div>
    </section>
  );
}
