'use client';

/**
 * 图片控制台卡（docs/08 §1.1 ④ / §8.1 SC1-FE-3）。
 *
 * 四件事：
 *   1. 导入图片 —— 从图片库多选 → `image/screen-batch` 批量标记「进大屏照片墙」；
 *   2. 走带 —— 「上一页 / 当前 / 下一页」三联缩略（中间张略下移）+ ⏮⏸⏭⏹；
 *   3. 照片列表 —— 每项可「▶ 在大屏播放 / 👁 本机预览 / 🗑 移出照片墙」；
 *   4. 样式入口 —— 打开 {@link ImageCfgModal} 调模板/动画/节奏/填充/过渡。
 *
 * <h3>「当前张」为什么以前会和大屏不一致</h3>
 * 控制台读的是 `/admin/api/image/list`（图片库分页，含未标记的照片），大屏读的是
 * `/image/screen-list`（照片墙集合）；两者<b>集合不同</b>，而且分页那条是 id 倒序、
 * 照片墙那条当时没有 ORDER BY（落地就是 id 升序）——同一个下标指向两张不同的照片。
 * 现在两端都取 {@link getScreenPhotoWall}（服务端 `screenWallMeta()`，与大屏**同库同序**，
 * 连「一张都没标记就退回全部」的兜底也在服务端做掉），下标即大屏下标。
 *
 * <h3>暂停 / 隐藏为什么不再放本地 state</h3>
 * 这两者过去是组件局部 state，切走 Tab 组件卸载、再回来就回到默认值——
 * 即「重新打开后台大屏控制时部分设置不生效」。现在一律由权威快照派生
 * （`ctx.photoPaused` / `ctx.photoHidden`），重开即与现场一致。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  getImagePage,
  getScreenPhotoWall,
  imageRawSrc,
  imageThumbSrc,
  screenPhotoCtrl,
  screenPhotoJump,
  screenRefreshImage,
  setImageScreenBatch,
} from '@/lib/adminApi';
import type { ImageMetaDto } from '@/types/models';
import MediaPickerModal from './MediaPickerModal';
import type { MediaPickerResult } from './MediaPickerModal';
import MediaPreviewModal from './MediaPreviewModal';
import type { MediaPreviewItem } from './MediaPreviewModal';
import ImageCfgModal from './ImageCfgModal';
import type { ImageCfgPatch } from './ImageCfgModal';
import { IMPORT_BTN_CLASS, IMPORT_LABEL } from './consoleTypes';
import type { ConsoleCtx } from './consoleTypes';

interface ImageConsoleCardProps {
  ctx: ConsoleCtx;
}

/** 与服务端 `screenWallMeta()` 同一套兜底：一张都没标记时退回全部（绝不让大屏变黑） */
function pickWall(list: ImageMetaDto[]): ImageMetaDto[] {
  const marked = list.filter((img) => img.screenEnabled);
  return marked.length ? marked : list;
}

export default function ImageConsoleCard({ ctx }: ImageConsoleCardProps) {
  const { photoIndex, photoPaused, photoHidden, screenCfg, busy, run, refresh, applyPatch, showToast } = ctx;

  const [images, setImages] = useState<ImageMetaDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [index, setIndex] = useState(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [cfgOpen, setCfgOpen] = useState(false);
  const [preview, setPreview] = useState<MediaPreviewItem | null>(null);
  /**
   * 最近一次切张的方向（决定入场动画从哪一侧滑进来）。
   *
   * 动画用 CSS keyframes + 换 `key` 重放：同一节点重复加类不会重启 CSS 动画，
   * 所以三个槽位的 `<img>` 都以「当前装的是哪张图」为 key，换图即重挂载即重放。
   */
  const [switchDir, setSwitchDir] = useState<'next' | 'prev'>('next');
  /** 上一帧的下标（推算方向用，避免把 state 更新写成非纯函数） */
  const prevIndexRef = useRef(0);
  /** 是否已与大屏对齐过一次（首次拿到 photoIndex 时无条件对齐） */
  const syncedRef = useRef(false);
  /** 入场动画的起始偏移：下一张从右侧进、上一张从左侧进 */
  const thumbFrom = switchDir === 'next' ? '26%' : '-26%';

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // 首选：与大屏同一份照片墙清单（同库同序，兜底规则也在服务端）
      try {
        const res = await getScreenPhotoWall();
        if (res.code === 200 && Array.isArray(res.data)) {
          const list = res.data;
          setImages(list);
          setIndex((prev) => (list.length ? Math.min(prev, list.length - 1) : 0));
          return;
        }
      } catch {
        // 落到下面的旧接口兜底
      }
      // 兜底：旧服务端还没有 /admin/api/image/screen-list 时，用图片库分页 + 本地同规则收敛
      const res = await getImagePage(1, 500);
      if (res.code === 200) {
        const list = pickWall(res.data?.records ?? []);
        setImages(list);
        setIndex((prev) => (list.length ? Math.min(prev, list.length - 1) : 0));
      }
    } catch {
      // 静默：图片列表拉取失败不影响其余控制
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // 缩略走带跟随大屏进度广播（code 9 实时优先）；无上报（-1）时保持本地游标
  useEffect(() => {
    if (!images.length || photoIndex < 0) return;
    const target = Math.min(photoIndex, images.length - 1);
    if (!syncedRef.current) {
      syncedRef.current = true;
      prevIndexRef.current = target;
      setIndex(target);
      return;
    }
    if (target !== prevIndexRef.current) {
      setSwitchDir(target < prevIndexRef.current ? 'prev' : 'next');
      prevIndexRef.current = target;
      setIndex(target);
    }
  }, [photoIndex, images.length]);

  const empty = images.length === 0;
  const current = images.length ? images[Math.min(index, images.length - 1)] : null;
  const prev = images.length ? images[(index - 1 + images.length) % images.length] : null;
  const next = images.length ? images[(index + 1) % images.length] : null;

  const jump = useCallback(
    async (target: number) => {
      if (empty) return;
      const wrapped = ((target % images.length) + images.length) % images.length;
      setSwitchDir(wrapped < index ? 'prev' : 'next');
      prevIndexRef.current = wrapped;
      setIndex(wrapped);
      try {
        await run('photoJump', async () => {
          const res = await screenPhotoJump(wrapped);
          if (res.code !== 200) showToast(res.msg || '跳转失败', 'error');
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '跳转失败，请重试', 'error');
      }
    },
    [empty, images.length, index, run, showToast],
  );

  /** 让大屏显示某一张：处于「已停止（隐藏）」时先恢复显示，再跳过去 */
  const playOnScreen = useCallback(
    async (target: number) => {
      if (photoHidden) {
        try {
          await run('photoShow', async () => {
            const res = await screenPhotoCtrl('show');
            if (res.code !== 200) showToast(res.msg || '恢复显示失败', 'error');
          });
        } catch (err) {
          showToast(err instanceof Error ? err.message : '恢复显示失败，请重试', 'error');
          return;
        }
      }
      await jump(target);
    },
    [photoHidden, jump, run, showToast],
  );

  const togglePause = useCallback(async () => {
    if (empty) return;
    const action = photoPaused ? 'resume' : 'pause';
    try {
      await run('photoCtrl', async () => {
        const res = await screenPhotoCtrl(action);
        if (res.code !== 200) {
          showToast(res.msg || '操作失败', 'error');
          return;
        }
        showToast(photoPaused ? '已恢复自动轮播' : '已暂停自动轮播');
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
    }
  }, [empty, photoPaused, run, showToast]);

  /** ⏹ 停止：让大屏整层不显示照片（背景 / 弹幕 / 公告照常）；再点一次恢复 */
  const toggleHidden = useCallback(async () => {
    const action = photoHidden ? 'show' : 'hide';
    try {
      await run('photoHide', async () => {
        const res = await screenPhotoCtrl(action);
        if (res.code !== 200) {
          showToast(res.msg || '操作失败', 'error');
          return;
        }
        showToast(photoHidden ? '已恢复显示大屏照片' : '已隐藏大屏照片');
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
    }
  }, [photoHidden, run, showToast]);

  const onPicked = useCallback(
    async (result: MediaPickerResult) => {
      setPickerOpen(false);
      if (result.kind !== 'image' || result.ids.length === 0) return;
      // 已在墙上的不再重复加（弹窗已把这类项禁选，这里是第二道闸）
      const onWall = new Set(images.map((x) => x.id));
      const fresh = result.ids.filter((id) => !onWall.has(id));
      if (fresh.length === 0) {
        showToast('选中的照片都已在照片墙上，无需重复导入');
        return;
      }
      try {
        await run('screenBatch', async () => {
          const res = await setImageScreenBatch(fresh, true);
          if (res.code !== 200) {
            showToast(res.msg || '导入大屏失败', 'error');
            return;
          }
          // 让在线大屏立即重拉照片墙（广播 code 2；无大屏在线时如实提示，不阻断）
          void screenRefreshImage().catch(() => undefined);
          const skipped = result.ids.length - fresh.length;
          showToast(
            skipped > 0
              ? `已将 ${fresh.length} 张照片加入照片墙（${skipped} 张已存在，已跳过）`
              : `已将 ${fresh.length} 张照片加入大屏照片墙`,
          );
          await load();
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '导入大屏失败，请重试', 'error');
      }
    },
    [images, run, showToast, load],
  );

  /** 🗑 从照片墙移出：只取消「进大屏」标记，媒体库里的原图不动 */
  const removeFromWall = useCallback(
    async (img: ImageMetaDto) => {
      try {
        await run(`remove:${img.id}`, async () => {
          const res = await setImageScreenBatch([img.id], false);
          if (res.code !== 200) {
            showToast(res.msg || '移出失败', 'error');
            return;
          }
          void screenRefreshImage().catch(() => undefined);
          showToast(`已将「${img.filename}」移出大屏照片墙（媒体库仍保留）`);
          await load();
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '移出失败，请重试', 'error');
      }
    },
    [run, showToast, load],
  );

  const onApplyCfg = useCallback(
    async (patch: ImageCfgPatch) => {
      setCfgOpen(false);
      try {
        await applyPatch(
          {
            template: patch.template,
            effect: patch.effect,
            fit: patch.fit,
            mask: patch.mask,
            maskOpacity: patch.maskOpacity,
            maskColor: patch.maskColor,
            intervalSeconds: patch.intervalSeconds,
            transitionMs: patch.transitionMs,
          },
          true,
        );
        showToast('图片样式已生效');
      } catch (err) {
        showToast(err instanceof Error ? err.message : '下发失败，请重试', 'error');
      }
    },
    [applyPatch, showToast],
  );

  const openPreview = useCallback((img: ImageMetaDto) => {
    setPreview({ kind: 'image', title: img.filename, src: imageRawSrc(img.url, img.id) });
  }, []);

  const thumbList = useMemo(
    () => [
      { role: 'prev', img: prev, label: '上一页' },
      { role: 'cur', img: current, label: '当前' },
      { role: 'next', img: next, label: '下一页' },
    ],
    [prev, current, next],
  );

  return (
    <div className="card flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4" data-card="image">
      <div className="flex items-center gap-2">
        <span aria-hidden="true">🖼️</span>
        <h3 className="text-sm font-semibold text-gray-800">图片控制台</h3>
        {photoHidden ? (
          <span className="rounded bg-gray-200 px-1.5 py-0.5 text-[10px] text-gray-600">大屏已隐藏照片</span>
        ) : null}
        {photoPaused && !photoHidden ? (
          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] text-amber-700">已暂停轮播</span>
        ) : null}
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setCfgOpen(true)}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
        >
          样式
        </button>
        <button
          type="button"
          onClick={() => setPickerOpen(true)}
          disabled={busy === 'screenBatch'}
          className={IMPORT_BTN_CLASS}
        >
          {IMPORT_LABEL.image}
        </button>
      </div>

      {/* 三联缩略走带：中间张稍微下移 */}
      <div className="grid grid-cols-3 items-start gap-2">
        {thumbList.map(({ role, img, label }) => {
          const isCur = role === 'cur';
          const target = img ? images.findIndex((x) => x.id === img.id) : -1;
          return (
            <div key={role} className={isCur ? 'mt-3' : ''} data-thumb-wrap={role}>
              <button
                type="button"
                disabled={!img || busy === 'photoJump'}
                onClick={() => {
                  if (target >= 0) void playOnScreen(target);
                }}
                className={
                  'relative aspect-video w-full overflow-hidden rounded-md border-2 bg-gray-100 transition-all disabled:opacity-40 ' +
                  (isCur
                    ? 'border-rose-500 ring-2 ring-rose-200'
                    : 'border-transparent hover:border-gray-300')
                }
                title={img ? `${img.filename}${isCur ? '（当前）' : ''} · 点击跳到大屏` : '暂无照片'}
                data-thumb={role}
              >
                {img ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    // 以「这张图的 id」为 key：换图即重挂载，入场动画随之重放
                    // （同一个节点重复加类名是不会重启 CSS 动画的）
                    key={`${role}-${img.id}`}
                    // 缩略位用缩略图：直连原图（现场有 21MB 的 PNG）会让三联迟迟出不来
                    src={imageThumbSrc(img.id, 400)}
                    alt={img.filename}
                    loading="lazy"
                    // object-contain：控制台是「确认这张图对不对」的地方，裁掉边缘等于看不见问题。
                    // 竖图因此在横槽里左右留白、横图在竖槽里上下留白 —— 这正是要的「完整」。
                    className={`h-full w-full bg-gray-50 object-contain thumb-slide${isCur ? ' thumb-slide-cur' : ''}`}
                    style={{ '--thumb-from': thumbFrom } as unknown as CSSProperties}
                    data-thumb-img={role}
                  />
                ) : (
                  <span className="flex h-full items-center justify-center text-[11px] text-gray-400">
                    {loading ? '加载中' : '暂无'}
                  </span>
                )}
                {isCur && img ? (
                  <span
                    key={`badge-${img.id}`}
                    className="thumb-badge-pop absolute left-1 top-1 rounded bg-rose-600 px-1 text-[10px] text-white"
                  >
                    当前
                  </span>
                ) : null}
              </button>
              <p
                className={
                  'mt-1 text-center text-[11px] ' +
                  (isCur ? 'font-medium text-rose-600' : 'text-gray-400')
                }
              >
                {label}
              </p>
            </div>
          );
        })}
      </div>

      {/* 走带：⏮ ⏸ ⏭ ⏹ 一组（与音乐 / 视频控制台同一套布局与尺寸，停止不再单独摆到右边） */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={empty || busy === 'photoJump'}
          onClick={() => void playOnScreen(index - 1)}
          title="上一张"
          className="rounded-md border border-gray-300 px-2.5 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          ⏮
        </button>
        <button
          type="button"
          disabled={empty || busy === 'photoCtrl'}
          onClick={() => void togglePause()}
          title={photoPaused ? '继续自动轮播' : '暂停自动轮播'}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          {photoPaused ? '▶' : '⏸'}
        </button>
        <button
          type="button"
          disabled={empty || busy === 'photoJump'}
          onClick={() => void playOnScreen(index + 1)}
          title="下一张"
          className="rounded-md border border-gray-300 px-2.5 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          ⏭
        </button>
        <button
          type="button"
          disabled={busy === 'photoHide'}
          onClick={() => void toggleHidden()}
          title={photoHidden ? '让大屏重新显示照片' : '停止：让大屏隐藏照片'}
          className={
            'rounded-md border px-2.5 py-1 text-sm transition-colors disabled:opacity-40 ' +
            (photoHidden
              ? 'border-emerald-300 text-emerald-600 hover:bg-emerald-50'
              : 'border-gray-300 text-gray-600 hover:bg-gray-100')
          }
          data-testid="photo-stop-btn"
        >
          ⏹
        </button>
        <span className="text-xs text-gray-400" data-testid="photo-counter">
          <span key={index} className="thumb-counter-flip inline-block">
            {empty ? '照片墙为空 · 先「导入图片」' : `${index + 1} / ${images.length}`}
          </span>
        </span>
        <span className="flex-1" />
      </div>

      {/* 照片列表：每项 ▶ 在大屏播放 / 👁 本机预览 / 🗑 移出照片墙 */}
      {/* flex-1 min-h-0：列表区吃满卡片剩余高度（行占位给的），超高内部滚动；
          console-photo-list：**列数的容器查询基准**（见 globals.css）。
          放在这一层而不是整张卡上：`container-type` 会带来 layout containment，
          卡片内的 Modal 是 `position: fixed` 且没有 portal，挂整张卡上会让弹窗
          被关进卡片里（`fixed` 认最近的 containing block）。 */}
      <div className="console-photo-list flex min-h-0 flex-1 flex-col gap-1">
        <div className="flex items-center justify-between">
          <span className="text-xs text-gray-400">照片列表（{images.length}）· 悬停看操作</span>
          <button
            type="button"
            onClick={() => void refresh()}
            className="text-[11px] text-gray-400 underline-offset-2 hover:underline"
          >
            刷新列表
          </button>
        </div>
        {empty ? (
          <p className="rounded-md bg-gray-50 px-3 py-2 text-[11px] text-gray-400">
            {loading ? '加载中…' : '照片墙为空 · 点右上「导入图片」从图片库添加'}
          </p>
        ) : (
          <div
            // 列数由 globals.css 的 `@container` 决定（**看卡片自身宽度，不看视口**）：
            // 手机 3 列 / 桌面 5 列 —— 手机 5 列时每格只有 59px，底下那排 ▶👁🗑
            // 就吃掉 42% 的画面还会相互挤压（用户 2026-11-05：「显示数量过多，
            // 按钮占用显示」）。列数少了，格子变大，按钮占比自然降下来。
            // ⚠️ 不要再写死 `grid-cols-5`：Tailwind 的工具类和 globals.css 里
            // 那条 `[data-testid="photo-wall-list"]` 特异性相同，谁赢取决于打包顺序。
            className="grid h-[360px] shrink-0 gap-1.5 overflow-y-auto"
            data-list-fit="1"
            // 行高必须显式给 max-content —— 否则「格子上下重叠」：
            // 列是 `1fr`（宽度在行定尺时还不是确定值），`aspect-square` 的高度就没法从宽度换算，
            // 行只能按格子的**内容**算高（里面那个行内 <img> 的行盒 = 16px），
            // 而格子自身定尺后是 110px —— 于是每一行都只占 16px、相邻行直接盖在一起。
            // max-content 让行按格子真正的最大内容尺寸定尺，重叠消失（实测行距 24px→118px）。
            style={{ gridAutoRows: 'max-content' }}
            data-testid="photo-wall-list"
          >
            {images.map((img, i) => {
              const on = i === index;
              return (
                <div
                  key={img.id}
                  className={
                    'group relative aspect-square overflow-hidden rounded-md border-2 bg-gray-100 ' +
                    (on ? 'border-rose-500' : 'border-transparent')
                  }
                  data-photo-item={img.id}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    // 格子只有 ~84px：用缩略图，别把 21MB 的原图拉进列表
                    // 同上：列表格也用 contain —— 这里的作用是「认出哪张」，不是「铺满格子好看」
                    src={imageThumbSrc(img.id, 200)}
                    alt={img.filename}
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full bg-gray-50 object-contain"
                  />
                  {on ? (
                    <span className="absolute left-1 top-1 rounded bg-rose-600 px-1 text-[9px] text-white">
                      当前
                    </span>
                  ) : null}
                  {/* 操作图标：常显（控制台是给现场操作者用的，不该藏进 hover）。
                      用 3 等分 grid 而不是 `flex justify-center`：格子只有 60~100px 时，
                      三个按钮各自固定宽度会累加溢出（实测手机 55px 的条里要放 56px 的按钮），
                      而 grid 让每个按钮拿 1/3 宽度，永远不溢出。 */}
                  <div className="absolute inset-x-0 bottom-0 grid grid-cols-3 items-center gap-px bg-black/45 px-0.5 py-0.5">
                    <button
                      type="button"
                      onClick={() => void playOnScreen(i)}
                      disabled={busy === 'photoJump' || busy === 'photoShow'}
                      title="在大屏播放这张"
                      aria-label="在大屏播放这张"
                      className="rounded bg-white/90 text-[11px] leading-4 text-gray-700 transition-colors hover:bg-white disabled:opacity-60"
                    >
                      ▶
                    </button>
                    <button
                      type="button"
                      onClick={() => openPreview(img)}
                      title="本机预览（与大屏无关）"
                      aria-label="预览"
                      className="rounded bg-white/90 text-[11px] leading-4 text-gray-700 transition-colors hover:bg-white"
                    >
                      👁
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeFromWall(img)}
                      disabled={busy === `remove:${img.id}`}
                      title="从大屏照片墙移出（不会删除媒体库里的原图）"
                      aria-label="移出照片墙"
                      className="rounded bg-white/90 text-[11px] leading-4 text-red-600 transition-colors hover:bg-white disabled:opacity-60"
                    >
                      🗑
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between text-[11px] text-gray-400">
        <span>
          相框 {screenCfg?.template || '—'} · 显示 {screenCfg?.fit || '—'} · 遮罩{' '}
          {screenCfg?.mask || '—'} · 动画 {screenCfg?.effect || '—'} · 节奏{' '}
          {screenCfg?.intervalSeconds || '—'}s
        </span>
      </div>

      {pickerOpen ? (
        <MediaPickerModal
          kind="image"
          // 已在照片墙的照片：弹窗里显示「已导入」且不可再选（重复导入只会多出重复的墙内记录）
          importedIds={images.map((x) => x.id)}
          onClose={() => setPickerOpen(false)}
          onConfirm={(r) => void onPicked(r)}
        />
      ) : null}

      {preview ? <MediaPreviewModal item={preview} onClose={() => setPreview(null)} /> : null}

      {cfgOpen ? (
        <ImageCfgModal
          screenCfg={screenCfg}
          busy={busy === 'applyCfg'}
          onClose={() => setCfgOpen(false)}
          onApply={(p) => void onApplyCfg(p)}
        />
      ) : null}
    </div>
  );
}
