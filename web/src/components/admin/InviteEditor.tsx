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

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { imageRawSrc, imageThumbSrc } from '@/lib/adminApi';
import { buildNavUrl, hasPoint, normalizeProvider } from '@/lib/geo';
import type {
  ImageMetaDto,
  InviteFocal,
  InvitePhoto,
  MediaMetaDto,
  PublicBrand,
  PublicMap,
  PublicShare,
} from '@/types/models';
import MapPicker, { type PickedPoint } from './MapPicker';
import ConfirmDialog from './ConfirmDialog';
import InvitePreviewPane from './InvitePreviewPane';
import PhotoCropper, { clampFocal, defaultFocal } from './PhotoCropper';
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
  /**
   * 照片显示范围：**按模板分桶** —— `{模板 layout: {槽位号: {x, y, s}}}`。
   *
   * <p>同一个槽位号在不同模板里的相框形状不一样（classic 竖幅、garden 横条很常见），
   * 共用一份的话 A 模板调好的范围切到 B 就歪了。编辑器始终只读写「当前 layout 那一桶」。
   */
  photoFocal: Record<string, Record<string, InviteFocal>>;
  /**
   * **每个模板各自的一组照片存档** —— `{模板 layout: [照片…]}`。
   *
   * <p>`photos` 永远等于「当前 layout 那一组」，这份表只是把其它模板的收起来。
   * 切模板时由 {@link InviteTab} 做「旧模板收进桶里、新模板从桶里取出来」，
   * 编辑器自己始终只读写 `photos`（预览与宾客端也只认 `photos`）。
   */
  photoSets: Record<string, InvitePhoto[]>;
  brand: PublicBrand;
  map: PublicMap;
  /** 微信分享卡片四要素（与 invite 同批保存，见 ShareCard） */
  share: PublicShare;
  /**
   * 访问口令哈希（私密锁，只读展示用）：管理台只见「有没有锁」，不见口令本身 ——
   * 明文由服务端哈希后落库，公开配置里也只有哈希。**不进 inviteView**：
   * 口令的增删在「公共设置」弹层里单独即时保存，不混入编辑器草稿 diff
   * （混进去的话每次保存都会带一个空串，等于顺把锁清了）。
   */
  accessCodeHash: string;
}

// ======================================================================
// 布局槽位与文案注册表（照主仓库 LAYOUT_SLOTS / EDITOR_COPY）
// ======================================================================

/**
 * 各布局页面的照片槽位号（与页面里 photo/N.jpg 的 N 一一对应）。
 *
 * ⚠️ 模板声明里每加一个吃照片的板块（拼贴 / 轮播 / 人物介绍），这里就要跟着多给几个号 ——
 * 少给一个，那个板块在预览里就是空框，而管理台不会报错（看着像模板坏了）。
 */
const LAYOUT_SLOTS: Record<string, number[]> = {
  classic: [1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
  modern: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  chinese: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  ins: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], // 相册 3–11 = 9 张，3 列正好铺满 3 行
  forest: [1, 2, 3, 4, 5, 6, 7, 8], // 6–8 = 时间轴三个节点
  night: [1, 2, 3, 4, 5, 6, 7, 8],  // 6–8 = 时间轴三个节点
  cream: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], // 5、6 人物；7、8 相册第二排；9–11 时间轴
  film: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], // 1 封面、7 拼贴主图、2–5 拼贴小图、6 主图、8–9 轮播、10–12 时间轴
  garden: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], // 6、7 人物；8–10 时间轴
};

/** 取布局槽位（未知布局回落到 classic） */
function layoutSlots(layout: string): number[] {
  return LAYOUT_SLOTS[layout] ?? LAYOUT_SLOTS.classic;
}

/** 字节数 → 人读的大小（选图列表里给一句「这张多大」，比裸数字好认） */
function formatSize(bytes: number): string {
  if (!bytes || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 布局级模板文案覆盖项（键对应静态模板里的 data-copy） */
const EDITOR_COPY: Record<
  string,
  Array<{ key: string; label: string; multiline?: boolean; hint?: string; placeholder?: string }>
> = {
  modern: [
    { key: 'modern_letter', label: '邀请词', multiline: true, hint: '日期与地点已自动带入，改写时按原文折行' },
    { key: 'modern_moments_en', label: '「幸福瞬间」英文标题' },
    { key: 'modern_moments_title', label: '「幸福瞬间」标题' },
  ],
  ins: [{ key: 'ins_letter', label: '邀请词', multiline: true, hint: '日期与地点已自动带入' }],
  chinese: [{ key: 'chinese_footer', label: '结尾祝语' }],
  /*
    人物介绍的名字：变量表里没有「伴娘姓名」这种字段（硬造 {{bridesmaid}} 会原样显示出来），
    所以模板里挂的是 data-copy，默认写「伴娘 / 伴郎」，在这里给一个改名字的入口。
  */
  cream: [
    { key: 'cream_bridesmaid', label: '伴娘', placeholder: '如：小满' },
    { key: 'cream_groomsman', label: '伴郎', placeholder: '如：阿哲' },
  ],
  garden: [
    { key: 'garden_bridesmaid', label: '伴娘', placeholder: '如：小满' },
    { key: 'garden_groomsman', label: '伴郎', placeholder: '如：阿哲' },
  ],
};

/** 品牌文案字段（文字标签页） */
const BRAND_FIELDS: Array<{ key: keyof PublicBrand; label: string; placeholder?: string; hint?: string }> = [
  { key: 'groom', label: '新郎', placeholder: '如：张伟' },
  { key: 'bride', label: '新娘', placeholder: '如：李娜' },
  { key: 'weddingDate', label: '结婚日期（阳历）', placeholder: '2023-10-03（农历自动换算）' },
  { key: 'dateShort', label: '日期短文案', placeholder: '如：10月3日' },
  { key: 'place', label: '地点', placeholder: '如：杭州·西湖国宾馆' },
  { key: 'address', label: '详细地址', placeholder: '如：浙江省杭州市西湖区…' },
  {
    key: 'contact',
    label: '联系方式',
    placeholder: '如：138-0000-0000',
    hint: '填电话号码时，邀请函末尾自动出现可点的「一键拨号」链接；填姓名则只显示文字',
  },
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

/** 裁切弹窗的目标：哪个槽、用哪张图、图叫什么（列表里找不到时只有 id） */
interface CropTarget {
  slot: number;
  page: number;
  photo: InvitePhoto;
  filename: string;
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
  /**
   * 预览 iframe 的引用，**由 InviteTab 持有**。
   *
   * 预览已经从本组件里挪出去（`InvitePreviewPane`），但 classic 的编辑桥要靠
   * `contentDocument` 直接操作它 —— 于是 ref 反而是从外面传进来的。
   * 这样「预览在哪一列」和「编辑逻辑」解耦：换位置不用再动桥。
   */
  frameRef: RefObject<HTMLIFrameElement>;
  /**
   * 左列「编辑器之上」的内容（由 InviteTab 决定，这里是模板选择）。
   *
   * 用插槽而不是把布局写死在本组件里：页面要的是「左列一整条 + 右列预览」，
   * 而预览的状态（槽位 / 焦点 / 排版模式）都在本组件 —— 让父级决定「谁的上下放什么」，
   * 比把一堆状态提升到父级再传回来省事，也不会把两个组件焊死。
   */
  above?: ReactNode;
  /** 左列「编辑器之下」的内容（微信分享卡片） */
  below?: ReactNode;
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
  frameRef,
  above,
  below,
  onDraftChange,
  onPhotosChange,
  showToast,
}: InviteEditorProps) {
  const [activeTab, setActiveTab] = useState<EditorTab>('slots');
  const [revealAll, setRevealAll] = useState(false);
  const [activeRow, setActiveRow] = useState<number | null>(null);
  const [picking, setPicking] = useState<{ slot: number; page: number } | null>(null);
  /** 裁切弹窗：选完图立刻按该槽位相框的比例调显示范围（非破坏性，见 PhotoCropper） */
  const [cropping, setCropping] = useState<CropTarget | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [restore, setRestore] = useState<Restore>({});
  const [lunarText, setLunarText] = useState('');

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

  /*
    ============ 预览焦点（单独一层，不进 draft） ============

    为什么两边分开：
      · 拖动时每帧都在变，写 draft 会让整个编辑器（五个标签页 + 预览容器）跟着重渲染，
        手感直接崩 —— ref 不参与渲染，改它零成本；
      · 「正在调、还没点确定」的值不该立刻变成要保存的内容，否则取消无从回滚。

    关系：`previewFocalRef` 是**覆盖层**，覆盖不到就回落到当前模板那一桶
    `draft.photoFocal[layout]`；点确定时两边一起写。于是预览永远是最新的那一版，
    而保存只提交确定的那部分。

    覆盖层还要扛住 iframe 重载：换图、点「刷新预览」都会重加载，
    重载后的预览是按**已保存**配置渲染的 —— 正在调的调整会一夜回到保存前。
    所以每次 load 都要把覆盖层补推回去（见 `replayFocal`）。

    唯一例外是**切模板**：显示范围本来就按模板各存一份，覆盖层只认槽位号、认不得模板，
    带过去必然歪 —— 切模板时整层清空（见 `layoutKey` 那个 effect）。
  */
  const previewFocalRef = useRef<Record<string, InviteFocal>>({});
  /** 打开裁切弹窗那一刻的焦点：取消时按它把预览回滚回去 */
  const cropBaseRef = useRef<InviteFocal>(defaultFocal());
  /** 重放重试定时器 */
  const replayTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /**
   * classic 分支的同源直写：它没有 invite-edit.js 那套 postMessage 桥，
   * 直接改 iframe 文档里的 `<img>`。三条样式与 `invite-photo.js` 的 `applyFocal`
   * 必须一致（那边改了这里要跟着改）。
   */
  const classicPaintFocal = useCallback(
    (slot: number, focal: InviteFocal): boolean => {
      const holder = frameDoc()?.querySelector<HTMLElement>(`[data-slot="${slot}"]`);
      if (!holder) return false;
      const img = holder.tagName === 'IMG' ? holder : holder.querySelector('img');
      if (!img) return false;
      img.style.objectFit = focal.s < 1 ? 'contain' : 'cover';
      img.style.objectPosition = `${focal.x}% ${focal.y}%`;
      img.style.transformOrigin = `${focal.x}% ${focal.y}%`;
      img.style.transform = Math.abs(focal.s - 1) > 0.001 ? `scale(${focal.s})` : '';
      // 写回 data-focal：预览里直接拖照片是从这个属性起算的，不写下次一拖就跳回旧值
      holder.setAttribute('data-focal', `${focal.x},${focal.y},${focal.s}`);
      return true;
    },
    [frameDoc],
  );

  /** 让预览立刻按这个焦点显示（静态模板走 invite-edit.js 的 `__wedFocal` 桥） */
  const applyFocalToPreview = useCallback(
    (slot: number, focal: InviteFocal) => {
      const f = clampFocal(focal);
      previewFocalRef.current[String(slot)] = f;
      if (isClassic) {
        classicPaintFocal(slot, f);
        return;
      }
      postToFrame({ __wedFocal: { slot, x: f.x, y: f.y, s: f.s } });
    },
    [classicPaintFocal, isClassic, postToFrame],
  );

  /**
   * 预览重载后把覆盖层补推回去。
   *
   * 两头的时机都不确定，所以两边都要有耐性：
   *   · classic 是同源 React 页，节点渲染出来之前根本找不到 —— 轮询到补齐为止；
   *   · 静态模板的桥脚本可能在我们发消息之后才注册监听（它自己是 defend 注入的），
   *     而且照片槽要等异步渲染完才存在 —— 连推几次盖住这个时间差；
   *     真渲染太晚的情况由 iframe 内的 MutationObserver 兜底（见 invite-edit.js）。
   */
  const replayFocal = useCallback(() => {
    const keys = Object.keys(previewFocalRef.current);
    if (!keys.length) return;
    if (replayTimerRef.current) clearInterval(replayTimerRef.current);
    const stop = () => {
      if (replayTimerRef.current) clearInterval(replayTimerRef.current);
      replayTimerRef.current = null;
    };

    if (isClassic) {
      let tries = 0;
      replayTimerRef.current = setInterval(() => {
        let hit = 0;
        for (const k of keys) if (classicPaintFocal(Number(k), previewFocalRef.current[k])) hit += 1;
        tries += 1;
        if (hit === keys.length || tries > 10) stop();
      }, 400);
      return;
    }
    let n = 0;
    replayTimerRef.current = setInterval(() => {
      n += 1;
      for (const k of keys) {
        postToFrame({ __wedFocal: { slot: Number(k), ...previewFocalRef.current[k] } });
      }
      if (n >= 6) stop();
    }, 400);
  }, [classicPaintFocal, isClassic, postToFrame]);

  /*
    切换模板：预览的焦点覆盖层**整体换成新模板那一桶**。

    为什么不能简单清空了事 —— 预览 iframe 里那份 `__SITE__` 是服务端下发的
    **已保存**配置，其中的 `invite.layout` 还是上一个模板（草稿里的 layout 还没保存）。
    静态模板页拿它去挑焦点桶，于是会出现「画面已经是新模板，焦点却照着旧模板那一桶读」。
    所以这里把当前模板那一桶灌进覆盖层再重放一遍，让预览读到的就是它自己的值。

    反过来，不清空同样不行：上一个模板的第 3 槽（比如竖幅里往上挪过 20%）
    跟着槽位号带进新模板，而新模板的第 3 槽可能是横条 —— 位置必歪，
    而且用户没动过它，看着像预览自己错位了。
  */
  useEffect(() => {
    previewFocalRef.current = { ...(draftRef.current.photoFocal?.[layoutKey] ?? {}) };
    // iframe 可能还没重载完（或压根没重载）：这里推一次，加载完成后 onFrameLoad 还会再推
    replayFocal();
  }, [layoutKey, replayFocal]);

  useEffect(
    () => () => {
      if (replayTimerRef.current) clearInterval(replayTimerRef.current);
    },
    [],
  );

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
    // 重载后先把「正在调但还没保存」的焦点补回去，不然换张图就把调整抹平了
    replayFocal();
    if (isClassic) {
      attachClassicClick();
      classicReveal(revealAll);
      return;
    }
    postToFrame({ __wedRevealAll: revealAll });
  }, [attachClassicClick, classicReveal, isClassic, postToFrame, replayFocal, revealAll]);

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
        const nextSlot = String(focal.slot);
        const nextFocal = clampFocal({
          x: Math.round(Number(focal.x) || 50),
          y: Math.round(Number(focal.y) || 50),
          s: Number(focal.s) || 1,
        });
        // 预览里直接拖照片调出来的焦点：写进**当前模板**那一桶，别的模板各自的渲染不变
        const draggingLayout = String(draftRef.current.layout || 'classic');
        const all = { ...(draftRef.current.photoFocal ?? {}) };
        all[draggingLayout] = { ...(all[draggingLayout] ?? {}), [nextSlot]: nextFocal };
        // 预览和草稿是同一份，覆盖层同步记账即可
        previewFocalRef.current[nextSlot] = nextFocal;
        onDraftChangeRef.current({ photoFocal: all });
        showToastRef.current('预览已更新；点「保存并刷新预览」后宾客看到的才是这个范围');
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

  /**
   * 量某个槽位在模板里的真实相框比例（宽 / 高）。
   *
   * 预览 iframe 与本页同源，直接读它的文档即可，不用新增 postMessage 协议。
   * 用 `offsetWidth/offsetHeight` 而不是 `getBoundingClientRect()`：模板里的照片框
   * 普遍带入场动画的 transform，量出来会被变换两次（历史教训：曾偏出几万像素）。
   *
   * 优先级：槽位里的 `<img>`（真正的相框）→ 槽位容器本身（背景图铺满的槽）→
   * 模板标注的 `data-ratio` → 兜底 3:4。
   */
  function slotFrameRatio(slot: number): { ratio: number; label: string } {
    const doc = frameDoc();
    const holder = doc?.querySelector(`[data-slot="${slot}"]`) as HTMLElement | null;
    const declared = holder?.getAttribute('data-ratio') ?? '';
    const declaredRatio = parseRatio(declared);
    const node =
      (holder?.querySelector('img') as HTMLElement | null) ?? holder ?? null;
    const w = node?.offsetWidth ?? 0;
    const h = node?.offsetHeight ?? 0;
    if (w > 0 && h > 0) {
      return { ratio: w / h, label: `${Math.round(w)}×${Math.round(h)}（模板实测）` };
    }
    if (declaredRatio) return { ratio: declaredRatio, label: `${declared}（模板标注）` };
    return { ratio: 0.75, label: '3:4（未量到相框，默认）' };
  }

  /** "3:4" / "3/4" → 1.333…（解析不了返回 0） */
  function parseRatio(text: string): number {
    const m = String(text).match(/^\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)\s*$/);
    if (!m) return 0;
    const w = parseFloat(m[1]);
    const h = parseFloat(m[2]);
    return w > 0 && h > 0 ? w / h : 0;
  }

  /** 当前模板那一桶显示范围表（没配过就是空表） */
  function focalBucket(): Record<string, InviteFocal> {
    return draft.photoFocal?.[layoutKey] ?? {};
  }

  /** 取某槽位当前焦点：预览覆盖层优先 → 当前模板的草稿桶 → 居中满幅（未调过） */
  function focalOf(slot: number): InviteFocal {
    const saved = previewFocalRef.current[String(slot)] ?? focalBucket()[String(slot)];
    return saved ? clampFocal(saved) : defaultFocal();
  }

  /**
   * 写某槽位焦点：**同时**落草稿与预览。
   *
   * 草稿是本轮结束时要保存的东西（`dirty` 提示看它），预览是此刻要看的东西 ——
   * 两者在这里一起写，正是「预览即时生效、保存后邀请函生效」的交界：
   * 预览拿到的是当下这一版，邀请函要等 `patchFocal` 之后的「保存」才会带到后端。
   *
   * 只动当前模板这一桶（整桶替换）：其余模板各自那一版原样留着，
   * 切回来还是当时调的样子 —— 这正是「不同模板的图片位置单独保存」。
   */
  function patchFocal(slot: number, focal: InviteFocal) {
    const f = clampFocal(focal);
    const bucket = { ...focalBucket(), [String(slot)]: f };
    onDraftChange({ photoFocal: { ...(draft.photoFocal ?? {}), [layoutKey]: bucket } });
    applyFocalToPreview(slot, f);
  }

  /**
   * 打开裁切弹窗：**先**记下当前这一版焦点（取消要按它回滚）。
   *
   * 两个入口（换图附带裁切、槽位行上的「裁切」）都得走这里 ——
   * 漏一个，取消就会把焦点回滚成「居中」，看着像预览自己动了。
   */
  function openCrop(target: CropTarget) {
    cropBaseRef.current = focalOf(target.slot);
    setCropping(target);
  }

  /**
   * 选图 → 裁切一步到位：换了图就重置焦点，同一张图则沿用上次的调整。
   *
   * 换图先**只**改预览层：这时还在挑，草稿不该跟着动（取消要能整个回滚）。
   */
  function pickAndCrop(slot: number, page: number, image: ImageMetaDto) {
    const photo = { id: image.id, url: image.url };
    const sameAsBefore = slotsRef.current.find((s) => s.n === slot)?.photo?.id === image.id;
    openCrop({ slot, page, photo, filename: image.filename });
    if (!sameAsBefore) applyFocalToPreview(slot, defaultFocal());
  }

  /** 取消：预览按打开弹窗那一刻的值回滚（草稿从头到尾没动过） */
  function cancelCrop() {
    if (cropping) applyFocalToPreview(cropping.slot, cropBaseRef.current);
    setCropping(null);
  }

  /**
   * 裁切确认：落照片 + 落焦点（进草稿，等「保存」才到宾客端）。
   *
   * 注意 `setSlotPhoto` 会让预览重载（`__draft` 变了），重载后靠 `replayFocal`
   * 把覆盖层补回去 —— 不然换完图焦点又被擦成保存前的样子。
   */
  function confirmCrop(focal: InviteFocal) {
    if (!cropping) return;
    setSlotPhoto(cropping.slot, cropping.photo, cropping.page);
    patchFocal(cropping.slot, focal);
    setCropping(null);
    showToast('预览已更新；点「保存并刷新预览」后宾客看到的才是这个范围');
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

  const mapProvider = normalizeProvider(draft.map.provider);

  /**
   * 换地图服务商：坐标必须跟着换算。
   * 百度存的是 BD-09、高德是 GCJ-02，同一个地点两套值差几百米 ——
   * 只改服务商不换算，等于把婚礼地点挪到隔壁街。
   */
  /*
    切换地图服务商（含坐标换算）已随「地图凭证」一起移到页头的「公共设置」弹窗 ——
    凭证不在编辑区了，换算入口自然也不该留在编辑区。实现见 InviteTab#switchMapProvider。
  */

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
    <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
      {/* 左列：模板选择（above）+ 编辑表单（+ 可选 below 插槽） */}
      <div className="flex min-w-0 flex-1 flex-col gap-5">
        {above}
        {/* 编辑表单一张白卡：与上方模板卡、下方宾客链接卡同一套卡片语言 */}
        <div className="min-w-0 rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
          <div className="mb-4 flex flex-wrap gap-1 rounded-lg border border-gray-200 bg-gray-50 p-1">
          {TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              aria-current={activeTab === tab.key}
              data-invite-tab={tab.key}
              className={
                'flex h-8 items-center rounded-md px-3 text-sm transition-colors ' +
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 ' +
                (activeTab === tab.key
                  ? 'bg-white font-medium text-rose-600 shadow-sm'
                  : 'text-gray-500 hover:text-gray-700')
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
                        // eslint-disable-next-line @next/next/no-img-element -- 48px 缩略位走 thumb，不拉原图
                        <img
                          src={imageThumbSrc(slot.photo.id, 96)}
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
                          data-testid="slot-crop"
                          onClick={() =>
                            openCrop({
                              slot: slot.n,
                              page: -1,
                              photo: slot.photo as InvitePhoto,
                              filename:
                                library.find((img) => img.id === (slot.photo as InvitePhoto).id)
                                  ?.filename ?? `#${(slot.photo as InvitePhoto).id}`,
                            })
                          }
                          className="rounded border border-gray-300 px-2 py-0.5 text-xs text-gray-600 hover:bg-gray-100"
                        >
                          裁切
                        </button>
                      )}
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
                  {field.hint ? <span className="text-[11px] text-gray-400">{field.hint}</span> : null}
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
                          placeholder={item.placeholder || '留空显示页面原文'}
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
          <div className="flex flex-col gap-4" data-testid="invite-map-tab">
            {/*
              地图凭证（服务商 + AK）已挪到页头「公共设置」弹窗：它是全站唯一一份，
              摆在这里会被当成「这个模板要单独填一遍」。此处只留本场婚礼的地点，
              坐标系标签仍要显示当前是哪一家（经纬度按它解释）。
            */}
            <p
              data-testid="map-credentials-moved"
              className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-500"
            >
              地图凭证（服务商 / AK）是全站通用配置，已移到页头的「公共设置」里 ——
              这里只填本场婚礼的地点。当前坐标按
              {mapProvider === 'amap' ? '高德 GCJ-02' : '百度 BD-09'} 解释。
            </p>

            {/* 地点信息同样住在全站那一份里，只是内容上更像「这场婚礼在哪」 */}
            <section>
              <div className="mb-2 flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <h4 className="text-sm font-medium text-gray-800">婚礼地点</h4>
                <span className="text-[11px] text-gray-500">同样全站共用一份</span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="text-xs text-gray-500">
                  经度（{mapProvider === 'amap' ? 'GCJ-02' : 'BD-09'}）
                </span>
                <input
                  value={String(draft.map.longitude ?? '')}
                  onChange={(e) => patchMap({ longitude: Number(e.target.value) || 0 })}
                  data-map-lng="1"
                  className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs text-gray-500">
                  纬度（{mapProvider === 'amap' ? 'GCJ-02' : 'BD-09'}）
                </span>
                <input
                  value={String(draft.map.latitude ?? '')}
                  onChange={(e) => patchMap({ latitude: Number(e.target.value) || 0 })}
                  data-map-lat="1"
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
                  data-map-place-name="1"
                  className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
                />
              </label>
            </div>
            </section>

            <MapPicker
              provider={mapProvider}
              ak={draft.map.ak}
              amapKey={draft.map.amapKey ?? ''}
              lng={draft.map.longitude}
              lat={draft.map.latitude}
              zoom={draft.map.zoom}
              onPick={(point: PickedPoint) =>
                // 坐标与地点名**一次写完**（同在 map 对象里）。分成两次 patchMap 会互相覆盖：
                // patchMap 是 `{...draft.map, ...patch}`，同一次事件里的第二次拿到的是旧闭包。
                patchMap({
                  longitude: point.lng,
                  latitude: point.lat,
                  zoom: point.zoom,
                  ...(point.name ? { placeName: point.name } : {}),
                })
              }
              onReverse={(info) => {
                if (info.name) patchMap({ placeName: info.name });
              }}
              onError={(message) => showToast(message, 'error')}
            />

            {hasPoint(Number(draft.map.longitude) || 0, Number(draft.map.latitude) || 0) && (
              <p className="text-xs text-gray-400" data-testid="map-nav-preview">
                宾客点「打开导航」会跳到：
                <a
                  href={buildNavUrl(
                    mapProvider,
                    Number(draft.map.longitude) || 0,
                    Number(draft.map.latitude) || 0,
                    draft.map.placeName,
                    draft.brand.address,
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="ml-1 break-all text-rose-600 underline"
                >
                  {mapProvider === 'amap' ? '高德' : '百度'}导航链接（可点开验证）
                </a>
              </p>
            )}
          </div>
        )}
        </div>
        {below}
      </div>

      {/*
        右列：真实邀请页实时预览。这一列**只放预览** —— 此前模板选择、分享卡片各自
        占一条通栏，把页面切成三段，预览底下还空一大块；现在它们都在左列按序排。
      */}
      <InvitePreviewPane
        src={frameSrc}
        frameRef={frameRef}
        onLoad={onFrameLoad}
        revealAll={revealAll}
        onToggleReveal={toggleRevealAll}
      />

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
              /*
                列表而不是九宫格：选图时真正要读的是**文件名**（「08-签到台.jpg」这种），
                不是缩略图形状 —— 网格只能露出几个字的截断名，同名/相近的照片根本分不出，
                现场配 17 个槽位时几乎全靠猜。列表一行一项，文件名、id、大小都在，
                竖着滚比在网格里找更快。
              */
              <ul data-testid="invite-picker-list" className="flex flex-col gap-1.5">
                {library.map((image) => {
                  const on = pickingPhoto?.photo?.id === image.id;
                  return (
                    <li key={image.id}>
                      <button
                        type="button"
                        data-testid="invite-picker-item"
                        data-image-id={image.id}
                        onClick={() => {
                          pickAndCrop(picking.slot, picking.page, image);
                          setPicking(null);
                        }}
                        className={
                          'flex w-full items-center gap-3 rounded-md border p-2 text-left transition-colors ' +
                          (on
                            ? 'border-rose-500 bg-rose-50 ring-1 ring-rose-200'
                            : 'border-gray-200 bg-white hover:border-rose-300 hover:bg-rose-50/40')
                        }
                      >
                        {/* object-contain：这里是「认出是哪张图」，cover 会切掉竖图的头顶 */}
                        {/* eslint-disable-next-line @next/next/no-img-element -- 48px 缩略位走 thumb，不拉原图 */}
                        <img
                          src={imageThumbSrc(image.id, 96)}
                          alt={image.filename}
                          loading="lazy"
                          decoding="async"
                          className="h-12 w-12 shrink-0 rounded border border-gray-200 bg-gray-50 object-contain"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm text-gray-900">
                            {image.filename}
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-gray-400">
                            #{image.id}
                            {image.fileSize ? ` · ${formatSize(image.fileSize)}` : ''}
                            {image.groupName ? ` · ${image.groupName}` : ''}
                          </span>
                        </span>
                        <span
                          className={
                            'shrink-0 rounded px-2 py-0.5 text-xs ' +
                            (on ? 'bg-rose-600 text-white' : 'border border-gray-300 text-gray-600')
                          }
                        >
                          {on ? '当前' : '选用'}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}

      {cropping && (
        <PhotoCropper
          src={imageRawSrc(cropping.photo.url, cropping.photo.id)}
          title={`槽位 ${cropping.slot} · ${cropping.filename}`}
          ratio={slotFrameRatio(cropping.slot).ratio}
          ratioLabel={slotFrameRatio(cropping.slot).label}
          focal={focalOf(cropping.slot)}
          onPreview={(f) => applyFocalToPreview(cropping.slot, f)}
          onCancel={cancelCrop}
          onConfirm={confirmCrop}
        />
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
