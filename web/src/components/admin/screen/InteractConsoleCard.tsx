'use client';

/**
 * 互动控制台卡 —— 四款「宾客用手机参与」的玩法在这张卡里完成**当场调度**。
 *
 * <h3>为什么从「互动游戏」独立 Tab 挪进大屏控制</h3>
 * 它们本来就是现场环节的一部分：摇一摇要和弹幕 / 音乐在同一屏里决胜负
 * （致辞时该关哪个），问答 / 投票要在念完台词顺手就开始。单开一页意味着
 * 司仪要在「大屏控制」与「互动游戏」之间来回切，而仪式不会等他切回来。
 * 这张卡与音乐 / 视频控制台同形：`data-card`，一起进网格、一起被等比缩放。
 *
 * <h3>卡片上只留操作按钮，参数一律收进 ⚙ 设置弹窗</h3>
 * 现场在这里真正要做的是「开始 / 结束 / 公布 / 收起」，题目早在脑子里。
 * 若把填空题也平铺在卡上，四款玩法会把这一屏撑成两屏 —— 于是页面稀释了按钮，
 * 按钮正是这个环节唯一要秒级触达的东西。所以：上一行 = 玩法名 + 状态 + 设置入口，
 * 下一行 = 操作按钮。
 *
 * <h3>三款环节型玩法的「本轮内容」不落库</h3>
 * 设置弹窗里写的是**待发草稿**（存在本卡片里），点「开始」时才随 start 一起发出；
 * 留空 = 沿用上一轮。不存在「已保存但未开始」的歧义状态 —— 改了不点开始，什么都不会发生。
 *
 * <h3>设置弹窗为什么走 portal 而不是普通子组件</h3>
 * 这个弹层要「铺满视口」而不是被钉在卡片里。网格原先被 `ConsoleFitScale`
 * 的 `transform: scale(k)` 包着（2026-10-27 已下线），transform 会成为
 * `position: fixed` 的包含块。这里仍 `createPortal` 到 `document.body`：
 * 弹层不吃任何祖先的 transform/filter/contain，也不必把一堆 state 提到父组件去中转。
 */

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  gameCatchClear,
  gameCatchStart,
  gameCatchStop,
  gameQuizClear,
  gameQuizReveal,
  gameQuizStart,
  gameQuizStop,
  gameState,
  gameVoteClear,
  gameVoteStart,
  gameVoteStop,
  screenShakeManual,
  screenShakeReset,
  screenShakeStart,
  screenShakeStop,
  screenShakeSwitch,
} from '@/lib/adminApi';
import type { CatchState, QuizState, ShakeState, VoteState } from '@/types/models';
import type { ConsoleCtx } from './consoleTypes';
import InteractSettingsModal, {
  DEFAULT_DRAFTS,
  type GameKind,
  type InteractDrafts,
} from './InteractSettingsModal';

interface InteractConsoleCardProps {
  ctx: ConsoleCtx;
}

/** 状态轮询间隔：倒计时要用肉眼读，慢一拍就错过喊停的时机 */
const POLL_MS = 1000;

const BTN =
  'rounded border border-gray-300 px-1 py-0.5 text-[11px] leading-5 text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-40';
const BTN_PRIMARY =
  'rounded border border-rose-300 bg-rose-50 px-1 py-0.5 text-[11px] leading-5 text-rose-700 transition-colors hover:bg-rose-100 disabled:opacity-40';
const SETTINGS_BTN =
  'rounded border border-gray-300 px-1 py-0.5 text-[11px] leading-5 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700';

/** 剩余秒数：`endAt` 与 `serverTs` 都由服务端下发，本地只做减法（两端时钟差已被服务端算平） */
function leftSec(endAt: number, serverTs: number): number {
  if (!endAt || !serverTs) return 0;
  return Math.max(0, Math.round((endAt - serverTs) / 1000));
}

function splitOptions(raw: string): string[] {
  return raw
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

/** 状态徽标：三档色 —— 灰=没跑 / 玫红=跑着 / 琥珀=已结算正在展示 */
type Badge = { text: string; cls: string };

const BADGE_OFF = 'bg-gray-100 text-gray-500';

export default function InteractConsoleCard({ ctx }: InteractConsoleCardProps) {
  const { status, busy, run, refresh, showToast } = ctx;

  const [quiz, setQuiz] = useState<QuizState | null>(null);
  const [catchGame, setCatch] = useState<CatchState | null>(null);
  const [vote, setVote] = useState<VoteState | null>(null);
  /**
   * 摇一摇的轮次状态（`GET /shake/state`，公开读）。
   *
   * <p>加它只为一件事：把「▶ 新一轮 / ■ 结束」合并成一个按状态切换的按钮
   * （2026-11-07 用户「开始停止按钮合并成一个，根据状态互相切换」）。
   * 服务端状态徽标本来就有 `running`，只是此前控制台没取；不取就只能靠本地记，
   * 那会在自动循环模式下说假话（轮次自己开、自己结算）。
   */
  const [shake, setShake] = useState<ShakeState | null>(null);

  /** 三款环节型玩法的待发草稿（只活在本次挂载期间，不落库） */
  const [drafts, setDrafts] = useState<InteractDrafts>(DEFAULT_DRAFTS);
  /** 当前打开的设置弹窗属于哪个玩法（null = 都关着） */
  const [settingsKind, setSettingsKind] = useState<GameKind | null>(null);
  /** portal 需要真实 DOM：首次渲染（SSR / 水合）还没有 body 元素可用 */
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  /**
   * 三款玩法各自轮询，摇一摇走 WS 快照。
   *
   * <p>之所以是两套取数：摇一摇有 code 20 的权威快照（高频广播，由
   * `useScreenConsole` 维护），而这三款是请求-应答式的 `/{kind}/state`，
   * 没有推送通道可用。分开取，互不干扰，任一失败也不会连累另一边显示。
   */
  const poll = useCallback(async () => {
    try {
      const [q, c, v, s] = await Promise.all([
        gameState('quiz'), gameState('catch'), gameState('vote'), gameState('shake'),
      ]);
      if (q.code === 200) setQuiz(q.data as QuizState);
      if (c.code === 200) setCatch(c.data as CatchState);
      if (v.code === 200) setVote(v.data as VoteState);
      if (s.code === 200) setShake(s.data as ShakeState);
    } catch {
      // 轮询失败不打扰操作者：按钮点下去之后弹的那条 toast 才是操作结果的正式交代
    }
  }, []);

  useEffect(() => {
    void poll();
    const timer = window.setInterval(() => void poll(), POLL_MS);
    return () => window.clearInterval(timer);
  }, [poll]);

  /**
   * 统一收口：<b>无论服务端接受还是拒绝，都把它给的话原样显示出来</b>。
   *
   * <p><b>被拒时也要按成功级别弹 toast</b>：服务端在 `msg` 里写清了「为什么点不动」
   * 和「下一步该做什么」（如「第 3 轮正在进行中，请先结束本轮」），
   * 用红色错误框会让人以为操作失败，反而把处置说明盖住。只有 `code != 200` 才算真失败。
   */
  const guard = useCallback(
    async (key: string, action: () => Promise<{ code: number; msg?: string }>, fallback: string) => {
      try {
        await run(key, async () => {
          const res = await action();
          showToast(res.msg || fallback, res.code === 200 ? 'success' : 'error');
          await poll();
          await refresh();
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
      }
    },
    [run, poll, refresh, showToast],
  );

  // -------------------------------------------------------------- 摇一摇
  // 三个派生值各管一件事，千万别合成一个开关：
  //   shakeSiteOn —— 站点开关（本场提不提供这个玩法）；关着时两边按钮都应该禁用。
  //   shakeOn     —— 服务端合成的「现在能不能摇」（站点 ∧ 现场）。
  //   shakeManual —— 谁来决定下一轮何时开始（自动循环 / 手动开轮），不参与「能不能摇」。
  const shakeSiteOn = status?.shakeEnabledDefault ?? false;
  const shakeOn = status?.shakeEnabled ?? false;
  const shakeManual = status?.shakeManual ?? false;

  /**
   * 当前是否有「进行中的轮次」—— 决定那枚按钮显示「■ 结束」还是「▶ 新一轮」。
   *
   * <p>取服务端 `running`，不本地记：自动循环模式下轮次会自己开、自己结算，
   * 本地记的状态每隔 30 秒就会和现场对不上一次。
   */
  const shakeRoundOn = Boolean(shake?.running);

  const applyShakeSwitch = useCallback(
    (next: boolean) => guard('shake', () => screenShakeSwitch(next), next ? '摇一摇已开放' : '摇一摇已暂停'),
    [guard],
  );
  const applyShakeManual = useCallback(
    (next: boolean) =>
      guard('shakeMode', () => screenShakeManual(next), next ? '已切换为手动开轮' : '已切换为自动循环'),
    [guard],
  );
  const resetShake = useCallback(() => guard('shakeReset', () => screenShakeReset(), '已恢复默认'), [guard]);
  const runShakeRound = useCallback(
    (action: 'start' | 'stop') =>
      guard(
        'shakeRound',
        () => (action === 'start' ? screenShakeStart() : screenShakeStop()),
        action === 'start' ? '已开始新一轮' : '已结束本轮',
      ),
    [guard],
  );

  // -------------------------------------------------------------- 三款环节型玩法
  const startQuiz = useCallback(
    () =>
      guard(
        'quizStart',
        () =>
          gameQuizStart({
            question: drafts.quiz.question.trim() || undefined,
            options: splitOptions(drafts.quiz.options),
            answerIndex: drafts.quiz.answerIndex,
            durationSec: drafts.quiz.durationSec,
          }),
        '已开始新一轮',
      ),
    [guard, drafts.quiz],
  );
  const startCatch = useCallback(
    () => guard('catchStart', () => gameCatchStart({ durationSec: drafts.catch.durationSec }), '已开始新一轮'),
    [guard, drafts.catch.durationSec],
  );
  const startVote = useCallback(
    () =>
      guard(
        'voteStart',
        () =>
          gameVoteStart({
            question: drafts.vote.question.trim() || undefined,
            optionA: drafts.vote.optionA.trim() || undefined,
            optionB: drafts.vote.optionB.trim() || undefined,
            durationSec: drafts.vote.durationSec,
          }),
        '已发起投票',
      ),
    [guard, drafts.vote],
  );

  /** 三款玩法共用的状态徽标推导（站点未开放 > 未开始 > 进行中 > 已结算） */
  const gameBadge = (state: QuizState | CatchState | VoteState | null): Badge => {
    if (state && state.enabled === false) return { text: '站点未开放', cls: BADGE_OFF };
    if (!state || state.roundId === 0) return { text: '未开始', cls: BADGE_OFF };
    if (state.running) {
      return { text: `进行中 · 剩 ${leftSec(state.endAt, state.serverTs)}s`, cls: 'bg-rose-50 text-rose-600' };
    }
    return { text: '已结束 · 展示中', cls: 'bg-amber-50 text-amber-700' };
  };

  const shakeBadge: Badge = !shakeSiteOn
    ? { text: '站点未开放', cls: BADGE_OFF }
    : shakeOn
      ? {
          text: shakeManual ? '开放中 · 手动开轮' : '开放中 · 自动循环',
          cls: 'bg-emerald-50 text-emerald-700',
        }
      : { text: '已暂停', cls: BADGE_OFF };

  /** 每行的外壳（标题 + 状态 + ⚙ 设置 / 下面是操作按钮），四行完全同形 */
  const row = (kind: GameKind, title: string, badge: Badge, actions: React.ReactNode) => (
    <div className="rounded-md border border-gray-200 p-1" data-game={kind}>
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-gray-800">{title}</span>
        <span className={`rounded px-1 py-0.5 text-[10px] ${badge.cls}`} data-game-state={kind}>
          {badge.text}
        </span>
        <span className="flex-1" />
        {/*
          「设置」二字只在宽卡显示（2026-10-30）：四组玩法并排后每组只剩 ~180px，
          标题 + 状态徽标 + 「⚙ 设置」放不下，会被压得标题竖排、出现横向滚动条。
          窄卡只留 ⚙ 图标，语义走 title / aria-label（与循环按钮同一套做法）。
        */}
        <button
          type="button"
          onClick={() => setSettingsKind(kind)}
          className={SETTINGS_BTN}
          data-settings={kind}
          title={`${title}的设置（本轮内容 / 时长等）`}
          aria-label={`${title}设置`}
        >
          ⚙<span className="settings-label hidden"> 设置</span>
        </button>
      </div>
      <div className="mt-0.5 flex flex-wrap gap-1">{actions}</div>
    </div>
  );

  return (
    <div
      className="card flex flex-col gap-2 rounded-lg border border-gray-200 bg-white p-4"
      data-card="interact"
    >
      <div
        className="flex items-center gap-2"
        title="显示「站点未开放」时，请先到「小程序 → 功能开关」打开，服务端才会受理手机端请求"
      >
        <span aria-hidden="true">🎮</span>
        <h3 className="text-sm font-semibold text-gray-800">互动控制台</h3>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => void poll()}
          className="text-[10px] text-gray-400 underline-offset-2 hover:underline"
          title="立刻重拉三款玩法的状态"
        >
          刷新
        </button>
      </div>

      {/*
        摇一摇排最上面：它是唯一「宾客一动就占大屏中央」的玩法，
        致辞 / 交换戒指 / 敬酒这些环节，操作者要能在半秒内找到暂停。
      */}
      {/* 四组玩法。宽卡（合并后的「环节编排 · 互动」卡，或弹窗）用 2×2 网格 ——
          纵向四行会把合并卡撑到 755px、整页跟着超出一屏（2026-10-30 实测）。 */}
      <div data-interact-rows className="flex flex-col gap-0.5" title="显示「站点未开放」时请先到「小程序 → 功能开关」打开，服务端才会受理手机端请求">
      {row(
        'shake',
        '全场摇一摇',
        shakeBadge,
        <>
          <button
            type="button"
            disabled={busy === 'shake' || !shakeSiteOn}
            onClick={() => void applyShakeSwitch(!shakeOn)}
            data-act="shake-switch"
            title={
              !shakeSiteOn
                ? '站点配置里未开放摇一摇，请到「小程序 → 功能开关」开启'
                : shakeOn
                  ? '点击暂停（服务端停止计数，大屏榜单随即收起）'
                  : '点击开放全场摇一摇'
            }
            className={shakeOn ? BTN_PRIMARY : BTN}
          >
            {shakeOn ? '⏸ 暂停' : '▶ 开放'}
          </button>
          {/*
            开轮 / 结算合并成一枚按钮（2026-11-07 用户「开始停止按钮合并成一个，根据状态互相切换」）。
            只在**该显哪个**的时候渲染哪一个，`data-act` 也随之切换 ——
            「同一时刻两个都能点」正是现场误触的来源（点完开始又点到结束，一轮白摇）。
          */}
          {shakeRoundOn ? (
            <button
              type="button"
              disabled={busy === 'shakeRound' || !shakeOn}
              onClick={() => void runShakeRound('stop')}
              data-act="shake-stop"
              title={!shakeOn ? '摇一摇当前未开放，没有进行中的轮次' : '立刻结束本轮（到点也会自动结算）'}
              className={BTN}
            >
              ■ 结束
            </button>
          ) : (
            <button
              type="button"
              disabled={busy === 'shakeRound' || !shakeOn}
              onClick={() => void runShakeRound('start')}
              data-act="shake-start"
              title={
                !shakeOn
                  ? '摇一摇当前未开放'
                  : shakeManual
                    ? '开始新一轮：起倒计时，到点自动结算后停下等您宣布名次'
                    : '提前结束当前轮并立刻开新一轮'
              }
              className={BTN}
            >
              ▶ 新一轮
            </button>
          )}
        </>,
      )}

      {row(
        'quiz',
        '默契问答',
        gameBadge(quiz),
        <>
          {quiz?.running ? (
            <button
              type="button"
              disabled={busy === 'quizStop'}
              onClick={() => void guard('quizStop', () => gameQuizStop(), '已结束本轮')}
              data-act="quiz-stop"
              title="立刻结束本轮（到点也会自动结束）"
              className={BTN}
            >
              ■ 结束
            </button>
          ) : (
            <button
              type="button"
              disabled={busy === 'quizStart'}
              onClick={() => void startQuiz()}
              data-act="quiz-start"
              title="按 ⚙ 里的题面与作答时长开始新一轮"
              className={BTN_PRIMARY}
            >
              ▶ 开始
            </button>
          )}
          <button
            type="button"
            disabled={busy === 'quizReveal' || !quiz || quiz.roundId === 0}
            onClick={() => void guard('quizReveal', () => gameQuizReveal(), '已公布答案')}
            data-act="quiz-reveal"
            title="公布之前，手机上永远拿不到正确项"
            className={BTN}
          >
            👁 公布
          </button>
          <button
            type="button"
            disabled={busy === 'quizClear' || !quiz || quiz.roundId === 0}
            onClick={() => void guard('quizClear', () => gameQuizClear(), '已收起大屏上的问答层')}
            data-act="quiz-clear"
            className={BTN}
          >
            ⤓ 收起
          </button>
        </>,
      )}

      {row(
        'catch',
        '接福气',
        gameBadge(catchGame),
        <>
          {catchGame?.running ? (
            <button
              type="button"
              disabled={busy === 'catchStop'}
              onClick={() => void guard('catchStop', () => gameCatchStop(), '已结束本轮')}
              data-act="catch-stop"
              title="立刻结束本轮（到点也会自动结束）"
              className={BTN}
            >
              ■ 结束
            </button>
          ) : (
            <button
              type="button"
              disabled={busy === 'catchStart'}
              onClick={() => void startCatch()}
              data-act="catch-start"
              title="按 ⚙ 里的时长开始一轮接福气"
              className={BTN_PRIMARY}
            >
              ▶ 开始
            </button>
          )}
          <button
            type="button"
            disabled={busy === 'catchClear' || !catchGame || catchGame.roundId === 0}
            onClick={() => void guard('catchClear', () => gameCatchClear(), '已收起大屏上的福气榜')}
            data-act="catch-clear"
            className={BTN}
          >
            ⤓ 收起
          </button>
        </>,
      )}

      {row(
        'vote',
        '心动投票',
        gameBadge(vote),
        <>
          {vote?.running ? (
            <button
              type="button"
              disabled={busy === 'voteStop'}
              onClick={() => void guard('voteStop', () => gameVoteStop(), '已结束并公布结果')}
              data-act="vote-stop"
              title="立刻结束并公布；到点也会自动公布"
              className={BTN}
            >
              ■ 公布
            </button>
          ) : (
            <button
              type="button"
              disabled={busy === 'voteStart'}
              onClick={() => void startVote()}
              data-act="vote-start"
              title="按 ⚙ 里的辩题与时长发起投票"
              className={BTN_PRIMARY}
            >
              ▶ 发起
            </button>
          )}
          <button
            type="button"
            disabled={busy === 'voteClear' || !vote || vote.roundId === 0}
            onClick={() => void guard('voteClear', () => gameVoteClear(), '已收起大屏上的投票层')}
            data-act="vote-clear"
            className={BTN}
          >
            ⤓ 收起
          </button>
        </>,
      )}

      </div>

      {/*
        这行提示在**合并卡的半格里会被隐藏**（globals.css: `.console-split [data-interact-hint]`）：
        半格高度只有 ~180px，这行占 20px 却不承载操作，留着只会挤掉第四组按钮；
        同样的文案已经挂到卡片标题的 title 上，鼠标停一下就能看到。
        独立卡片（弹窗 1320px）里空间富余，照常显示。
      */}
      <p className="text-[10px] leading-4 text-gray-400" data-interact-hint>
        显示「站点未开放」时请先到「小程序 → 功能开关」打开，那样服务端才会受理手机端的请求。
      </p>

      {settingsKind && mounted
        ? createPortal(
            <InteractSettingsModal
              kind={settingsKind}
              drafts={drafts}
              onChange={setDrafts}
              shakeManual={shakeManual}
              onApplyShakeManual={(next) => applyShakeManual(next)}
              onResetShake={() => resetShake()}
              onClose={() => setSettingsKind(null)}
              showToast={showToast}
            />,
            document.body,
          )
        : null}
    </div>
  );
}
