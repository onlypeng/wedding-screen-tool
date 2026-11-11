'use client';

/**
 * 小程序 · 功能开关与页面文案（原「小程序互动」Tab 的主体，现作为小程序页的子页）。
 *
 * <p><b>为什么这批配置要有编辑面：</b>（{@code features.*} 与 {@code mini.*}）此前在管理台上
 * 完全没有编辑面 —— 只能改 yaml。加进去之后，现场临时「关掉摇一摇」
 * 或把页面文案改成新人自己的说法都不需要重启服务。
 *
 * <p><b>这里每个开关都真的会拦请求</b>：服务端读的是
 * {@code SitePublicConfigService.effectiveFeatures()}（yaml + 管理台覆盖值），
 * 而不是只把入口藏起来。所以提示语统一写「服务端会拒绝」，不写「小程序隐藏入口」。
 *
 * <p><b>弹幕为什么不在这个卡片里：</b>{@code features.sendBullet} 只是现场开关的
 * <b>默认值</b>，真正的即时开关是运行态（大屏控制台里那枚「静默弹幕」按钮，
 * 且「恢复默认」时才回落到它）。放在这里会让人以为点了立刻生效，反而更难用。
 *
 * <p><b>留空 ≠ 清空：</b>服务端的 {@code miniConfig()} 只覆盖「真的填了值」的字段，
 * 空串意味着「沿用小程序内置文案」。
 *
 * <p><b>为什么按「谁来决定什么时候开始」分组：</b>四个玩法在后端其实是两套驱动方式 ——
 * 摇一摇是唯一自动循环开轮的（{@code ShakeService} 自己按 {@code durationSec} 走完一轮
 * 再开下一轮），其余三款都要司仪在大屏控制里的「互动控制台」卡上点「开始新一轮」才起
 * 倒计时。司仪在现场真正纠结的正是「这个要不要我按」，于是界面照这个语义分两组，
 * 而不是按上线顺序平铺。
 */
import { useCallback, useEffect, useState } from 'react';
import { getSiteSetting, saveSiteSetting } from '@/lib/adminApi';
import type { PublicConfigDto, PublicMiniShake } from '@/types/models';
import { ListError, ListLoading } from './ListStates';
import type { ShowToast } from './useToast';

interface MiniConfigPanelProps {
  showToast: ShowToast;
}

/** 单轮时长夹取范围：与服务端 `ShakeService.MIN/MAX_ROUND_SECONDS` 一致 */
const MIN_ROUND_SEC = 10;
const MAX_ROUND_SEC = 300;

/** 输入框/下拉通用样式 */
const FIELD_CLASS =
  'w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-900 outline-none transition-colors focus:border-rose-400 focus:ring-2 focus:ring-rose-100';

/** 空值兜底：保证输入框始终受控（收到不完整配置时不会从受控变非受控） */
const EMPTY_SHAKE: PublicMiniShake = { title: '', tipText: '', accent: '', durationSec: 0 };

interface MiniDraft {
  shakeGame: boolean;
  quizGame: boolean;
  catchGame: boolean;
  voteGame: boolean;
  shake: PublicMiniShake;
}

/** 由生效配置构造草稿。布尔值取「非 false」：字段缺席时按开放处理，与后端默认值一致 */
function draftFromConfig(config: PublicConfigDto): MiniDraft {
  const features = config.features ?? {};
  return {
    shakeGame: features.shakeGame !== false,
    quizGame: features.quizGame !== false,
    catchGame: features.catchGame !== false,
    voteGame: features.voteGame !== false,
    shake: { ...EMPTY_SHAKE, ...(config.mini?.shake ?? {}) },
  };
}

/**
 * 逐字段 diff：只把值变了的键放进补丁（键缺席时服务端保留原值）。
 *
 * 泛型只约束成 {@code object} 而不是 {@code Record<string, string>}：接口类型
 * 没有索引签名，收窄成后者会让 {@code PublicMiniShake} 这类具名接口连传都传不进来。
 */
function diffFields<T extends object>(next: T, base: T): Partial<T> {
  const out: Partial<T> = {};
  (Object.keys(next) as Array<keyof T>).forEach((key) => {
    if (next[key] !== base[key]) out[key] = next[key];
  });
  return out;
}

/**
 * 单个玩法开关小卡。
 *
 * 抽出来是为了让四张卡的结构与 `data-feature` 落点完全一致 —— 端到端脚本靠
 * `data-feature` 找开关，散在四处手写容易漏一个或拼错键名。
 */
function FeatureToggle({
  feature,
  checked,
  title,
  desc,
  onChange,
}: {
  feature: keyof Omit<MiniDraft, 'shake'>;
  checked: boolean;
  title: string;
  desc: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-gray-200 bg-white p-3 transition-colors hover:border-rose-300 hover:bg-rose-50/40">
      <input
        type="checkbox"
        data-feature={feature}
        className="mt-0.5 h-4 w-4 shrink-0 accent-rose-600"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-gray-900">{title}</span>
        <span className="mt-0.5 block text-xs leading-5 text-gray-500">{desc}</span>
      </span>
    </label>
  );
}

export default function MiniConfigPanel({ showToast }: MiniConfigPanelProps) {
  const [saved, setSaved] = useState<PublicConfigDto | null>(null);
  const [draft, setDraft] = useState<MiniDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getSiteSetting();
      if (res.code !== 200 || !res.data?.config) {
        setError(res.msg || '加载小程序配置失败，请稍后重试');
        return;
      }
      setSaved(res.data.config);
      setDraft(draftFromConfig(res.data.config));
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载小程序配置失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patchShake = useCallback((patch: Partial<PublicMiniShake>) => {
    setDraft((prev) => (prev ? { ...prev, shake: { ...prev.shake, ...patch } } : prev));
  }, []);

  const dirty = !!draft && !!saved && JSON.stringify(draft) !== JSON.stringify(draftFromConfig(saved));

  async function handleSave() {
    if (!draft || !saved || saving) return;
    const base = draftFromConfig(saved);

    const featuresPatch: Record<string, boolean> = {};
    if (draft.shakeGame !== base.shakeGame) featuresPatch.shakeGame = draft.shakeGame;
    if (draft.quizGame !== base.quizGame) featuresPatch.quizGame = draft.quizGame;
    if (draft.catchGame !== base.catchGame) featuresPatch.catchGame = draft.catchGame;
    if (draft.voteGame !== base.voteGame) featuresPatch.voteGame = draft.voteGame;

    const miniPatch: Record<string, unknown> = {};

    // 摇一摇：文案与时长分开比，一起塞进同一个对象
    const shakePatch: Record<string, unknown> = {
      // 时长夹取到合法区间再发（服务端也会夹，这里是为了让保存后的回显与真实生效值一致）。
      // 空输入框（0）当作「没改」——服务端的 miniConfig 只认 > 0，发 0 本来就是空操作
      ...diffFields(
        { title: draft.shake.title, tipText: draft.shake.tipText, accent: draft.shake.accent },
        { title: base.shake.title, tipText: base.shake.tipText, accent: base.shake.accent },
      ),
    };
    if (draft.shake.durationSec > 0) {
      const clamped = Math.min(MAX_ROUND_SEC, Math.max(MIN_ROUND_SEC, draft.shake.durationSec));
      if (clamped !== base.shake.durationSec) shakePatch.durationSec = clamped;
    }
    if (Object.keys(shakePatch).length) miniPatch.shake = shakePatch;

    const patch: Record<string, unknown> = {};
    if (Object.keys(featuresPatch).length) patch.features = featuresPatch;
    if (Object.keys(miniPatch).length) patch.mini = miniPatch;

    if (!Object.keys(patch).length) {
      showToast('没有改动需要保存');
      return;
    }

    setSaving(true);
    try {
      const res = await saveSiteSetting(patch);
      if (res.code !== 200 || !res.data?.config) {
        showToast(res.msg || '保存失败', 'error');
        return;
      }
      setSaved(res.data.config);
      setDraft(draftFromConfig(res.data.config));
      showToast('已保存。开关最长 1 秒后生效，小程序重新进入页面即可看到新文案');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败，请重试', 'error');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <ListLoading />;
  if (error) return <ListError message={error} onRetry={() => void load()} />;
  if (!draft || !saved) return <ListError message="配置为空" onRetry={() => void load()} />;

  return (
    <section className="flex w-full flex-col gap-6">
      {/*
        顶部操作栏：生效提示与「有未保存改动」是同一行的两个信号，后者用淡黄底 chip
        单独拎出来 —— 现场改完忘了保存就切走子页的话，纯文字提示太容易被扫过去。
      */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <p className="min-w-0 text-xs text-gray-500">
            改完最长 1 秒生效，小程序重新进入页面即可看到新文案
          </p>
          {dirty && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
              有未保存改动
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="mini-reload"
            onClick={() => void load()}
            disabled={saving}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
          >
            重新加载
          </button>
          <button
            type="button"
            data-testid="mini-save"
            onClick={() => void handleSave()}
            disabled={saving || !dirty}
            className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>

      {/*
        两张卡按**各自的内容量**分栏，而不是一律通栏：
        功能开关有 4 个开关（且带说明文字）→ 占 2/3；摇一摇文案只有 3 个输入框 → 占 1/3。
        此前两者都是整行卡，开关卡右侧大片留白、文案卡的输入框被拉到 700px 宽，
        两边都别扭。窄屏（< xl）自动堆叠回单列，不牺牲小屏可读性。
      */}
      <div className="grid gap-4 xl:grid-cols-3">
        {/* 功能开关 */}
        <div className="rounded-lg border border-gray-200 bg-white p-4 xl:col-span-2">
          <h3 className="text-sm font-semibold text-gray-900">功能开关</h3>
          <p className="mt-1 text-xs text-gray-500">
            关掉后小程序会收起对应入口，<b>并且服务端会拒绝请求</b>（不只是前端隐藏按钮）。
            现场弹幕的即时开关在大屏控制台里，不在这里。
          </p>

          {/* 自动进行：只有摇一摇 —— 它自己循环开轮，现场不需要人盯着按 */}
          <div className="mt-4">
            <div className="flex flex-wrap items-baseline gap-2">
              <h4 className="text-xs font-semibold text-gray-800">自动进行</h4>
              <span className="text-xs text-gray-500">
                —— 时间到了自己开下一轮，司仪不用管
              </span>
            </div>
            {/* 只有一张卡，不进 2 列网格：半宽留白比占满更难看 */}
            <div className="mt-2 grid gap-3">
              <FeatureToggle
                feature="shakeGame"
                checked={draft.shakeGame}
                title="全场摇一摇"
                desc={
                  '唯一「宾客一动就占大屏中央」的玩法；致辞、交换戒指、敬酒这些环节建议关掉。' +
                  '关闭时服务端会主动收起大屏上的榜单。'
                }
                onChange={(next) => setDraft({ ...draft, shakeGame: next })}
              />
            </div>
          </div>

          {/* 司仪开轮：三款都要有人在控制台点「开始新一轮」才起倒计时 */}
          <div className="mt-4">
            <div className="flex flex-wrap items-baseline gap-2">
              <h4 className="text-xs font-semibold text-gray-800">司仪开轮</h4>
              <span className="text-xs text-gray-500">
                —— 由司仪在大屏控制里的「互动控制台」卡上开始新一轮
              </span>
            </div>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <FeatureToggle
                feature="quizGame"
                checked={draft.quizGame}
                title="默契问答"
                desc="司仪出题、宾客抢答，首个答对的在大屏上榜。开题在大屏控制里的「互动控制台」卡上操作"
                onChange={(next) => setDraft({ ...draft, quizGame: next })}
              />
              <FeatureToggle
                feature="catchGame"
                checked={draft.catchGame}
                title="接福气"
                desc="手机上飘落福袋，点击接住得福气值，大屏实时排行"
                onChange={(next) => setDraft({ ...draft, catchGame: next })}
              />
              <FeatureToggle
                feature="voteGame"
                checked={draft.voteGame}
                title="心动投票"
                desc="新人向二选一，宾客投票，大屏实时出比例柱状图"
                onChange={(next) => setDraft({ ...draft, voteGame: next })}
              />
            </div>
          </div>
        </div>

        {/* 摇一摇页文案：只有 3 个输入框，占 1/3 栏，内部单列（2 列会把输入框压到 160px） */}
        <div className="rounded-lg border border-gray-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-gray-900">摇一摇页文案</h3>
          <p className="mt-1 text-xs text-gray-500">
            只管摇一摇这一页的文案与节奏；另三款玩法的题目 / 选项逐轮填写，在大屏控制里的「互动控制台」卡上。
          </p>
          <p className="mt-1 text-xs text-gray-500">
            单轮时长到点后大屏会冻结榜单展示几秒，再自动开下一轮。宾客不需要点「开始」，进页面就参与。
          </p>
          <div className="mt-3 grid gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-gray-600">页面标题</span>
              <input
                className={FIELD_CLASS}
                value={draft.shake.title}
                maxLength={20}
                onChange={(e) => patchShake({ title: e.target.value })}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-gray-600">
                单轮时长（秒，{MIN_ROUND_SEC}–{MAX_ROUND_SEC}）
              </span>
              <input
                type="number"
                className={FIELD_CLASS}
                min={MIN_ROUND_SEC}
                max={MAX_ROUND_SEC}
                value={draft.shake.durationSec}
                onChange={(e) => {
                  // 空输入框先按 0 存着（用户可能正在重打），保存前再夹取，
                  // 否则「删掉重填」的中间态会被强行改回旧值，光标也跟着跳
                  const raw = Number.parseInt(e.target.value, 10);
                  patchShake({ durationSec: Number.isFinite(raw) ? raw : 0 });
                }}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-gray-600">玩法说明</span>
              <input
                className={FIELD_CLASS}
                value={draft.shake.tipText}
                maxLength={40}
                onChange={(e) => patchShake({ tipText: e.target.value })}
              />
            </label>
          </div>
        </div>
      </div>
    </section>
  );
}
