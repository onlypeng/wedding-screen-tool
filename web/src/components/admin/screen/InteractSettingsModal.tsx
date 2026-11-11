'use client';

/**
 * 互动控制台 · 各玩法的「设置」弹窗（由卡片上的 ⚙ 打开）。
 *
 * <h3>为什么每款玩法各一个弹窗，而不是一个大杂烩</h3>
 * 可设置项彼此重叠极少：摇一摇要的是「谁来决定下一轮何时开始 + 单轮节奏 + 手机页面文案」，
 * 问答要的是「题干 / 选项 / 正确项」，接福气只有「时长」，投票要「话题 + 两个选型」。
 * 揉成一个弹窗就只能靠二级标签页切换，而现场翻找标签页比「点哪行的设置就改哪行」慢。
 * 这里与音乐 / 视频控制台同一套习惯：**卡片上只放操作，参数一律收进弹窗**。
 *
 * <h3>两类「设置」的落点不同，别混为一谈</h3>
 * <ul>
 *   <li><b>站点配置</b>（{@code mini.shake.*}）：写覆盖值，落库，重启也在 —— 走 {@code saveSiteSetting}；</li>
 *   <li><b>当场运行态</b>（开轮模式 {@code manual}）：只活在内存里的现场开关 —— 走 {@code shake-manual}。
 *       它随服务端重启回到站点默认值，所以放同一弹窗但<u>不进持久配置</u>，文案也写明「下次重开可能失效」。</li>
 *   <li><b>本轮内容</b>（题干 / 选项 / 时长）：不落库，写回卡片的待发草稿，
 *       点卡片上的「开始新一轮」时才发出去（{@code undefined} = 沿用上一轮）。</li>
 * </ul>
 * 三者混着出现在同一个弹窗里是合理的 —— 对操作者来说「都是要调的参数」，
 * 但对实现者来说它们的生命周期完全不同，注释里必须分清。
 */

import { useEffect, useState } from 'react';
import { getSiteSetting, saveSiteSetting } from '@/lib/adminApi';
import type { PublicMiniShake } from '@/types/models';
import type { ShowToast } from '../useToast';
import Modal from './Modal';

export type GameKind = 'shake' | 'quiz' | 'catch' | 'vote';

/** 默契问答的本轮参数（留空 = 沿用上一轮） */
export interface QuizDraft {
  question: string;
  /** 原始输入，逗号 / 换行分隔；发出前才切分 */
  options: string;
  answerIndex: number;
  durationSec: number;
}

/** 接福气的本轮参数 */
export interface CatchDraft {
  durationSec: number;
}

/** 心动投票的本轮参数 */
export interface VoteDraft {
  question: string;
  optionA: string;
  optionB: string;
  durationSec: number;
}

/** 三款环节型玩法各自的待发草稿（摇一摇没有「本轮内容」，只有站点 / 运行态设置） */
export interface InteractDrafts {
  quiz: QuizDraft;
  catch: CatchDraft;
  vote: VoteDraft;
}

/**
 * 草稿初值：与服务端 `AbstractRoundGameService` 的 DEFAULT_SEC 对齐
 * （问答 45 / 接福气 30 / 投票 60），留空字段意味着「沿用上一轮」。
 */
export const DEFAULT_DRAFTS: InteractDrafts = {
  quiz: { question: '', options: '', answerIndex: 0, durationSec: 45 },
  catch: { durationSec: 30 },
  vote: { question: '', optionA: '', optionB: '', durationSec: 60 },
};

interface InteractSettingsModalProps {
  kind: GameKind;
  drafts: InteractDrafts;
  /** 写回草稿（只是改界面上的待发值，不会立刻发出去） */
  onChange: (next: InteractDrafts) => void;
  /** 摇一摇运行态：开轮模式 */
  shakeManual?: boolean;
  /** 切换开轮模式（自动循环 ⇄ 手动开轮） */
  onApplyShakeManual?: (next: boolean) => Promise<void>;
  /** 恢复摇一摇现场开关到站点配置的生效值 */
  onResetShake?: () => Promise<void>;
  onClose: () => void;
  showToast: ShowToast;
}

const FIELD_CLASS =
  'w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-900 outline-none transition-colors focus:border-rose-400 focus:ring-2 focus:ring-rose-100';
const LABEL_CLASS = 'flex flex-col gap-1';
const SPAN_CLASS = 'text-xs font-medium text-gray-600';
const HINT_CLASS = 'text-[11px] leading-4 text-gray-500';

const TITLE: Record<GameKind, string> = {
  shake: '全场摇一摇',
  quiz: '默契问答',
  catch: '接福气',
  vote: '心动投票',
};

const EMPTY_SHAKE: PublicMiniShake = { title: '', tipText: '', accent: '', durationSec: 0 };

/** 切选项：逗号（全角 / 半角）与换行都认，去掉空串 */
function splitOptions(raw: string): string[] {
  return raw
    .split(/[,，\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function toInt(raw: string, fallback: number): number {
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

export default function InteractSettingsModal({
  kind,
  drafts,
  onChange,
  shakeManual,
  onApplyShakeManual,
  onResetShake,
  onClose,
  showToast,
}: InteractSettingsModalProps) {
  // 摇一摇的站点配置在打开时拉一次：它是持久值，不该由父组件一路传下来，
  // 也避免卡片的 1s 轮询把正在编辑的输入框冲掉
  const [shake, setShake] = useState<PublicMiniShake>(EMPTY_SHAKE);
  const [shakeBase, setShakeBase] = useState<PublicMiniShake>(EMPTY_SHAKE);
  const [shakeLoaded, setShakeLoaded] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (kind !== 'shake') return;
    let alive = true;
    getSiteSetting()
      .then((res) => {
        if (!alive || res.code !== 200) return;
        const cur = { ...EMPTY_SHAKE, ...(res.data?.config?.mini?.shake ?? {}) };
        setShake(cur);
        setShakeBase(cur);
        setShakeLoaded(true);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [kind]);

  const patchQuiz = (p: Partial<QuizDraft>) => onChange({ ...drafts, quiz: { ...drafts.quiz, ...p } });
  const patchCatch = (p: Partial<CatchDraft>) => onChange({ ...drafts, catch: { ...drafts.catch, ...p } });
  const patchVote = (p: Partial<VoteDraft>) => onChange({ ...drafts, vote: { ...drafts.vote, ...p } });

  /** 摇一摇站点配置里真正改动了的部分（空串沿用服务端值，0 = 没填，都不发） */
  function shakePatch(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (shake.title !== shakeBase.title) out.title = shake.title;
    if (shake.tipText !== shakeBase.tipText) out.tipText = shake.tipText;
    if (shake.durationSec > 0) {
      const clamped = Math.min(300, Math.max(10, shake.durationSec));
      if (clamped !== shakeBase.durationSec) out.durationSec = clamped;
    }
    return out;
  }

  async function saveShakeSite() {
    const patch = shakePatch();
    if (!Object.keys(patch).length) {
      showToast('没有改动需要保存');
      return;
    }
    setSaving(true);
    try {
      const res = await saveSiteSetting({ mini: { shake: patch } });
      if (res.code !== 200) {
        showToast(res.msg || '保存失败', 'error');
        return;
      }
      const cur = { ...EMPTY_SHAKE, ...(res.data?.config?.mini?.shake ?? {}) };
      setShake(cur);
      setShakeBase(cur);
      showToast('已保存，下一轮起生效');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败，请重试', 'error');
    } finally {
      setSaving(false);
    }
  }

  /** 已解析出的选项个数决定「正确项」下拉有几项；没填时按 2 项给，与实际开题下限一致 */
  const optCount =
    kind === 'quiz' ? Math.min(4, Math.max(2, splitOptions(drafts.quiz.options).length)) : 0;

  return (
    <Modal
      title={`${TITLE[kind]} · 设置`}
      subtitle={kind === 'shake' ? '页面节奏与开轮方式' : '本轮内容（留空沿用上一轮）'}
      size="md"
      onClose={onClose}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className={HINT_CLASS}>
            {kind === 'shake'
              ? '页面文案与单轮时长会保存下来；开轮模式只影响当场'
              : '设好后点卡片上的「开始」才会发出去'}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            {kind === 'shake' ? (
              <>
                <button
                  type="button"
                  disabled={!onResetShake || saving}
                  onClick={() => void onResetShake?.()}
                  className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-50"
                >
                  恢复现场默认
                </button>
                <button
                  type="button"
                  disabled={saving || !shakeLoaded}
                  onClick={() => void saveShakeSite()}
                  className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
                >
                  {saving ? '保存中…' : '保存'}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700"
              >
                完成
              </button>
            )}
          </div>
        </div>
      }
    >
      {kind === 'shake' ? (
        <div className="flex flex-col gap-3">
          {/*
            开轮模式：三个值里唯一「不持久」的一个。
            它决定的不是「能不能摇」（那是现场开关），而是**谁来决定下一轮何时开始**，
            所以即使同为「关」也要和上面的暂停开关分开表达，文案写清「下次开机会回到默认」。
          */}
          <div className="flex flex-col gap-1">
            <span className={SPAN_CLASS}>开轮方式</span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-shake-mode="auto"
                onClick={() => void onApplyShakeManual?.(false)}
                className={
                  'rounded-md border px-3 py-2 text-sm transition-colors ' +
                  (shakeManual
                    ? 'border-gray-300 text-gray-600 hover:bg-gray-50'
                    : 'border-rose-400 bg-rose-50 font-medium text-rose-700')
                }
              >
                ⏱ 自动循环
                <span className="mt-0.5 block text-[11px] font-normal leading-4 text-gray-500">
                  一轮结束自动开下一轮
                </span>
              </button>
              <button
                type="button"
                data-shake-mode="manual"
                onClick={() => void onApplyShakeManual?.(true)}
                className={
                  'rounded-md border px-3 py-2 text-sm transition-colors ' +
                  (shakeManual
                    ? 'border-rose-400 bg-rose-50 font-medium text-rose-700'
                    : 'border-gray-300 text-gray-600 hover:bg-gray-50')
                }
              >
                ✋ 手动开轮
                <span className="mt-0.5 block text-[11px] font-normal leading-4 text-gray-500">
                  您点「开始新一轮」才起倒计时
                </span>
              </button>
            </div>
            <span className={HINT_CLASS}>只影响当场：服务端重启后回到站点默认值（自动循环）。</span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className={LABEL_CLASS}>
              <span className={SPAN_CLASS}>单轮时长（秒，10–300）</span>
              <input
                type="number"
                min={10}
                max={300}
                className={FIELD_CLASS}
                value={shake.durationSec}
                disabled={!shakeLoaded}
                onChange={(e) => setShake({ ...shake, durationSec: toInt(e.target.value, 0) })}
              />
            </label>
            <label className={LABEL_CLASS}>
              <span className={SPAN_CLASS}>手机页标题</span>
              <input
                className={FIELD_CLASS}
                maxLength={20}
                value={shake.title}
                disabled={!shakeLoaded}
                placeholder="留空用小程序内置文案"
                onChange={(e) => setShake({ ...shake, title: e.target.value })}
              />
            </label>
          </div>
          <label className={LABEL_CLASS}>
            <span className={SPAN_CLASS}>玩法说明</span>
            <input
              className={FIELD_CLASS}
              maxLength={40}
              value={shake.tipText}
              disabled={!shakeLoaded}
              placeholder="宾客在摇一摇页看到的一句话引导"
              onChange={(e) => setShake({ ...shake, tipText: e.target.value })}
            />
            <span className={HINT_CLASS}>
              留空 = 沿用内置文案（服务端的 mini 配置只覆盖「真的填了值」的字段）。
            </span>
          </label>
        </div>
      ) : null}

      {kind === 'quiz' ? (
        <div className="flex flex-col gap-3">
          <label className={LABEL_CLASS}>
            <span className={SPAN_CLASS}>题目</span>
            <input
              className={FIELD_CLASS}
              maxLength={40}
              value={drafts.quiz.question}
              data-autofocus
              placeholder={drafts.quiz.question || '你觉得，当年是谁先表的白？'}
              onChange={(e) => patchQuiz({ question: e.target.value })}
            />
          </label>
          <label className={LABEL_CLASS}>
            <span className={SPAN_CLASS}>选项（逗号分隔，2~4 个）</span>
            <input
              className={FIELD_CLASS}
              value={drafts.quiz.options}
              placeholder="新郎，新娘"
              onChange={(e) => patchQuiz({ options: e.target.value })}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className={LABEL_CLASS}>
              <span className={SPAN_CLASS}>正确项</span>
              <select
                className={FIELD_CLASS}
                value={drafts.quiz.answerIndex}
                onChange={(e) => patchQuiz({ answerIndex: toInt(e.target.value, 0) })}
              >
                {Array.from({ length: optCount }, (_, i) => (
                  <option key={i} value={i}>
                    第 {i + 1} 项
                  </option>
                ))}
              </select>
            </label>
            <label className={LABEL_CLASS}>
              <span className={SPAN_CLASS}>作答时长（秒，10–180）</span>
              <input
                type="number"
                min={10}
                max={180}
                className={FIELD_CLASS}
                value={drafts.quiz.durationSec}
                onChange={(e) => patchQuiz({ durationSec: toInt(e.target.value, 45) })}
              />
            </label>
          </div>
          <p className={HINT_CLASS}>
            正确答案在您点「公布答案」之前不会下发到手机上 —— 所有人答题都不迟疑。
          </p>
        </div>
      ) : null}

      {kind === 'catch' ? (
        <div className="flex flex-col gap-3">
          <label className={LABEL_CLASS}>
            <span className={SPAN_CLASS}>单轮时长（秒，10–180）</span>
            <input
              type="number"
              min={10}
              max={180}
              className={FIELD_CLASS}
              value={drafts.catch.durationSec}
              data-autofocus
              onChange={(e) => patchCatch({ durationSec: toInt(e.target.value, 30) })}
            />
          </label>
          <p className={HINT_CLASS}>
            福袋在手机上本地生成并飘落，走网络；点中一个记一分，大屏实时出福气榜。
          </p>
        </div>
      ) : null}

      {kind === 'vote' ? (
        <div className="flex flex-col gap-3">
          <label className={LABEL_CLASS}>
            <span className={SPAN_CLASS}>话题</span>
            <input
              className={FIELD_CLASS}
              maxLength={40}
              value={drafts.vote.question}
              data-autofocus
              placeholder="婚后的第一顿饭，你猜是谁做？"
              onChange={(e) => patchVote({ question: e.target.value })}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className={LABEL_CLASS}>
              <span className={SPAN_CLASS}>选项 A</span>
              <input
                className={FIELD_CLASS}
                maxLength={12}
                value={drafts.vote.optionA}
                onChange={(e) => patchVote({ optionA: e.target.value })}
              />
            </label>
            <label className={LABEL_CLASS}>
              <span className={SPAN_CLASS}>选项 B</span>
              <input
                className={FIELD_CLASS}
                maxLength={12}
                value={drafts.vote.optionB}
                onChange={(e) => patchVote({ optionB: e.target.value })}
              />
            </label>
          </div>
          <label className={LABEL_CLASS}>
            <span className={SPAN_CLASS}>投票时长（秒，10–300）</span>
            <input
              type="number"
              min={10}
              max={300}
              className={FIELD_CLASS}
              value={drafts.vote.durationSec}
              onChange={(e) => patchVote({ durationSec: toInt(e.target.value, 60) })}
            />
          </label>
          <p className={HINT_CLASS}>
            到点自动公布结果；也可以点「结束并公布」提前开奖。改票以最后一次为准。
          </p>
        </div>
      ) : null}
    </Modal>
  );
}
