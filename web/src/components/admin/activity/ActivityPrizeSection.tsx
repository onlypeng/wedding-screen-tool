'use client';

/**
 * 「抽奖活动」①活动与奖品区（三合一重构：由原 ActivityPrizeTab 逐行搬入）。
 *
 * 变化点（仅共享状态与外壳，业务逻辑不变）：
 * - 活动列表改由父容器 `ActivityTab` **只拉一次** 并下发（props.activities / loading / error）；
 * - 刷新改调父容器下发的 `reloadActivities`；
 * - 顶部标题与活动选择器移到容器，本区只保留「新建活动」入口。
 *
 * 原有能力全部保留：活动 CRUD（名称 / code / 开奖时间 / 描述 / 中奖人数），
 * 选中活动后内联维护奖品（名称 / 数量 / 排序），被中奖记录占用的奖品拒绝删除；
 * 参与名单只读弹层；删除类操作统一走 ConfirmDialog 二次确认，结果走 Toast。
 */
import { useCallback, useEffect, useState } from 'react';
import {
  deleteActivity,
  deletePrize,
  formatDateTime,
  getJoinList,
  getPrizeList,
  saveActivity,
  savePrize,
  toDateTimeLocal,
  type SaveActivityPayload,
} from '@/lib/adminApi';
import type { ActivityAdminDto, ActivityPrize, JoinAdminDto } from '@/types/models';
import ConfirmDialog from '../ConfirmDialog';
import { ListEmpty, ListError, ListLoading } from '../ListStates';
import type { ShowToast } from '../useToast';

interface ActivityPrizeSectionProps {
  /** 由容器共享的活动列表（只拉一次） */
  activities: ActivityAdminDto[];
  /** 容器加载态 */
  loading: boolean;
  /** 容器加载错误 */
  error: string | null;
  /** 通知容器重新拉取活动列表 */
  reloadActivities: () => Promise<void>;
  showToast: ShowToast;
}

interface ActivityForm {
  name: string;
  code: string;
  /** `<input type="datetime-local">` 的 `yyyy-MM-ddTHH:mm` */
  endDate: string;
  winNum: string;
  desc: string;
}

const EMPTY_FORM: ActivityForm = { name: '', code: '', endDate: '', winNum: '', desc: '' };

export default function ActivityPrizeSection({
  activities,
  loading,
  error,
  reloadActivities,
  showToast,
}: ActivityPrizeSectionProps) {
  /** 弹窗状态：null=关闭；0=新建；>0=编辑对应活动 id */
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<ActivityForm>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [prizes, setPrizes] = useState<ActivityPrize[]>([]);
  const [prizeLoading, setPrizeLoading] = useState(false);
  const [prizeBusy, setPrizeBusy] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftCount, setDraftCount] = useState('1');
  const [draftOrder, setDraftOrder] = useState('0');

  const [confirmDeleteActivity, setConfirmDeleteActivity] = useState<ActivityAdminDto | null>(null);
  const [confirmDeletePrize, setConfirmDeletePrize] = useState<ActivityPrize | null>(null);

  const [joinActivity, setJoinActivity] = useState<ActivityAdminDto | null>(null);
  const [joins, setJoins] = useState<JoinAdminDto[]>([]);
  const [joinLoading, setJoinLoading] = useState(false);

  const load = useCallback(async () => {
    await reloadActivities();
  }, [reloadActivities]);

  const loadPrizes = useCallback(
    async (activityId: number) => {
      setPrizeLoading(true);
      try {
        const res = await getPrizeList(activityId);
        setPrizes(res.code === 200 ? res.data ?? [] : []);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '奖品加载失败', 'error');
      } finally {
        setPrizeLoading(false);
      }
    },
    [showToast],
  );

  useEffect(() => {
    // 弹窗关闭时无需保留旧奖品，避免误用其它活动的数据
    if (editingId === null) setPrizes([]);
  }, [editingId]);

  const modalOpen = editingId !== null;

  function openCreate() {
    setEditingId(0);
    setForm(EMPTY_FORM);
    setPrizes([]);
    setDraftName('');
    setDraftCount('1');
    setDraftOrder('0');
  }

  function openEdit(activity: ActivityAdminDto) {
    setEditingId(activity.id);
    setForm({
      name: activity.activityName ?? '',
      code: activity.code ?? '',
      endDate: toDateTimeLocal(activity.activityEndDate),
      winNum:
        activity.winNum === null || activity.winNum === undefined ? '' : String(activity.winNum),
      desc: activity.activityDesc ?? '',
    });
    setDraftName('');
    setDraftCount('1');
    setDraftOrder('0');
    void loadPrizes(activity.id);
  }

  function closeModal() {
    setEditingId(null);
    setPrizes([]);
    setDraftName('');
    setDraftCount('1');
    setDraftOrder('0');
  }

  async function handleSaveActivity() {
    if (saving) return;
    const name = form.name.trim();
    const code = form.code.trim();
    if (!name) {
      showToast('活动名称不能为空', 'error');
      return;
    }
    if (!code) {
      showToast('活动 code 不能为空', 'error');
      return;
    }
    if (!form.endDate) {
      showToast('请选择开奖时间', 'error');
      return;
    }
    setSaving(true);
    try {
      const payload: SaveActivityPayload = {
        activityName: name,
        code,
        activityEndDate: form.endDate,
        winNum: form.winNum === '' ? null : Number(form.winNum),
        activityDesc: form.desc.trim(),
      };
      if (editingId) payload.id = editingId;
      const res = await saveActivity(payload);
      if (res.code !== 200) {
        showToast(res.msg || '保存失败', 'error');
        return;
      }
      showToast(res.msg || '已保存');
      const saved = res.data;
      if (saved && saved.id) {
        // 新建后不关弹窗，直接允许继续配奖品
        setEditingId(saved.id);
        void loadPrizes(saved.id);
      }
      void load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败，请重试', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddPrize() {
    if (!editingId || prizeBusy) return;
    const nm = draftName.trim();
    if (!nm) {
      showToast('奖品名称不能为空', 'error');
      return;
    }
    setPrizeBusy(true);
    try {
      const res = await savePrize({
        activityId: editingId,
        prizeName: nm,
        count: Number(draftCount) || 0,
        order: draftOrder || '0',
      });
      if (res.code !== 200) {
        showToast(res.msg || '添加失败', 'error');
        return;
      }
      showToast('奖品已添加');
      setDraftName('');
      setDraftCount('1');
      setDraftOrder('0');
      void loadPrizes(editingId);
      void load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '添加失败，请重试', 'error');
    } finally {
      setPrizeBusy(false);
    }
  }

  function updatePrize(updated: ActivityPrize) {
    setPrizes((cur) => cur.map((p) => (p.id === updated.id ? updated : p)));
  }

  async function handleSavePrize(prize: ActivityPrize) {
    if (!editingId || prizeBusy) return;
    if (!prize.prizeName.trim()) {
      showToast('奖品名称不能为空', 'error');
      return;
    }
    setPrizeBusy(true);
    try {
      const res = await savePrize({
        id: prize.id,
        activityId: editingId,
        prizeName: prize.prizeName.trim(),
        count: prize.count,
        order: prize.order,
      });
      if (res.code !== 200) {
        showToast(res.msg || '保存失败', 'error');
        return;
      }
      showToast('已保存');
      void loadPrizes(editingId);
      void load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败，请重试', 'error');
    } finally {
      setPrizeBusy(false);
    }
  }

  async function handleDeletePrize(prize: ActivityPrize) {
    try {
      const res = await deletePrize(prize.id);
      if (res.code !== 200) {
        showToast(res.msg || '删除失败', 'error');
      } else {
        showToast(`已删除奖品「${prize.prizeName}」`);
        if (editingId) void loadPrizes(editingId);
        void load();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败，请重试', 'error');
    } finally {
      setConfirmDeletePrize(null);
    }
  }

  async function handleDeleteActivity(activity: ActivityAdminDto) {
    try {
      const res = await deleteActivity(activity.id);
      if (res.code !== 200) {
        showToast(res.msg || '删除失败', 'error');
      } else {
        showToast(`已删除活动「${activity.activityName}」`);
        if (editingId === activity.id) closeModal();
        void load();
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '删除失败，请重试', 'error');
    } finally {
      setConfirmDeleteActivity(null);
    }
  }

  async function openJoin(activity: ActivityAdminDto) {
    setJoinActivity(activity);
    setJoins([]);
    setJoinLoading(true);
    try {
      const res = await getJoinList(activity.id, 1, 200);
      setJoins(res.code === 200 ? res.data?.records ?? [] : []);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '参与名单加载失败', 'error');
    } finally {
      setJoinLoading(false);
    }
  }

  return (
    <div>
      {/*
        工具行：左边一句「奖品在哪改」的说明，右边「新建活动」。
        原来这里只有右侧一个按钮、左边整片空着 —— 而「奖品怎么维护」恰恰是最容易找不到的
        入口（在「编辑」弹窗里、且要先保存活动）。常显布局之后正好用这行把话说明白。
      */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-gray-500">
          活动信息与奖品都在「编辑」里：保存活动后即可逐条添加 / 排序奖品，数量即中奖名额。
        </p>
        <button
          type="button"
          onClick={openCreate}
          className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700"
        >
          新建活动
        </button>
      </div>

      {loading && <ListLoading rows={3} />}
      {!loading && error && <ListError message={error} onRetry={() => void load()} />}
      {!loading && !error && activities.length === 0 && (
        <ListEmpty text="还没有活动，点上方「新建活动」创建第一个。" />
      )}

      {!loading && !error && activities.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-gray-200 bg-white">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead className="border-b border-gray-100 text-xs text-gray-500">
              <tr>
                <th className="px-3 py-2">#</th>
                <th className="px-3 py-2">活动名称</th>
                <th className="px-3 py-2">code</th>
                <th className="px-3 py-2">开奖时间</th>
                <th className="px-3 py-2">奖品</th>
                <th className="px-3 py-2">参与</th>
                <th className="px-3 py-2">中奖</th>
                <th className="px-3 py-2">状态</th>
                <th className="px-3 py-2">操作</th>
              </tr>
            </thead>
            <tbody>
              {activities.map((a) => (
                <tr key={a.id} className="border-b border-gray-50 last:border-0">
                  <td className="px-3 py-2 text-gray-400">{a.id}</td>
                  <td className="px-3 py-2 font-medium text-gray-900">{a.activityName}</td>
                  <td className="px-3 py-2 font-mono text-xs text-gray-500">{a.code}</td>
                  <td className="px-3 py-2 text-gray-500">{formatDateTime(a.activityEndDate)}</td>
                  <td className="px-3 py-2 text-gray-500">{a.prizeCount}</td>
                  <td className="px-3 py-2 text-gray-500">{a.joinCount}</td>
                  <td className="px-3 py-2 text-gray-500">{a.winCount}</td>
                  <td className="px-3 py-2">
                    <span
                      className={
                        'rounded-full px-2 py-0.5 text-xs ' +
                        (a.drawn
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-gray-100 text-gray-500')
                      }
                    >
                      {a.drawn ? '已开奖' : '未开奖'}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEdit(a)}
                        className="rounded border border-gray-300 px-2 py-0.5 text-xs text-gray-600 transition-colors hover:bg-gray-100"
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        onClick={() => void openJoin(a)}
                        className="rounded border border-gray-300 px-2 py-0.5 text-xs text-gray-600 transition-colors hover:bg-gray-100"
                      >
                        名单
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteActivity(a)}
                        className="rounded border border-red-200 px-2 py-0.5 text-xs text-red-600 transition-colors hover:bg-red-50"
                      >
                        删除
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* 活动编辑弹窗 */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/40 p-4"
          onClick={closeModal}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="my-8 w-full max-w-2xl rounded-lg bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-gray-900">
              {editingId ? `编辑活动 #${editingId}` : '新建活动'}
            </h3>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className="text-gray-600">活动名称</span>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
                />
              </label>
              <label className="text-sm">
                <span className="text-gray-600">活动 code</span>
                <input
                  type="text"
                  value={form.code}
                  onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
                />
              </label>
              <label className="text-sm">
                <span className="text-gray-600">开奖时间</span>
                <input
                  type="datetime-local"
                  value={form.endDate}
                  onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
                />
              </label>
              <label className="text-sm">
                <span className="text-gray-600">中奖人数（可留空，按奖品数量）</span>
                <input
                  type="number"
                  min="0"
                  value={form.winNum}
                  onChange={(e) => setForm((f) => ({ ...f, winNum: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
                />
              </label>
              <label className="text-sm sm:col-span-2">
                <span className="text-gray-600">活动描述</span>
                <input
                  type="text"
                  value={form.desc}
                  onChange={(e) => setForm((f) => ({ ...f, desc: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400 focus:ring-2 focus:ring-rose-100"
                />
              </label>
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={closeModal}
                className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-50"
              >
                关闭
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveActivity()}
                className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving ? '保存中…' : '保存活动'}
              </button>
            </div>

            <div className="mt-6 border-t border-gray-100 pt-4">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold text-gray-900">奖品</p>
                {!editingId && (
                  <span className="text-xs text-gray-400">保存活动后即可添加奖品</span>
                )}
              </div>

              {editingId === 0 && (
                <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-700">
                  请先「保存活动」，保存成功后即可在此处逐条添加奖品（数量决定中奖名额）。
                </p>
              )}

              {editingId !== 0 && (
                <>
                  {prizeLoading && <ListLoading rows={2} />}
                  {!prizeLoading && prizes.length === 0 && (
                    <p className="rounded-md bg-gray-50 px-3 py-2 text-xs text-gray-500">
                      还没有奖品 —— 点下方输入框逐条添加（数量决定中奖名额）。
                    </p>
                  )}
                  {!prizeLoading && prizes.length > 0 && (
                    <div className="space-y-2">
                      {prizes.map((p) => (
                        <div key={p.id} className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            value={p.prizeName}
                            onChange={(e) => updatePrize({ ...p, prizeName: e.target.value })}
                            placeholder="奖品名称"
                            className="min-w-[180px] flex-1 rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400"
                          />
                          <input
                            type="number"
                            min="0"
                            value={p.count}
                            onChange={(e) => updatePrize({ ...p, count: Number(e.target.value) || 0 })}
                            className="w-20 rounded-md border border-gray-300 px-2 py-1.5 text-sm outline-none focus:border-rose-400"
                          />
                          <input
                            type="text"
                            value={p.order}
                            onChange={(e) => updatePrize({ ...p, order: e.target.value })}
                            className="w-20 rounded-md border border-gray-300 px-2 py-1.5 text-sm outline-none focus:border-rose-400"
                          />
                          <button
                            type="button"
                            disabled={prizeBusy}
                            onClick={() => void handleSavePrize(p)}
                            className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-50"
                          >
                            保存
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeletePrize(p)}
                            className="rounded border border-red-200 px-2 py-1 text-xs text-red-600 transition-colors hover:bg-red-50"
                          >
                            删除
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-dashed border-gray-200 pt-3">
                    <input
                      type="text"
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      placeholder="如 一等奖 空气炸锅"
                      className="min-w-[180px] flex-1 rounded-md border border-gray-300 px-3 py-1.5 text-sm outline-none focus:border-rose-400"
                    />
                    <input
                      type="number"
                      min="0"
                      value={draftCount}
                      onChange={(e) => setDraftCount(e.target.value)}
                      className="w-20 rounded-md border border-gray-300 px-2 py-1.5 text-sm outline-none focus:border-rose-400"
                    />
                    <input
                      type="text"
                      value={draftOrder}
                      onChange={(e) => setDraftOrder(e.target.value)}
                      className="w-20 rounded-md border border-gray-300 px-2 py-1.5 text-sm outline-none focus:border-rose-400"
                    />
                    <button
                      type="button"
                      disabled={prizeBusy}
                      onClick={() => void handleAddPrize()}
                      className="rounded-md border border-rose-300 px-3 py-1.5 text-sm text-rose-600 transition-colors hover:bg-rose-50 disabled:opacity-50"
                    >
                      添加奖品
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 参与名单弹层 */}
      {joinActivity && (
        <div
          className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-black/40 p-4"
          onClick={() => setJoinActivity(null)}
          role="dialog"
          aria-modal="true"
        >
          <div
            className="my-8 w-full max-w-2xl rounded-lg bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-gray-900">
                参与名单 · {joinActivity.activityName}
              </h3>
              <button
                type="button"
                onClick={() => setJoinActivity(null)}
                className="rounded border border-gray-300 px-2 py-0.5 text-xs text-gray-600 hover:bg-gray-100"
              >
                关闭
              </button>
            </div>
            <p className="mt-1 text-xs text-gray-400">
              参与 {joins.length} 人 · 已中奖 {joins.filter((j) => j.isWin).length} 人
            </p>

            <div className="mt-3 max-h-[60vh] overflow-y-auto">
              {joinLoading && <ListLoading rows={3} />}
              {!joinLoading && joins.length === 0 && <ListEmpty text="暂无参与记录" />}
              {!joinLoading && joins.length > 0 && (
                <ul className="space-y-2">
                  {joins.map((j) => (
                    <li
                      key={j.id}
                      className="flex items-center gap-3 rounded-md border border-gray-100 bg-white p-2"
                    >
                      {j.avatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element -- 头像为外链 URL，无需 next/image
                        <img
                          src={j.avatarUrl}
                          alt={j.userName}
                          loading="lazy"
                          className="h-8 w-8 shrink-0 rounded-full object-cover"
                        />
                      ) : (
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-100 text-xs text-gray-500">
                          {(j.userName || '嘉').slice(0, 1)}
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate text-sm text-gray-900">
                        {j.userName || '（无昵称）'}
                      </span>
                      <span
                        className={
                          'shrink-0 rounded-full px-2 py-0.5 text-xs ' +
                          (j.isWin
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-gray-100 text-gray-500')
                        }
                      >
                        {j.isWin ? '已中奖' : '未中奖'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {confirmDeleteActivity && (
        <ConfirmDialog
          title="删除活动"
          message={`删除活动会连带删除它的奖品、参与与中奖记录，且不可恢复。确定删除「${confirmDeleteActivity.activityName}」？`}
          confirmText="删除"
          danger
          onCancel={() => setConfirmDeleteActivity(null)}
          onConfirm={() => handleDeleteActivity(confirmDeleteActivity)}
        />
      )}

      {confirmDeletePrize && (
        <ConfirmDialog
          title="删除奖品"
          message={`确定删除奖品「${confirmDeletePrize.prizeName}」？`}
          confirmText="删除"
          danger
          onCancel={() => setConfirmDeletePrize(null)}
          onConfirm={() => handleDeletePrize(confirmDeletePrize)}
        />
      )}
    </div>
  );
}
