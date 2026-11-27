'use client';

/**
 * 邀请函 Tab：拉取生效配置与图片库，用「草稿 + 已保存基线」两态驱动编辑器，
 * 保存只提交改动过的字段（diff），避免把 yaml 默认值固化成覆盖值。
 *
 * <p>一级页签 `data-invite-page`：编辑与预览 / 出席回执（回执原为左导航独立项，
 * 现已并入）。页头吸顶，长表单里不用滚回顶部才能保存。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getImagePage,
  getMediaList,
  getSiteSetting,
  resetSiteSetting,
  saveSiteSetting,
} from '@/lib/adminApi';
import type {
  ImageMetaDto,
  InviteFocal,
  InvitePhoto,
  MediaMetaDto,
  PublicConfigDto,
  PublicMap,
  PublicShare,
} from '@/types/models';
import { convertStoredPoint, normalizeProvider, type MapProvider } from '@/lib/geo';
import ConfirmDialog from './ConfirmDialog';
import GuestLinkCard from './GuestLinkCard';
import { ListError, ListLoading } from './ListStates';
import InviteEditor, { type InviteDraft } from './InviteEditor';
import PublicSettingsDialog from './PublicSettingsDialog';
import RsvpPanel from './RsvpPanel';
import TemplatePicker from './TemplatePicker';
import type { ShowToast } from './useToast';

interface InviteTabProps {
  showToast: ShowToast;
}

/** 本页的一级页签（编辑 / 回执） */
const INVITE_PAGES = [
  { key: 'edit', label: '编辑与预览' },
  { key: 'rsvp', label: '出席回执' },
] as const;

type InvitePage = (typeof INVITE_PAGES)[number]['key'];

/** 空分享配置兜底：保证输入框始终受控（缺字段时不会从受控变非受控） */
const EMPTY_SHARE = { link: '', title: '', desc: '', imageUrl: '' };

/**
 * 焦点表视图：`{模板 layout: {槽位号: {x, y, s}}}` —— 不同模板的显示范围各自一份。
 *
 * <p>「构造草稿」与「构造基线视图」两个出处必须是同一个形状，
 * 否则 `dirty` 会把「两张表键顺序不同」判成「有改动」，按钮永远亮着。
 * 所以这里只写一份，两边都来拿。
 *
 * <p>只做一层浅拷贝（够用了）：写的时候是整体换掉某个模板的桶，不会就地改下一层。
 */
function photoFocalView(
  invite: PublicConfigDto['invite'],
): Record<string, Record<string, InviteFocal>> {
  return { ...(invite?.photoFocal ?? {}) };
}

/**
 * 照片存档视图：`{模板 layout: [照片…]}` —— 每个模板各自一组。
 *
 * <p>与 {@link photoFocalView} 同样的理由必须**只写一份**：`draftFromConfig` 与
 * `inviteViewFromConfig` 产出的形状要逐字节一致，否则 `dirty` 会把「只是把里层的
 * 数组换成了新对象」判成「有改动」，保存按钮永远亮着。
 */
function photoSetsView(invite: PublicConfigDto['invite']): Record<string, InvitePhoto[]> {
  const src = invite?.photoSets ?? {};
  const out: Record<string, InvitePhoto[]> = {};
  for (const key of Object.keys(src)) {
    out[key] = (src[key] ?? []).map((p) => ({ id: p.id, url: p.url }));
  }
  return out;
}

/**
 * 把「与当前这组完全一样」的桶丢掉。
 *
 * <p>只影响 diff 判定，不影响落库内容。为的是让**「切过去看一眼再切回来」不算改动**：
 * 切模板时会把旧模板那组收回桶里（见 {@link patchDraft}），如果不做这一步，
 * A→B→A 之后桶里留着 `{A: 与 photos 相同, B: 与 photos 相同}`，`dirty` 恒为真、
 * 「有未保存改动」一直亮着 —— 用户会以为必须保存，而这一保存只是把一份冗余存档写进库。
 *
 * <p>丢掉是**安全**的：桶里没有某套模板时，切过去会沿用当前这组（内容完全一致），
 * 行为与「桶里存着一份相同的」逐像素等价。
 */
function normalizePhotoSets(
  sets: Record<string, InvitePhoto[]>,
  photos: InvitePhoto[],
): Record<string, InvitePhoto[]> {
  const want = JSON.stringify(photos);
  const out: Record<string, InvitePhoto[]> = {};
  for (const key of Object.keys(sets)) {
    if (JSON.stringify(sets[key]) === want) continue;
    out[key] = sets[key];
  }
  return out;
}

/** 由公开配置构造编辑器草稿 */
function draftFromConfig(config: PublicConfigDto): InviteDraft {
  const invite = config.invite;
  const photos = (invite.photos ?? []).map((p) => ({ id: p.id, url: p.url }));
  return {
    layout: invite.layout || 'classic',
    photos,
    musicUrl: invite.musicUrl ?? '',
    musicName: invite.musicName ?? '',
    musicEnabled: invite.musicEnabled !== false,
    videoUrl: invite.videoUrl ?? '',
    copy: { ...(invite.copy ?? {}) },
    photoFocal: photoFocalView(invite),
    // 归一必须与 inviteView 一致：`dirty` 是整份草稿的 JSON 比对，
    // 基线这边少归一次就会「切过去再切回来仍然算改动」。
    photoSets: normalizePhotoSets(photoSetsView(invite), photos),
    brand: { ...config.brand },
    map: { ...config.map },
    share: { ...EMPTY_SHARE, ...(config.share ?? {}) },
    accessCodeHash: invite.accessCodeHash ?? '',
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
    photoSets: normalizePhotoSets(draft.photoSets, draft.photos),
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
    photoFocal: photoFocalView(invite),
    // 与 inviteView(draft) 同一套归一：否则「桶里存着与 photos 相同的一份」会被判成改动
    photoSets: normalizePhotoSets(
      photoSetsView(invite),
      (invite.photos ?? []).map((p) => ({ id: p.id, url: p.url })),
    ),
  };
}

/** 由配置的 share 段导出同构视图（与 EMPTY_SHARE 同键，diff 才不会漏） */
function shareViewFromConfig(config: PublicConfigDto): Record<string, unknown> {
  return { ...EMPTY_SHARE, ...(config.share ?? {}) };
}

export default function InviteTab({ showToast }: InviteTabProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  /** 一级页签：编辑邀请函 / 看出席回执（回执并入本页，见文件头） */
  const [page, setPage] = useState<InvitePage>('edit');

  /** 已保存基线（diff 用）与草稿 */
  const [saved, setSaved] = useState<PublicConfigDto | null>(null);
  const [draft, setDraft] = useState<InviteDraft | null>(null);
  const [library, setLibrary] = useState<ImageMetaDto[]>([]);
  const [audioLibrary, setAudioLibrary] = useState<MediaMetaDto[]>([]);
  /** 保存/刷新后自增，驱动预览 iframe 重载 */
  const [reloadToken, setReloadToken] = useState(0);
  /**
   * 预览 iframe 的引用由**本容器**持有，再传给编辑器与预览画幅。
   *
   * classic 的编辑桥（在预览里高亮/点选照片槽位）要直接读 `contentDocument`，
   * 而画幅的摆位又归本页管 —— 两处要的是同一个 iframe，于是 ref 放在共同父级。
   */
  const frameRef = useRef<HTMLIFrameElement>(null);

  /** 「公共设置」弹层（分享卡片 + 地图凭证；全站配置，不随模板切换） */
  const [publicOpen, setPublicOpen] = useState(false);
  /**
   * 公共设置弹层里嵌着裁切器（或裁切请求在飞）时为 true：屏蔽弹层自身的
   * Esc / 遮罩 / 关闭。Esc 是窗口级监听，两层各有一个 —— 不屏蔽就会
   * 一下关两层，而裁切结果照常落进草稿（UI 全关、改动静默发生）。
   */
  const [publicBlocked, setPublicBlocked] = useState(false);

  /** 改地图凭证字段（弹层用） */
  const patchMap = useCallback(
    (patch: Partial<PublicMap>) => {
      setDraft((prev) => (prev ? { ...prev, map: { ...prev.map, ...patch } } : prev));
    },
    [],
  );

  /**
   * 换地图服务商：**必须顺带换算坐标**（百度 BD-09 / 高德 GCJ-02 差几百米）。
   *
   * <p>原本住在编辑器里，随「地图凭证」一起挪到公共设置 —— 凭证不在编辑区了，
   * 换算入口自然也该跟着走，否则会出现「在弹层里换了服务商、坐标却没换算」。
   */
  const switchMapProvider = useCallback(
    (next: MapProvider) => {
      setDraft((prev) => {
        if (!prev) return prev;
        const from = normalizeProvider(prev.map.provider);
        if (next === from) return prev;
        const [lng, lat] = convertStoredPoint(
          Number(prev.map.longitude) || 0,
          Number(prev.map.latitude) || 0,
          from,
          next,
        );
        showToast(
          `已切到${next === 'amap' ? '高德' : '百度'}，原坐标已换算为${
            next === 'amap' ? 'GCJ-02' : 'BD-09'
          }`,
        );
        return {
          ...prev,
          map: {
            ...prev.map,
            provider: next,
            longitude: Math.round(lng * 1e6) / 1e6,
            latitude: Math.round(lat * 1e6) / 1e6,
          },
        };
      });
    },
    [showToast],
  );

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

  /**
   * 改草稿（含**切模板时的照片换桶**）。
   *
   * <p>为什么要在这里拦一道：「每个模板各自一组照片」的约定是
   * `photos` 永远等于当前 layout 那一组、`photoSets` 收着其余模板的。
   * 切模板那一刻必须**同一个 setState 里**把旧模板的收回桶、把新模板的放出来，
   * 否则编辑器会先用旧模板的照片重建槽位（按顺序循环铺满），
   * 于是「film 的 7 号拼贴主图」会变成 cream 的「相册第二排」—— 照片全错位。
   *
   * <p>新模板还没有存档时**沿用当前这组**（复制一份进去）：留空的话预览一片空框，
   * 看着像模板坏了；复制是安全的 —— 落进的是新桶，改它不会回头动旧模板。
   */
  const patchDraft = useCallback((patch: Partial<InviteDraft>) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const nextLayout = patch.layout;
      if (nextLayout == null || nextLayout === prev.layout) return { ...prev, ...patch };
      const bucket = { ...prev.photoSets, [prev.layout]: prev.photos };
      const incoming = bucket[nextLayout];
      return {
        ...prev,
        ...patch,
        photoSets: bucket,
        // 没存过 → 沿用当前这组（同时写进新桶，避免下次切回来又丢）
        photos: incoming ? incoming : prev.photos,
      };
    });
  }, []);

  const setPhotos = useCallback((photos: InviteDraft['photos']) => {
    setDraft((prev) => (prev ? { ...prev, photos } : prev));
  }, []);

  /**
   * 是否有「保存得动」的改动。
   *
   * <p>判据与 {@link handleSave} 组 patch 时**逐字段一致**（同一组 view + shallowDiff），
   * 而不是拿整份草稿 `JSON.stringify` 去比。整份比对会误报两次：
   * ① 切模板时桶里多出来的一层（`photoSets`）—— 切过去看一眼再切回来也会亮「有未保存改动」；
   * ② 任何「视图里有、保存时不看」的字段（比如访问口令哈希）。
   * 结果是用户被逼着点一次没有意义的保存。
   */
  const dirty =
    !!draft
    && !!saved
    && (
      Object.keys(shallowDiff(inviteView(draft), inviteViewFromConfig(saved))).length > 0
      || Object.keys(shallowDiff(
        draft.brand as unknown as Record<string, unknown>,
        saved.brand as unknown as Record<string, unknown>,
      )).length > 0
      || Object.keys(shallowDiff(
        draft.map as unknown as Record<string, unknown>,
        saved.map as unknown as Record<string, unknown>,
      )).length > 0
      || Object.keys(shallowDiff(
        draft.share as unknown as Record<string, unknown>,
        shareViewFromConfig(saved),
      )).length > 0
    );

  async function handleSave() {
    if (!draft || !saved || saving) return;
    const patch: Record<string, unknown> = {};
    /*
     * 不需要在这里「补一份当前模板的存档」：`photos` 本身就是当前模板那一组，
     * 切换模板那一刻会把它写进桶里（见 patchDraft），跨会话也不会丢
     * （新会话切走时 `prev.photos` 同样就是它）。
     * 反过来，把与 `photos` 相同的桶也存下来只会让「切过去看一眼再切回来」变成一次真实的保存。
     */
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
    const shareDiff = shallowDiff(
      draft.share as unknown as Record<string, unknown>,
      shareViewFromConfig(saved),
    );
    if (Object.keys(shareDiff).length) patch.share = shareDiff;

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
      // 保存与应用至预览彻底分开：这里只落库，预览是否重载由「应用至预览」按钮决定。
      showToast('设置已保存，点「应用至预览」可查看最新效果');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败，请重试', 'error');
    } finally {
      setSaving(false);
    }
  }

  /** 复制宾客可直接打开的邀请函首页地址（与「一客一链接」同 origin，去掉 ?to=） */
  const copyInviteUrl = useCallback(async () => {
    const url = `${window.location.origin}/invitation`;
    try {
      await navigator.clipboard.writeText(url);
      showToast('邀请函地址已复制到剪贴板');
    } catch {
      // 非安全上下文 / 无权限：退化为把地址摆到界面上让人手抄
      showToast(`邀请函地址：${url}`, 'error');
    }
  }, [showToast]);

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
    <section className="mx-auto flex w-full max-w-[1600px] flex-col gap-5 px-1">
      {/*
        吸顶页头：一级页签（编辑 / 回执）+ 动作按钮。
        以前页头随页面滚走，长表单里改到一半要保存得先滚回顶部 —— 现在它贴在视口顶上。
      */}
      <div
        data-testid="invite-page-head"
        className="sticky top-0 z-20 -mx-1 -mt-4 border-b border-gray-200 bg-gray-50/95 px-1 pb-3 pt-4 backdrop-blur"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            {/* 窄屏把标题压到 text-sm：一行才放得下「标题 + 两个页签」，不然页头变三行 */}
            <h2 className="text-sm font-semibold text-gray-900 sm:text-base">婚礼邀请函</h2>
            <div
              role="tablist"
              aria-label="邀请函页面"
              data-testid="invite-page-tabs"
              className="inline-flex flex-wrap gap-1 rounded-lg border border-gray-200 bg-white p-1"
            >
              {INVITE_PAGES.map((item) => {
                const active = page === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    data-invite-page={item.key}
                    onClick={() => setPage(item.key)}
                    className={
                      'flex h-8 items-center rounded-md px-3 text-sm transition-colors ' +
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 ' +
                      (active
                        ? 'bg-rose-600 font-medium text-white'
                        : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900')
                    }
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
            {page === 'edit' && dirty ? (
              <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs text-amber-700">
                有未保存改动
              </span>
            ) : null}
          </div>

          {page === 'edit' ? (
            <div className="flex flex-wrap items-center gap-2">
              {/*
                公共设置（分享卡片 / 地图凭证）：全站配置，不属于任何模板。
                原先它们夹在编辑区里，挤占「编辑这个模板」的动线 —— 收进弹层后，
                编辑区剩下的就全是本场婚礼的内容。
              */}
              <button
                type="button"
                data-testid="open-public-settings"
                onClick={() => setPublicOpen(true)}
                disabled={saving}
                className="rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-700 transition-colors hover:bg-gray-100 disabled:opacity-60 sm:px-3 sm:text-sm"
              >
                公共设置
              </button>
              <button
                type="button"
                data-testid="copy-invite-url"
                onClick={() => void copyInviteUrl()}
                className="rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-600 transition-colors hover:bg-gray-100 sm:px-3 sm:text-sm"
              >
                复制邀请函地址
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                disabled={saving}
                className="rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60 sm:px-3 sm:text-sm"
              >
                恢复默认
              </button>
              {/*
                保存只落库，不再顺带刷新预览。「应用至预览」移到「选择模板」卡片里，
                紧挨模板选择器 —— 换模板后想看效果就地刷新，不必回滚到页头。

                ★ 不要按 `!dirty` 禁用：没有改动时按钮灰着，用户会以为它坏了；
                  点一下由 handleSave 给出「没有改动需要保存」的明确反馈。
              */}
              <button
                type="button"
                data-testid="save-invite"
                onClick={() => void handleSave()}
                disabled={saving}
                className="rounded-md bg-rose-600 px-3 py-1.5 text-xs text-white transition-colors hover:bg-rose-700 disabled:opacity-60 sm:px-4 sm:text-sm"
              >
                {saving ? '保存中…' : '保存'}
              </button>
            </div>
          ) : (
            <p className="text-xs text-gray-400">
              宾客在请柬里提交的出席意向 · 后台只读，不代改
            </p>
          )}
        </div>
      </div>

      {page === 'rsvp' ? (
        /*
          回执页：整宽只读视图。包一层白卡，与编辑页的卡片语言一致；
          它自己的「刷新 / 导出 CSV」按钮保留在面板内（那是回执自己的动作）。
        */
        <div className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5" data-testid="invite-rsvp-card">
          <RsvpPanel showToast={showToast} />
        </div>
      ) : (
        /*
          两列：左列「模板选择 → 编辑表单 → 宾客链接」按序排（各自一张白卡），
          右列只放手机预览（sticky）。此前三者都是一条通栏，页面纵向被切成好几段。
        */
        <InviteEditor
          draft={draft}
          library={library}
          audioLibrary={audioLibrary}
          reloadToken={reloadToken}
          frameRef={frameRef}
          above={
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <TemplatePicker
                value={draft.layout}
                onChange={(layout) => patchDraft({ layout })}
                disabled={saving}
              />
              {/*
                「应用至预览」紧挨模板选择器：换模板 / 或任何草稿改动后想看效果，
                就地重载 iframe 拉取最新草稿；它与「保存」互不联动。
              */}
              <div className="mt-3 flex items-center gap-3 border-t border-gray-100 pt-3">
                <button
                  type="button"
                  data-testid="refresh-preview"
                  onClick={() => setReloadToken((n) => n + 1)}
                  className="inline-flex items-center rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-100"
                >
                  应用至预览
                </button>
                <span className="text-xs text-gray-400">
                  只更新右侧预览，不会保存；保存请点页头的「保存」
                </span>
              </div>
            </div>
          }
          onDraftChange={patchDraft}
          onPhotosChange={setPhotos}
          showToast={showToast}
          below={
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <GuestLinkCard showToast={showToast} />
            </div>
          }
        />
      )}

      {/* 公共设置弹层：分享卡片 + 地图凭证（改的是同一份草稿，随页头保存一起生效） */}
      {publicOpen && draft ? (
        <PublicSettingsDialog
          share={draft.share}
          map={draft.map}
          accessCodeSet={draft.accessCodeHash !== ''}
          showToast={showToast}
          provider={normalizeProvider(draft.map.provider)}
          library={library}
          disabled={saving}
          blockClose={publicBlocked}
          onBlockCloseChange={setPublicBlocked}
          onShareChange={(share: PublicShare) => patchDraft({ share })}
          onMapPatch={patchMap}
          onProviderChange={switchMapProvider}
          onSave={() => {
            void handleSave();
            setPublicOpen(false);
          }}
          onClose={() => setPublicOpen(false)}
        />
      ) : null}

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
