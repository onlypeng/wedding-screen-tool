'use client';

/**
 * 邀请函 Tab（P2-10 / P4-08~P4-11，PORT-AD-4）。
 *
 * 容器职责：拉取生效配置（`/admin/api/setting/public`）与图片库（`/admin/api/image/list`），
 * 以「草稿 + 已保存基线」两态驱动编辑器；保存时只提交**改动过的字段**（diff），
 * 避免把 yaml 默认值一次性固化进覆盖值（照主仓库语义）。
 *
 * 子组件：
 *   · `TemplatePicker` —— 内置布局缩略图选择（写 `invite.layout`）
 *   · `InviteEditor`   —— 五标签页（照片/文字/音乐/视频/地图）+ 390×844 实时预览
 */

import { useCallback, useEffect, useState } from 'react';
import {
  getImagePage,
  getMediaList,
  getSiteSetting,
  resetSiteSetting,
  saveSiteSetting,
} from '@/lib/adminApi';
import type { ImageMetaDto, MediaMetaDto, PublicConfigDto } from '@/types/models';
import ConfirmDialog from './ConfirmDialog';
import { ListError, ListLoading } from './ListStates';
import InviteEditor, { type InviteDraft } from './InviteEditor';
import TemplatePicker from './TemplatePicker';
import type { ShowToast } from './useToast';

interface InviteTabProps {
  showToast: ShowToast;
}

/** 由公开配置构造编辑器草稿 */
function draftFromConfig(config: PublicConfigDto): InviteDraft {
  const invite = config.invite;
  return {
    layout: invite.layout || 'classic',
    photos: (invite.photos ?? []).map((p) => ({ id: p.id, url: p.url })),
    musicUrl: invite.musicUrl ?? '',
    musicName: invite.musicName ?? '',
    musicEnabled: invite.musicEnabled !== false,
    videoUrl: invite.videoUrl ?? '',
    copy: { ...(invite.copy ?? {}) },
    photoFocal: { ...(invite.photoFocal ?? {}) },
    brand: { ...config.brand },
    map: { ...config.map },
  };
}

/** 浅层 diff：只保留与基线不同的键（数组/对象整体比较） */
function shallowDiff<T extends Record<string, unknown>>(next: T, base: T | undefined): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(next) as Array<keyof T>) {
    const a = next[key];
    const b = base ? base[key] : undefined;
    if (Array.isArray(a) || (a !== null && typeof a === 'object')) {
      if (JSON.stringify(a) !== JSON.stringify(b)) out[key] = a;
    } else if (a !== b) {
      out[key] = a;
    }
  }
  return out;
}

/** 由草稿导出配置里 invite 段的「可编辑视图」（用于与基线 diff） */
function inviteView(draft: InviteDraft): Record<string, unknown> {
  return {
    layout: draft.layout,
    photos: draft.photos,
    musicUrl: draft.musicUrl,
    musicName: draft.musicName,
    musicEnabled: draft.musicEnabled,
    videoUrl: draft.videoUrl,
    copy: draft.copy,
    photoFocal: draft.photoFocal,
  };
}

/** 由配置的 invite 段导出同构视图 */
function inviteViewFromConfig(config: PublicConfigDto): Record<string, unknown> {
  const invite = config.invite;
  return {
    layout: invite.layout || 'classic',
    photos: (invite.photos ?? []).map((p) => ({ id: p.id, url: p.url })),
    musicUrl: invite.musicUrl ?? '',
    musicName: invite.musicName ?? '',
    musicEnabled: invite.musicEnabled !== false,
    videoUrl: invite.videoUrl ?? '',
    copy: { ...(invite.copy ?? {}) },
    photoFocal: { ...(invite.photoFocal ?? {}) },
  };
}

export default function InviteTab({ showToast }: InviteTabProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  /** 已保存基线（diff 用）与草稿 */
  const [saved, setSaved] = useState<PublicConfigDto | null>(null);
  const [draft, setDraft] = useState<InviteDraft | null>(null);
  const [library, setLibrary] = useState<ImageMetaDto[]>([]);
  const [audioLibrary, setAudioLibrary] = useState<MediaMetaDto[]>([]);
  /** 保存/刷新后自增，驱动预览 iframe 重载 */
  const [reloadToken, setReloadToken] = useState(0);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [settingRes, imageRes, audioRes] = await Promise.all([
        getSiteSetting(),
        getImagePage(1, 100).catch(() => null),
        getMediaList('audio').catch(() => null),
      ]);
      if (settingRes.code !== 200 || !settingRes.data?.config) {
        setError(settingRes.msg || '加载邀请函配置失败，请稍后重试');
        return;
      }
      setSaved(settingRes.data.config);
      setDraft(draftFromConfig(settingRes.data.config));
      if (imageRes && imageRes.code === 200) setLibrary(imageRes.data?.records ?? []);
      if (audioRes && audioRes.code === 200) setAudioLibrary(audioRes.data ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载邀请函配置失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const patchDraft = useCallback((patch: Partial<InviteDraft>) => {
    setDraft((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const setPhotos = useCallback((photos: InviteDraft['photos']) => {
    setDraft((prev) => (prev ? { ...prev, photos } : prev));
  }, []);

  const dirty =
    !!draft && !!saved && JSON.stringify(draft) !== JSON.stringify(draftFromConfig(saved));

  async function handleSave() {
    if (!draft || !saved || saving) return;
    const patch: Record<string, unknown> = {};
    const inviteDiff = shallowDiff(inviteView(draft), inviteViewFromConfig(saved));
    if (Object.keys(inviteDiff).length) patch.invite = inviteDiff;
    const brandDiff = shallowDiff(
      draft.brand as unknown as Record<string, unknown>,
      saved.brand as unknown as Record<string, unknown>,
    );
    if (Object.keys(brandDiff).length) patch.brand = brandDiff;
    const mapDiff = shallowDiff(
      draft.map as unknown as Record<string, unknown>,
      saved.map as unknown as Record<string, unknown>,
    );
    if (Object.keys(mapDiff).length) patch.map = mapDiff;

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
      setReloadToken((n) => n + 1);
      showToast('设置已保存，预览已刷新');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败，请重试', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    setConfirmReset(false);
    setSaving(true);
    try {
      const res = await resetSiteSetting();
      if (res.code !== 200 || !res.data?.config) {
        showToast(res.msg || '恢复默认失败', 'error');
        return;
      }
      setSaved(res.data.config);
      setDraft(draftFromConfig(res.data.config));
      setReloadToken((n) => n + 1);
      showToast('已恢复 yaml 默认配置');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '恢复默认失败，请重试', 'error');
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <ListLoading />;
  if (error) return <ListError message={error} onRetry={() => void load()} />;
  if (!draft || !saved) return <ListError message="配置为空" onRetry={() => void load()} />;

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-gray-900">
          邀请函编辑器
          {dirty && <span className="ml-2 text-xs font-normal text-amber-600">· 有未保存改动</span>}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setReloadToken((n) => n + 1)}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100"
          >
            刷新预览
          </button>
          <button
            type="button"
            onClick={() => setConfirmReset(true)}
            disabled={saving}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
          >
            恢复默认
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || !dirty}
            className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            {saving ? '保存中…' : '保存并刷新预览'}
          </button>
        </div>
      </div>

      <TemplatePicker
        value={draft.layout}
        onChange={(layout) => patchDraft({ layout })}
        disabled={saving}
      />

      <InviteEditor
        draft={draft}
        library={library}
        audioLibrary={audioLibrary}
        reloadToken={reloadToken}
        onDraftChange={patchDraft}
        onPhotosChange={setPhotos}
        showToast={showToast}
      />

      {confirmReset && (
        <ConfirmDialog
          title="恢复默认配置"
          message="将清除后台保存的全部邀请函/大屏覆盖值，回到 application.yaml 的默认配置。确定继续吗？"
          confirmText="恢复默认"
          danger
          onCancel={() => setConfirmReset(false)}
          onConfirm={() => handleReset()}
        />
      )}
    </section>
  );
}
