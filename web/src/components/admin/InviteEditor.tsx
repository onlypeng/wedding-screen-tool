'use client';

/**
 * 邀请函编辑器（PORT-AD-4 / docs/06 §9.3，五标签页：照片 / 文字 / 音乐 / 视频 / 地图）。
 *
 * 右侧是**真实的邀请页**实时预览（`<iframe>`，画幅 390×844）：classic 走 `/invitation`，
 * 其余布局走 `/invite/<layout>/`，均带 `?__edit=1` 进入编辑态。
 *
 * 与预览的协议（见 `web/public/invite/public/js/invite-edit.js`）：
 *   · 入站（本组件 → iframe）：`{__wedHighlight:n}` / `{__wedHighlight:n,__wedScroll:true}`
 *     / `{__wedRevealAll:bool}`
 *   · 出参（iframe → 本组件）：`{__weddingEdit:'slot',slot,page}`（点照片换图）、
 *     `{__weddingFocal:{slot,x,y,s}}`（拖拽调焦点）
 *
 * 照片槽位与草稿的对应（复刻主仓库）：槽位表按布局展开，草稿照片按顺序循环预填；
 * 保存时把「已填槽位」按序导出为 `invite.photos`。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { imageRawSrc } from '@/lib/adminApi';
import type {
  ImageMetaDto,
  InviteFocal,
  InvitePhoto,
  MediaMetaDto,
  PublicBrand,
  PublicMap,
} from '@/types/models';
import MapPicker, { type PickedPoint } from './MapPicker';
import ConfirmDialog from './ConfirmDialog';
import type { ShowToast } from './useToast';

// ======================================================================
// 草稿类型（InviteTab 持有，编辑器只读 + 回写补丁）
// ======================================================================

/** 邀请函编辑器草稿：brand / map / invite 三段中可编辑的字段 */
export interface InviteDraft {
  layout: string;
  photos: InvitePhoto[];
  musicUrl: string;
  musicName: string;
  musicEnabled: boolean;
  videoUrl: string;
  copy: Record<string, string>;
  photoFocal: Record<string, InviteFocal>;
  brand: PublicBrand;
  map: PublicMap;
}

// ======================================================================
// 布局槽位与文案注册表（照主仓库 LAYOUT_SLOTS / EDITOR_COPY）
// ======================================================================

/** 各布局页面的照片槽位号（与页面里 photo/N.jpg 的 N 一一对应） */
const LAYOUT_SLOTS: Record<string, number[]> = {
  classic: [1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
  modern: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  chinese: [2, 3, 4, 5, 6, 7, 8, 9],
  ins: [1, 2, 3, 4, 5, 6, 7, 8],
  forest: [1, 2, 3, 4, 5],
  night: [1, 2, 3, 4, 5],
  cream: [1, 2, 3, 4],
  film: [1, 2, 3, 4, 5],
  garden: [1, 2, 3, 4, 5, 6],
};

/** 取布局槽位（未知布局回落到 classic） */
function layoutSlots(layout: string): number[] {
  return LAYOUT_SLOTS[layout] ?? LAYOUT_SLOTS.classic;
}

/** 布局级模板文案覆盖项（键对应静态模板里的 data-copy） */
const EDITOR_COPY: Record<
  string,
  Array<{ key: string; label: string; multiline?: boolean; hint?: string }>
> = {
  modern: [
    { key: 'modern_letter', label: '邀请词', multiline: true, hint: '日期与地点已自动带入，改写时按原文折行' },
    { key: 'modern_moments_en', label: '「幸福瞬间」英文标题' },
    { key: 'modern_moments_title', label: '「幸福瞬间」标题' },
  ],
  ins: [{ key: 'ins_letter', label: '邀请词', multiline: true, hint: '日期与地点已自动带入' }],
  chinese: [{ key: 'chinese_footer', label: '结尾祝语' }],
};

/** 品牌文案字段（文字标签页） */
const BRAND_FIELDS: Array<{ key: keyof PublicBrand; label: string; placeholder?: string }> = [
  { key: 'groom', label: '新郎', placeholder: '如：张伟' },
  { key: 'bride', label: '新娘', placeholder: '如：李娜' },
  { key: 'weddingDate', label: '结婚日期（阳历）', placeholder: '2023-10-03（农历自动换算）' },
  { key: 'dateShort', label: '日期短文案', placeholder: '如：10月3日' },
  { key: 'place', label: '地点', placeholder: '如：杭州·西湖国宾馆' },
  { key: 'address', label: '详细地址', placeholder: '如：浙江省杭州市西湖区…' },
  { key: 'contact', label: '联系方式', placeholder: '如：138-0000-0000' },
  { key: 'title', label: '标题', placeholder: '如：我们结婚啦' },
];

// ======================================================================
// 农历预览（复用主仓库静态资产 lunar.js，零新增依赖）
// ======================================================================

interface LunarApi {
  fromSolar: (date: Date) => string;
}

let lunarLoading: Promise<void> | null = null;

/** 按需注入 /invite/public/js/lunar.js（只在文字标签页用到） */
function loadLunarScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if ((window as unknown as { __LUNAR__?: LunarApi }).__LUNAR__) return Promise.resolve();
  if (lunarLoading) return lunarLoading;
  lunarLoading = new Promise<void>((resolve) => {
    const script = document.createElement('script');
    script.src = '/invite/public/js/lunar.js';
    script.onload = () => resolve();
    script.onerror = () => resolve();
    document.head.appendChild(script);
  });
  return lunarLoading;
}

/** 阳历串 → 农历文本（解析失败返回空串） */
function computeLunar(solar: string): string {
  const api = (window as unknown as { __LUNAR__?: LunarApi }).__LUNAR__;
  if (!api || !solar) return '';
  const matched = String(solar).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  if (!matched) return '';
  const date = new Date(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3]));
  if (Number.isNaN(date.getTime())) return '';
  try {
    return api.fromSolar(date) ?? '';
  } catch {
    return '';
  }
}

// ======================================================================
// 组件
// ======================================================================

/** 槽位草稿：n = 槽位号，photo = 该槽照片（null = 待选） */
interface SlotDraft {
  n: number;
  photo: InvitePhoto | null;
}

/** 预览恢复位置（编辑完某槽位回到原位） */
interface Restore {
  goto?: number;
  scrollto?: number;
}

type EditorTab = 'slots' | 'text' | 'music' | 'video' | 'map';

const TABS: Array<{ key: EditorTab; label: string }> = [
  { key: 'slots', label: '照片' },
  { key: 'text', label: '文字' },
  { key: 'music', label: '音乐' },
  { key: 'video', label: '视频' },
  { key: 'map', label: '地图' },
];

interface InviteEditorProps {
  draft: InviteDraft;
  /** 图片库（来自 /admin/api/image/list，用于槽位换图） */
  library: ImageMetaDto[];
  /** 曲库音频（来自 /media/list?kind=audio，用于背景音乐选择） */
  audioLibrary: MediaMetaDto[];
  /** 保存成功后自增：用于刷新预览 iframe（拉取最新已保存配置） */
  reloadToken: number;
  /** 回写草稿补丁（文字 / 音乐 / 视频 / 地图 / 焦点） */
  onDraftChange: (patch: Partial<InviteDraft>) => void;
  /** 回写照片草稿（由父级落到 draft.photos） */
  onPhotosChange: (photos: InvitePhoto[]) => void;
  showToast: ShowToast;
}

/** 拼接预览 iframe 地址（`__edit=1` 进编辑态） */
function buildFrameSrc(
  layout: string,
  slots: SlotDraft[],
  restore: Restore,
  version: number,
): string {
  const base = layout === 'classic' ? '/invitation' : `/invite/${layout}/`;
  const params = new URLSearchParams();
  params.set('__edit', '1');
  const draftList = slots
    .filter((s) => s.photo)
    .map((s) => ({ n: s.n, url: s.photo?.url ?? '' }));
  if (draftList.length) params.set('__draft', JSON.stringify(draftList));
  if (layout === 'classic' && typeof restore.goto === 'number' && restore.goto >= 0) {
    params.set('__goto', String(restore.goto));
  } else if (typeof restore.scrollto === 'number' && restore.scrollto > 0) {
    params.set('__scrollto', String(restore.scrollto));
  }
  if (version > 0) params.set('v', String(version));
  return `${base}?${params.toString()}`;
}

export default function InviteEditor({
  draft,
  library,
  audioLibrary,
  reloadToken,
  onDraftChange,
  onPhotosChange,
  showToast,
}: InviteEditorProps) {
  const [activeTab, setActiveTab] = useState<EditorTab>('slots');
  const [revealAll, setRevealAll] = useState(false);
  const [activeRow, setActiveRow] = useState<number | null>(null);
  const [picking, setPicking] = useState<{ slot: number; page: number } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [restore, setRestore] = useState<Restore>({});
  const [lunarText, setLunarText] = useState('');

  const frameRef = useRef<HTMLIFrameElement>(null);

  // 以布局 + 已保存照片初始化槽位（布局切换时重建）
  const layoutKey = draft.layout;
  const [slots, setSlots] = useState<SlotDraft[]>(() =>
    layoutSlots(layoutKey).map((n) => ({ n, photo: null })),
  );
  const initKeyRef = useRef('');

  // 最新值 ref：供稳定的事件监听器读取
  const draftRef = useRef(draft);
  const slotsRef = useRef(slots);
  const onDraftChangeRef = useRef(onDraftChange);
  const onPhotosChangeRef = useRef(onPhotosChange);
  const showToastRef = useRef(showToast);
  useEffect(() => {
    draftRef.current = draft;
    slotsRef.current = slots;
    onDraftChangeRef.current = onDraftChange;
    onPhotosChangeRef.current = onPhotosChange;
    showToastRef.current = showToast;
  }, [draft, slots, onDraftChange, onPhotosChange, showToast]);

  // 布局变化：按新布局重建槽位（照片按顺序循环预填，复刻主仓库）
  useEffect(() => {
    if (initKeyRef.current === layoutKey) return;
    initKeyRef.current = layoutKey;
    const photos = draftRef.current.photos ?? [];
    setSlots(
      layoutSlots(layoutKey).map((n, i) => ({
        n,
        photo: photos.length ? photos[i % photos.length] : null,
      })),
    );
    setActiveRow(null);
    setRestore({});
  }, [layoutKey]);

  /** 提交槽位变更：同步草稿照片 + 刷新预览（回到编辑位置） */
  const commitSlots = useCallback((next: SlotDraft[], nextRestore: Restore = {}) => {
    setSlots(next);
    setRestore(nextRestore);
    const photos = next
      .filter((s) => s.photo)
      .map((s) => ({ id: s.photo?.id ?? 0, url: s.photo?.url ?? '' }));
    onPhotosChangeRef.current(photos);
  }, []);

  const frameSrc = useMemo(
    () => buildFrameSrc(layoutKey, slots, restore, reloadToken),
    [layoutKey, slots, restore, reloadToken],
  );

  /** 给预览 iframe 发指令（静态模板布局走它们自带的 invite-edit.js 桥） */
  const postToFrame = useCallback((message: Record<string, unknown>) => {
    try {
      frameRef.current?.contentWindow?.postMessage(message, '*');
    } catch {
      // 预览还没加载好：忽略
    }
  }, []);

  const isClassic = layoutKey === 'classic';

  // ---- classic（React 分支）的同源编辑桥 ----
  // classic 没有静态模板的 invite-edit.js，这里由父页直接操作同源 iframe 文档：
  // 高亮框 / 点击选槽 / 排版模式 / 翻页定位，效果与静态模板一致。
  const frameDoc = useCallback((): Document | null => {
    try {
      return frameRef.current?.contentDocument ?? null;
    } catch {
      return null;
    }
  }, []);

  const frameWin = useCallback((): (Window & { __INVITE_GOTO__?: (page: number) => void }) | null => {
    try {
      return (frameRef.current?.contentWindow as (Window & { __INVITE_GOTO__?: (p: number) => void })) ?? null;
    } catch {
      return null;
    }
  }, []);

  const classicPageOf = useCallback(
    (doc: Document, el: Element): number => {
      const section = el.closest('section');
      if (!section) return -1;
      return Array.from(doc.querySelectorAll('section')).indexOf(section);
    },
    [],
  );

  /** 高亮框那一层（挂在 iframe 文档内，fixed 定位，照片被盖住也看得见） */
  const classicOverlay = useCallback((doc: Document): HTMLDivElement | null => {
    if (!doc.body) return null;
    let box = doc.getElementById('wedAdminHover') as HTMLDivElement | null;
    if (!box) {
      box = doc.createElement('div');
      box.id = 'wedAdminHover';
      box.style.cssText =
        'position:fixed;z-index:2147483646;pointer-events:none;border-radius:4px;' +
        'outline:2px dashed #ff6b8f;outline-offset:-2px;' +
        'box-shadow:0 0 0 9999px rgba(8,8,12,.28) inset;display:none';
      doc.body.appendChild(box);
    }
    return box;
  }, []);

  const classicHighlight = useCallback(
    (slot: number, scroll: boolean) => {
      const doc = frameDoc();
      if (!doc) return;
      const box = classicOverlay(doc);
      if (!box) return;
      if (!slot) {
        box.style.display = 'none';
        return;
      }
      const el = doc.querySelector<HTMLElement>(`[data-slot="${slot}"]`);
      if (!el) {
        box.style.display = 'none';
        return;
      }
      const draw = () => {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) {
          box.style.display = 'none';
          return;
        }
        box.style.display = 'block';
        box.style.left = `${r.left}px`;
        box.style.top = `${r.top}px`;
        box.style.width = `${r.width}px`;
        box.style.height = `${r.height}px`;
      };
      if (scroll) {
        const page = classicPageOf(doc, el);
        const win = frameWin();
        if (page >= 0 && win && typeof win.__INVITE_GOTO__ === 'function') {
          win.__INVITE_GOTO__(page);
          window.setTimeout(draw, 420);
          return;
        }
      }
      draw();
    },
    [classicOverlay, classicPageOf, frameDoc, frameWin],
  );

  const classicReveal = useCallback(
    (on: boolean) => {
      const doc = frameDoc();
      if (!doc || !doc.head) return;
      let style = doc.getElementById('wedAdminReveal') as HTMLStyleElement | null;
      if (!style) {
        style = doc.createElement('style');
        style.id = 'wedAdminReveal';
        doc.head.appendChild(style);
      }
      style.textContent = on ? '.anim{opacity:1!important;transform:none!important}' : '';
    },
    [frameDoc],
  );

  const attachClassicClick = useCallback(() => {
    const doc = frameDoc();
    if (!doc || !doc.body) return;
    const flag = doc as Document & { __wedAdminClick?: boolean };
    if (flag.__wedAdminClick) return;
    flag.__wedAdminClick = true;
    doc.addEventListener(
      'click',
      (event) => {
        const ev = event as MouseEvent;
        let stack: Element[] = [];
        try {
          stack = (doc.elementsFromPoint ? doc.elementsFromPoint(ev.clientX, ev.clientY) : []) as Element[];
        } catch {
          stack = [];
        }
        let holder: Element | null = null;
        for (const el of stack) {
          const direct = el.getAttribute?.('data-slot');
          if (direct) {
            holder = el;
            break;
          }
          const near = el.closest?.('[data-slot]');
          if (near) {
            holder = near;
            break;
          }
        }
        if (!holder) return;
        ev.preventDefault();
        ev.stopPropagation();
        const slot = parseInt(holder.getAttribute('data-slot') || '0', 10);
        if (!slot) return;
        const page = classicPageOf(doc, holder);
        setActiveRow(slot);
        setPicking({ slot, page });
      },
      true,
    );
  }, [classicPageOf, frameDoc]);

  // iframe 载入完成：重放排版模式状态（classic 另挂同源编辑桥）
  const onFrameLoad = useCallback(() => {
    if (isClassic) {
      attachClassicClick();
      classicReveal(revealAll);
      return;
    }
    postToFrame({ __wedRevealAll: revealAll });
  }, [attachClassicClick, classicReveal, isClassic, postToFrame, revealAll]);

  // 接收 iframe 消息：点照片换图 / 拖拽焦点
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = (event.data ?? {}) as Record<string, unknown>;
      const edit = data.__weddingEdit;
      if (edit === 'slot' && typeof data.slot === 'number') {
        const slot = Number(data.slot);
        const page = typeof data.page === 'number' ? Number(data.page) : -1;
        setActiveRow(slot);
        setPicking({ slot, page });
        return;
      }
      const focal = data.__weddingFocal as
        | { slot?: number; x?: number; y?: number; s?: number }
        | undefined;
      if (focal && typeof focal.slot === 'number') {
        const next = { ...(draftRef.current.photoFocal ?? {}) };
        next[String(focal.slot)] = {
          x: Math.round(Number(focal.x) || 50),
          y: Math.round(Number(focal.y) || 50),
          s: Math.min(3, Math.max(1, Number(focal.s) || 1)),
        };
        onDraftChangeRef.current({ photoFocal: next });
        showToastRef.current('照片焦点已记录，点「保存并刷新预览」生效');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  // 文字标签页：按需加载 lunar.js 并计算农历预览
  useEffect(() => {
    if (activeTab !== 'text') return;
    let alive = true;
    void loadLunarScript().then(() => {
      if (alive) setLunarText(computeLunar(draft.brand.weddingDate));
    });
    return () => {
      alive = false;
    };
  }, [activeTab, draft.brand.weddingDate]);

  // ---------------------------------------------------------------- 槽位操作
  /** 定位：classic 翻到该槽所在屏，滚动布局滚到该槽 */
  function restoreFor(slot: number, page: number): Restore {
    if (layoutKey === 'classic' && page >= 0) return { goto: page };
    return { scrollto: slot };
  }

  function setSlotPhoto(slot: number, photo: InvitePhoto | null, page = -1) {
    let restorePage = page;
    if (isClassic && restorePage < 0) {
      const doc = frameDoc();
      const el = doc?.querySelector(`[data-slot="${slot}"]`);
      if (doc && el) restorePage = classicPageOf(doc, el);
    }
    const next = slotsRef.current.map((s) => (s.n === slot ? { ...s, photo } : s));
    commitSlots(next, restoreFor(slot, restorePage));
  }

  function onRowEnter(slot: number) {
    if (isClassic) {
      classicHighlight(slot, false);
      return;
    }
    postToFrame({ __wedHighlight: slot });
  }

  function onRowLeave() {
    if (isClassic) {
      classicHighlight(0, false);
      return;
    }
    postToFrame({ __wedHighlight: 0 });
  }

  function onRowClick(slot: number) {
    setActiveRow(slot);
    if (isClassic) {
      classicHighlight(slot, true);
      return;
    }
    postToFrame({ __wedHighlight: slot, __wedScroll: true });
  }

  function fillAllSlots() {
    if (!library.length) {
      showToast('图片库还是空的，先去「图片墙」上传几张照片', 'error');
      return;
    }
    const next = layoutSlots(layoutKey).map((n, i) => ({
      n,
      photo: { id: library[i % library.length].id, url: library[i % library.length].url },
    }));
    commitSlots(next, {});
    showToast(`已按图片库顺序铺满 ${next.length} 个槽位，记得保存`);
  }

  function clearAllSlots() {
    const next = layoutSlots(layoutKey).map((n) => ({ n, photo: null }));
    commitSlots(next, {});
    setConfirmClear(false);
    showToast('已清空全部槽位，记得保存');
  }

  function toggleRevealAll() {
    const next = !revealAll;
    setRevealAll(next);
    if (isClassic) classicReveal(next);
    else postToFrame({ __wedRevealAll: next });
    showToast(next ? '已切到排版模式：照片全部可见可点' : '已切回动画预览：与宾客看到的一致');
  }

  // ---------------------------------------------------------------- 文字 / 音乐 / 地图
  function patchBrand(key: keyof PublicBrand, value: string) {
    onDraftChange({ brand: { ...draft.brand, [key]: value } });
  }

  function patchCopy(key: string, value: string) {
    onDraftChange({ copy: { ...draft.copy, [key]: value } });
  }

  function patchMap(patch: Partial<PublicMap>) {
    onDraftChange({ map: { ...draft.map, ...patch } });
  }

  function applyMusic(media: MediaMetaDto | null, externalUrl?: string) {
    if (media) {
      onDraftChange({ musicUrl: media.url, musicName: media.name || media.filename });
    } else if (externalUrl !== undefined) {
      onDraftChange({ musicUrl: externalUrl.trim() });
    }
  }

  const filled = slots.filter((s) => s.photo).length;
  const copyFields = EDITOR_COPY[layoutKey] ?? [];
  const pickingPhoto = picking ? slots.find((s) => s.n === picking.slot) : null;

  return (
    <div className="flex flex-col gap-4 lg:flex-row">
      {/* 左侧：标签页 + 表单 */}
      <div className="min-w-0 flex-1">
        <div className="mb-3 flex flex-wrap gap-1 border-b border-gray-200">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              aria-current={activeTab === tab.key}
              className={
                '-mb-px border-b-2 px-3 py-1.5 text-sm transition-colors ' +
                (activeTab === tab.key
                  ? 'border-rose-500 font-medium text-rose-600'
                  : 'border-transparent text-gray-500 hover:text-gray-700')
              }
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* ---- 照片 ---- */}
        {activeTab === 'slots' && (
          <div>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="text-xs text-gray-500">
                {layoutKey} 布局 · 已填 {filled} / {slots.length} 个槽位
              </span>
              <div className="flex-1" />
              <button
                type="button"
                onClick={fillAllSlots}
                className="rounded border border-gray-300 px-2.5 py-1 text-xs text-gray-700 transition-colors hover:bg-gray-100"
              >
                按图片库顺序填充
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="rounded border border-red-200 px-2.5 py-1 text-xs text-red-600 transition-colors hover:bg-red-50"
              >
                清空全部
              </button>
            </div>
            <p className="mb-2 text-xs text-gray-400">
              鼠标悬停高亮对应照片框；点某一行把预览翻到它那一屏。也可直接点预览里的照片换图。
            </p>
            <ul className="flex max-h-[420px] flex-col gap-2 overflow-auto pr-1">
              {slots.map((slot) => {
                const on = activeRow === slot.n;
                return (
                  <li
                    key={slot.n}
                    onMouseEnter={() => onRowEnter(slot.n)}
                    onMouseLeave={onRowLeave}
                    onClick={() => onRowClick(slot.n)}
                    className={
                      'flex cursor-pointer items-center gap-3 rounded-md border p-2 transition-colors ' +
                      (on ? 'border-rose-400 bg-rose-50' : 'border-gray-200 bg-white hover:bg-gray-50')
                    }
                  >
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded border border-gray-200 bg-gray-50 text-[10px] text-gray-400">
                      {slot.photo ? (
                        // eslint-disable-next-line @next/next/no-img-element -- 直连 /image/raw/{id}
                        <img
                          src={imageRawSrc(slot.photo.url, slot.photo.id)}
                          alt={`槽位 ${slot.n}`}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        '待选'
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-gray-700">槽位 {slot.n}</p>
                      <p className="text-xs text-gray-400">
                        {slot.photo ? `#${slot.photo.id}` : '未设置'}
                      </p>
                    </div>
                    <div className="flex shrink-0 gap-1" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setPicking({ slot: slot.n, page: -1 })}
                        className="rounded border border-gray-300 px-2 py-0.5 text-xs text-gray-600 hover:bg-gray-100"
                      >
                        更换
                      </button>
                      {slot.photo && (
                        <button
                          type="button"
                          onClick={() => setSlotPhoto(slot.n, null)}
                          className="rounded border border-red-200 px-2 py-0.5 text-xs text-red-600 hover:bg-red-50"
                        >
                          清除
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* ---- 文字 ---- */}
        {activeTab === 'text' && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {BRAND_FIELDS.map((field) => (
                <label key={field.key} className="flex flex-col gap-1">
                  <span className="text-xs text-gray-500">{field.label}</span>
                  <input
                    value={draft.brand[field.key] ?? ''}
                    onChange={(e) => patchBrand(field.key, e.target.value)}
                    placeholder={field.placeholder}
                    className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
                  />
                </label>
              ))}
              <label className="flex flex-col gap-1">
                <span className="text-xs text-gray-500">农历（自动换算，只读）</span>
                <input
                  value={lunarText || '——（填写阳历婚期后自动显示）'}
                  readOnly
                  className="rounded border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-sm text-gray-500"
                />
              </label>
            </div>

            {copyFields.length > 0 && (
              <div className="mt-2 border-t border-gray-100 pt-3">
                <p className="mb-2 text-xs font-medium text-gray-600">
                  {layoutKey} 布局文案（留空显示页面原文）
                </p>
                <div className="flex flex-col gap-3">
                  {copyFields.map((item) => (
                    <label key={item.key} className="flex flex-col gap-1">
                      <span className="text-xs text-gray-500">
                        {item.label} <em className="text-gray-400">（{item.key}）</em>
                      </span>
                      {item.multiline ? (
                        <textarea
                          rows={4}
                          value={draft.copy[item.key] ?? ''}
                          onChange={(e) => patchCopy(item.key, e.target.value)}
                          placeholder="留空显示页面原文"
                          className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
                        />
                      ) : (
                        <input
                          value={draft.copy[item.key] ?? ''}
                          onChange={(e) => patchCopy(item.key, e.target.value)}
                          placeholder="留空显示页面原文"
                          className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
                        />
                      )}
                      {item.hint ? <span className="text-[11px] text-gray-400">{item.hint}</span> : null}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* ---- 音乐 ---- */}
        {activeTab === 'music' && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                role="switch"
                aria-checked={draft.musicEnabled}
                onClick={() => onDraftChange({ musicEnabled: !draft.musicEnabled })}
                className={
                  'relative h-6 w-11 rounded-full transition-colors ' +
                  (draft.musicEnabled ? 'bg-rose-500' : 'bg-gray-300')
                }
              >
                <span
                  className={
                    'absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ' +
                    (draft.musicEnabled ? 'left-[22px]' : 'left-0.5')
                  }
                />
              </button>
              <span className="text-sm text-gray-700">
                {draft.musicEnabled ? '背景音乐已开启' : '背景音乐已关闭'}
              </span>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-xs text-gray-500">从曲库选择</span>
              <select
                value={audioLibrary.some((m) => m.url === draft.musicUrl) ? draft.musicUrl : ''}
                onChange={(e) => {
                  const picked = audioLibrary.find((m) => m.url === e.target.value) ?? null;
                  applyMusic(picked);
                }}
                className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
              >
                <option value="">（不使用曲库曲目）</option>
                {audioLibrary.map((item) => (
                  <option key={item.id} value={item.url}>
                    {item.name || item.filename}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs text-gray-500">或填外链地址</span>
              <input
                value={draft.musicUrl}
                onChange={(e) => applyMusic(null, e.target.value)}
                placeholder="https://…/music.mp3 或 /media/raw/1"
                className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs text-gray-500">曲目名称（显示用）</span>
              <input
                value={draft.musicName}
                onChange={(e) => onDraftChange({ musicName: e.target.value })}
                placeholder="如：婚礼入场曲"
                className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
              />
            </label>

            {draft.musicUrl && (
              <audio controls preload="none" src={draft.musicUrl} className="w-full">
                <track kind="captions" />
              </audio>
            )}
          </div>
        )}

        {/* ---- 视频 ---- */}
        {activeTab === 'video' && (
          <div className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            <p className="font-medium">视频邀约未移植（P4-10）</p>
            <p className="mt-1 leading-relaxed">
              架构定案：视频邀约对应主仓库 P4-10，本轮**不移植**；classic 分支不消费
              <code className="mx-1">invite.videoUrl</code>，模板引擎布局亦未纳入本轮范围。
              故此处仅保留字段说明、不提供编辑入口，避免「配了却不显示」的困惑。
            </p>
            <label className="mt-3 flex flex-col gap-1">
              <span className="text-xs text-amber-700">当前保存值（只读）</span>
              <input
                value={draft.videoUrl || '（空）'}
                readOnly
                className="rounded border border-amber-200 bg-white/60 px-2.5 py-1.5 text-sm text-amber-700"
              />
            </label>
          </div>
        )}

        {/* ---- 地图 ---- */}
        {activeTab === 'map' && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 sm:col-span-2">
                <span className="text-xs text-gray-500">百度地图 AK（浏览器端）</span>
                <input
                  value={draft.map.ak}
                  onChange={(e) => patchMap({ ak: e.target.value })}
                  placeholder="从百度地图控制台获取"
                  className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-gray-500">经度（BD-09）</span>
                <input
                  value={String(draft.map.longitude ?? '')}
                  onChange={(e) => patchMap({ longitude: Number(e.target.value) || 0 })}
                  className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-gray-500">纬度（BD-09）</span>
                <input
                  value={String(draft.map.latitude ?? '')}
                  onChange={(e) => patchMap({ latitude: Number(e.target.value) || 0 })}
                  className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-gray-500">缩放级别</span>
                <input
                  value={String(draft.map.zoom ?? '')}
                  onChange={(e) => patchMap({ zoom: Number(e.target.value) || 15 })}
                  className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-gray-500">地点名称</span>
                <input
                  value={draft.map.placeName}
                  onChange={(e) => patchMap({ placeName: e.target.value })}
                  placeholder="如：杭州·西湖国宾馆"
                  className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
                />
              </label>
            </div>

            <MapPicker
              ak={draft.map.ak}
              lng={draft.map.longitude}
              lat={draft.map.latitude}
              zoom={draft.map.zoom}
              onPick={(point: PickedPoint) =>
                patchMap({ longitude: point.lng, latitude: point.lat, zoom: point.zoom })
              }
              onReverse={(info) => {
                if (info.name) patchMap({ placeName: info.name });
              }}
              onError={(message) => showToast(message, 'error')}
            />
          </div>
        )}
      </div>

      {/* 右侧：真实邀请页实时预览（画幅 390×844） */}
      <div className="shrink-0">
        <div className="mb-2 flex items-center gap-2">
          <span className="text-xs text-gray-500">实时预览（宾客所见）</span>
          <div className="flex-1" />
          <button
            type="button"
            onClick={toggleRevealAll}
            aria-pressed={revealAll}
            className={
              'rounded border px-2.5 py-1 text-xs transition-colors ' +
              (revealAll
                ? 'border-rose-400 bg-rose-50 text-rose-600'
                : 'border-gray-300 text-gray-600 hover:bg-gray-100')
            }
          >
            {revealAll ? '📐 排版模式' : '🎬 动画预览'}
          </button>
        </div>
        <div
          className="overflow-hidden rounded-[24px] border-4 border-gray-800 bg-black shadow-lg"
          style={{ width: 390, height: 844 }}
        >
          <iframe
            ref={frameRef}
            title="邀请函实时预览"
            src={frameSrc}
            onLoad={onFrameLoad}
            style={{ width: 390, height: 844, border: 'none' }}
          />
        </div>
      </div>

      {/* 图片库单选弹窗 */}
      {picking && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setPicking(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`为槽位 ${picking.slot} 选择照片`}
        >
          <div
            className="max-h-[80vh] w-full max-w-2xl overflow-auto rounded-lg bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-semibold text-gray-900">
                为槽位 {picking.slot} 选择照片
              </h3>
              <button
                type="button"
                onClick={() => setPicking(null)}
                className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 hover:bg-gray-100"
              >
                关闭
              </button>
            </div>
            {library.length === 0 ? (
              <p className="py-8 text-center text-sm text-gray-500">
                图片库为空，先去「图片墙」上传照片
              </p>
            ) : (
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {library.map((image) => (
                  <button
                    key={image.id}
                    type="button"
                    onClick={() => {
                      setSlotPhoto(picking.slot, { id: image.id, url: image.url }, picking.page);
                      setPicking(null);
                    }}
                    className={
                      'overflow-hidden rounded-md border transition-colors ' +
                      (pickingPhoto?.photo?.id === image.id
                        ? 'border-rose-500 ring-2 ring-rose-200'
                        : 'border-gray-200 hover:border-rose-300')
                    }
                    title={image.filename}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- 直连 /image/raw/{id} */}
                    <img
                      src={imageRawSrc(image.url, image.id)}
                      alt={image.filename}
                      loading="lazy"
                      decoding="async"
                      className="aspect-square w-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {confirmClear && (
        <ConfirmDialog
          title="清空所有槽位"
          message="清空后预览会变成占位图；点「保存并刷新预览」才会真正生效。确定清空全部槽位吗？"
          confirmText="清空"
          danger
          onCancel={() => setConfirmClear(false)}
          onConfirm={clearAllSlots}
        />
      )}
    </div>
  );
}
