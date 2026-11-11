'use client';

/**
 * 环节编排卡（docs/08 §1.1 ③ / §8.3 SC2-FE-2）。
 *
 *   - 顶部**说明行高度恒定**（单行截断）：当前状态 / 进行中的环节名；
 *   - 环节按钮：点一下即 `cue/start`（切入），进行中的高亮；
 *   - **仪式模式三态**：空闲 →「开始仪式」；仪式中 →「结束仪式」；普通环节中 →「结束环节」
 *     （三者共用一枚主按钮，文案随状态切换）；
 *   - 「仪式设置」→ {@link CueCeremonyModal}；「编辑环节」→ {@link CueEditorModal}（保存走 cue/save）。
 *
 * 数据源 `cue/list`（`{cue, active}`）；`active` 为空串 = 空闲，`ceremony` = 仪式模式。
 */

import { useCallback, useEffect, useState } from 'react';
import { getCueList, saveCeremony, saveCue, startCue, stopCue } from '@/lib/adminApi';
import type { PublicCeremony, PublicCue } from '@/types/models';
import CueCeremonyModal from './CueCeremonyModal';
import CueEditorModal from './CueEditorModal';
import { emptyChannels } from '@/lib/cueChannels';
import type { ConsoleCtx } from './consoleTypes';

/** 配置缺失（还没存过仪式设置）时的兜底：各项「不干预」，结束侧「恢复仪式前」 */
const DEFAULT_CEREMONY: PublicCeremony = {
  silenceBullet: true,
  channels: emptyChannels(),
};

interface CueDeckCardProps {
  ctx: ConsoleCtx;
}

export default function CueDeckCard({ ctx }: CueDeckCardProps) {
  const { busy, run, showToast } = ctx;

  const [cue, setCue] = useState<PublicCue | null>(null);
  const [active, setActive] = useState('');
  const [loading, setLoading] = useState(true);
  const [ceremonyOpen, setCeremonyOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await getCueList();
      if (res.code === 200 && res.data) {
        setCue(res.data.cue);
        setActive(res.data.active ?? '');
      }
    } catch {
      // 静默：环节列表拉取失败不影响其余控制
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const ceremonyActive = active === 'ceremony';
  const normalActive = Boolean(active) && !ceremonyActive;
  const activeItem = cue?.list.find((it) => it.id === active) ?? null;

  /** 说明行文案（高度恒定，单行截断） */
  const stateText = ceremonyActive
    ? '仪式进行中'
    : normalActive
      ? `进行中 · ${activeItem?.name || active}`
      : '空闲 · 点环节按钮切入';

  const doStart = useCallback(
    async (id: string) => {
      try {
        await run(`cue:start:${id}`, async () => {
          const res = await startCue(id);
          if (res.code !== 200) showToast(res.msg || '切入失败', 'error');
          else showToast(res.msg || '已切入环节');
          await load();
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '切入失败，请重试', 'error');
      }
    },
    [run, showToast, load],
  );

  const doStop = useCallback(async () => {
    try {
      await run('cue:stop', async () => {
        const res = await stopCue();
        if (res.code !== 200) showToast(res.msg || '结束失败', 'error');
        else showToast(res.msg || '已结束环节');
        await load();
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '结束失败，请重试', 'error');
    }
  }, [run, showToast, load]);

  /** 主按钮点击：按三态决定「开始仪式 / 结束仪式 / 结束环节」 */
  const onPrimary = useCallback(() => {
    if (active) void doStop();
    else void doStart('ceremony');
  }, [active, doStop, doStart]);

  const primaryLabel = ceremonyActive ? '⏹ 结束仪式' : normalActive ? '⏹ 结束环节' : '🎬 开始仪式';

  const onSaveCeremony = useCallback(
    async (ceremony: PublicCeremony) => {
      try {
        await run('cue:ceremony', async () => {
          const res = await saveCeremony(ceremony);
          if (res.code === 200) {
            setCeremonyOpen(false);
            showToast('仪式设置已保存');
            await load();
          } else {
            showToast(res.msg || '保存失败', 'error');
          }
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '保存失败，请重试', 'error');
      }
    },
    [run, showToast, load],
  );

  const onSaveCues = useCallback(
    async (list: PublicCue['list']) => {
      try {
        await run('cue:save', async () => {
          const res = await saveCue({ list });
          if (res.code === 200) {
            setEditorOpen(false);
            showToast(res.msg || '编排已保存并下发');
            await load();
          } else {
            showToast(res.msg || '保存失败', 'error');
          }
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '保存失败，请重试', 'error');
      }
    },
    [run, showToast, load],
  );

  const items = cue?.list ?? [];

  return (
    <div className="card flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4" data-card="cue">
      <div className="flex items-center gap-2">
        <span aria-hidden="true">🎭</span>
        <h3 className="text-sm font-semibold text-gray-800">环节编排</h3>
        <span className="flex-1" />
        {/* 仪式开 / 关：按现场要求放在「仪式设置」左边，与设置入口同一行，不再单独占一行大按钮 */}
        <button
          type="button"
          onClick={onPrimary}
          disabled={busy === 'cue:stop' || busy === 'cue:start:ceremony'}
          data-testid="cue-ceremony-btn"
          data-cue-state={ceremonyActive ? 'ceremony' : normalActive ? 'cue' : 'idle'}
          className={
            'rounded-md px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-60 ' +
            (active
              ? 'border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
              : 'bg-rose-600 text-white hover:bg-rose-700')
          }
        >
          {primaryLabel}
        </button>
        <button
          type="button"
          onClick={() => setCeremonyOpen(true)}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
        >
          仪式设置
        </button>
        <button
          type="button"
          onClick={() => setEditorOpen(true)}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
        >
          编辑环节
        </button>
      </div>

      {/* 说明行：高度恒定（单行截断），避免状态切换时卡片抖动 */}
      <div className="flex h-6 items-center rounded-md bg-gray-50 px-3" data-testid="cue-state">
        <span
          className={
            'truncate text-xs ' +
            (active ? 'font-medium text-rose-600' : 'text-gray-400')
          }
        >
          {stateText}
        </span>
      </div>

      {/*
        环节按钮区吃满剩余高度，**从左往右依次排列**（2026-11-06 用户
        「环节编排是居中不是从左向右依次排列」）。

        之前是 `content-center`：按钮少的时候整行被垂直居中，第一枚按钮浮在卡片中间、
        上下各留一大块空白，看着像「居中摆放」而不是「一条从左到右的流程」。
        改成 `content-start` + `justify-start`：永远从左上角起排，行内从左到右、
        排满再换行；剩余空间留在下方（手机端另有自适应高度，见 globals.css）。
      */}
      <div className="flex flex-1 flex-wrap content-start items-start justify-start gap-2" data-testid="cue-items">
        {loading ? (
          <span className="text-xs text-gray-400">加载中…</span>
        ) : items.length === 0 ? (
          <span className="w-full text-center text-[11px] text-gray-400">还没有环节 · 点右上「编辑环节」新增</span>
        ) : (
          items.map((it) => {
            const on = it.id === active;
            return (
              <button
                key={it.id}
                type="button"
                disabled={busy === `cue:start:${it.id}`}
                onClick={() => void doStart(it.id)}
                data-cue-item={it.id}
                data-active={on ? 'true' : 'false'}
                className={
                  'rounded-md border px-3 py-1.5 text-sm transition-colors disabled:opacity-60 ' +
                  (on
                    ? 'border-rose-500 bg-rose-50 font-medium text-rose-700'
                    : 'border-gray-300 text-gray-600 hover:bg-gray-100')
                }
              >
                {it.name || it.id}
              </button>
            );
          })
        )}
      </div>

      {ceremonyOpen ? (
        <CueCeremonyModal
          ceremony={cue?.ceremony ?? DEFAULT_CEREMONY}
          busy={busy === 'cue:ceremony'}
          onClose={() => setCeremonyOpen(false)}
          onSave={(c) => void onSaveCeremony(c)}
        />
      ) : null}

      {editorOpen ? (
        <CueEditorModal
          list={items}
          busy={busy === 'cue:save'}
          onClose={() => setEditorOpen(false)}
          onSave={(l) => void onSaveCues(l)}
        />
      ) : null}
    </div>
  );
}
