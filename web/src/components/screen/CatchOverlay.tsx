'use client';

import { useEffect, useRef, useState } from 'react';
import { asData, subscribe } from '@/lib/ws';
import { WS_CODE } from '@/types/api';
import type { CatchRow, CatchState } from '@/types/models';

/**
 * 宽松载荷：WS 上的 JSON 可能缺字段（老后端 / 网关改写），先按「可能缺」的形状接住，
 * 下面再逐字段归一成完整的 {@link CatchState} —— 直接断言成 CatchState 只是把风险藏起来。
 */
type CatchPayload = Partial<CatchState>;

/** 福气榜展示前几名：一屏放得下，也不会盖住照片墙 */
const SHOW_TOP = 8;

/** 本地倒计时刷新间隔。服务端 2 秒才心跳重播一次，2 秒的刻度配倒计时太粗，所以本地推算 */
const TICK_MS = 500;

/**
 * 大屏接福气（WS code 25）。
 *
 * <h3>版式刻意与摇一摇同款：右侧竖条</h3>
 * 接福气与摇一摇是同一类玩法 —— **持续进行**的集体游戏，不是一次性事件。
 * 整屏遮挡会让人没法看照片，而它的信息量（谁接得最多）只值一条侧栏。
 *
 * <h3>显隐看三个条件：active / enabled / roundId</h3>
 * `active=false` = 本轮没人接 / 服务端没开；`enabled=false` = 站点开关关掉；`roundId=0` = 从未开轮。
 * 任一成立整层不显示 —— 静默的现场不该常年挂着一块空榜单。
 *
 * <h3>倒计时为什么在客户端算</h3>
 * 服务端只在有变化时推（外加每 2 秒心跳重播），拿 2 秒的刻度画每秒倒计时会一跳一跳。
 * 所以状态只给 `endAt`（服务端时钟）与 `serverTs`（服务端当前时刻），
 * 客户端用两者的差值把本机时钟校正后再本地推算 —— 本机时间被改过也不会算歪。
 */
export default function CatchOverlay() {
  const [state, setState] = useState<CatchState | null>(null);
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
        if (message.code !== WS_CODE.CATCH || message.data == null) return;
        // ⚠️ `message.data` 是**第二层 JSON 字符串**，必须再解一次：
        // 直接 `as CatchPayload` 硬转不报错，字段却全是 undefined —— 症状是「点了没反应」。
        const payload = asData<CatchPayload>(message.data);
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

  const rows: CatchRow[] = (state?.ranking ?? []).slice(0, SHOW_TOP);
  const on = Boolean(state && state.enabled && state.active && state.roundId > 0);

  return (
    <aside
      className={`catch-layer${on ? ' is-on' : ''}`}
      data-testid="catch-layer"
      data-on={on ? '1' : '0'}
      data-active={state?.active ? '1' : '0'}
      data-enabled={state?.enabled === false ? '0' : '1'}
      data-round={state?.roundId ?? 0}
      data-left={leftSec}
      aria-hidden={!on}
    >
      {/* 顶部一行就把「还剩多久 / 全场接到多少」说清楚：竖条很窄，别让眼睛来回找 */}
      <div className="catch-head">
        <span className="catch-title">接福气榜</span>
        <span className="catch-total">
          {state?.total ?? 0} 人 · 全场 {state?.totalCount ?? 0} 个
        </span>
      </div>
      <div className="catch-timer">
        {state?.running ? `本轮还剩 ${leftSec} 秒` : '本轮已结束'}
      </div>

      <div className="catch-rows">
        {rows.length > 0 ? (
          rows.map((row) => (
            <div className={`catch-row${row.rank === 1 ? ' is-first' : ''}`} key={`${row.rank}-${row.nickName}`}>
              <span className={`catch-rank${row.rank <= 3 ? ' is-top' : ''}`}>{row.rank}</span>
              {row.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="catch-avatar" src={row.avatarUrl} alt="" />
              ) : (
                <span className="catch-avatar" aria-hidden="true" />
              )}
              <span className="catch-nick">{row.nickName}</span>
              <span className="catch-count">{row.count}</span>
            </div>
          ))
        ) : (
          /* 榜单为空也要占住版位：不然「第一个福气被接到」那一帧会把整条榜顶高一截 */
          <div className="catch-empty">还没有人接到福气</div>
        )}
      </div>

      <div className="catch-bar">
        <div className="catch-bar-fill" style={{ width: `${state?.running ? progress : 100}%` }} />
      </div>
    </aside>
  );
}
