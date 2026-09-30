'use client';

/**
 * 图片控制台卡（docs/08 §1.1 ④ / §8.1 SC1-FE-3）。
 *
 * 三件事：
 *   1. 导入照片 —— 从图片库多选 → `image/screen-batch` 批量标记「进大屏照片墙」；
 *   2. 走带 —— 「上 / 当前 / 下」三联缩略 + ⏮⏸⏭（点缩略图「点哪跳哪」，当前张高亮）；
 *   3. 样式入口 —— 打开 {@link ImageCfgModal} 调模板/动画/节奏/填充/过渡。
 *
 * 说明：当前张高亮**跟随大屏进度广播**（三期 SC3-FE-1）：`ctx.photoIndex` 由 useScreenConsole
 * 统一产出（code 9 实时转发优先，回落 `status.photoIndex`）；无上报（-1）时由本卡本地维护。
 * 下拉跳转 / 暂停恢复都是瞬时指令（`photo-jump` / `photo-ctrl` → code 14），不落库。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getImagePage,
  imageRawSrc,
  screenPhotoCtrl,
  screenPhotoJump,
  screenRefreshImage,
  setImageScreenBatch,
} from '@/lib/adminApi';
import type { ImageMetaDto } from '@/types/models';
import MediaPickerModal from './MediaPickerModal';
import type { MediaPickerResult } from './MediaPickerModal';
import ImageCfgModal from './ImageCfgModal';
import type { ImageCfgPatch } from './ImageCfgModal';
import type { ConsoleCtx } from './consoleTypes';

interface ImageConsoleCardProps {
  ctx: ConsoleCtx;
}

export default function ImageConsoleCard({ ctx }: ImageConsoleCardProps) {
  const { photoIndex, screenCfg, busy, run, refresh, applyPatch, showToast } = ctx;

  const [images, setImages] = useState<ImageMetaDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [cfgOpen, setCfgOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getImagePage(1, 200);
      if (res.code === 200) {
        const list = (res.data?.records ?? []).filter((img) => img.screenEnabled);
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
    if (photoIndex >= 0 && photoIndex < images.length) {
      setIndex(photoIndex);
    }
  }, [photoIndex, images.length]);

  const current = images.length ? images[Math.min(index, images.length - 1)] : null;
  const prev = images.length ? images[(index - 1 + images.length) % images.length] : null;
  const next = images.length ? images[(index + 1) % images.length] : null;

  const empty = images.length === 0;

  const jump = useCallback(
    async (target: number) => {
      if (empty) return;
      const wrapped = ((target % images.length) + images.length) % images.length;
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
    [empty, images.length, run, showToast],
  );

  const togglePause = useCallback(async () => {
    if (empty) return;
    const action = paused ? 'resume' : 'pause';
    try {
      await run('photoCtrl', async () => {
        const res = await screenPhotoCtrl(action);
        if (res.code !== 200) {
          showToast(res.msg || '操作失败', 'error');
          return;
        }
        setPaused(!paused);
        showToast(paused ? '已恢复自动轮播' : '已暂停自动轮播');
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败，请重试', 'error');
    }
  }, [empty, paused, run, showToast]);

  const onPicked = useCallback(
    async (result: MediaPickerResult) => {
      setPickerOpen(false);
      if (result.kind !== 'image' || result.ids.length === 0) return;
      try {
        await run('screenBatch', async () => {
          const res = await setImageScreenBatch(result.ids, true);
          if (res.code !== 200) {
            showToast(res.msg || '导入大屏失败', 'error');
            return;
          }
          // 让在线大屏立即重拉照片墙（广播 code 2；无大屏在线时如实提示，不阻断）
          void screenRefreshImage().catch(() => undefined);
          showToast(`已将 ${result.ids.length} 张照片加入大屏照片墙`);
          await load();
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : '导入大屏失败，请重试', 'error');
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

  const thumbList = useMemo(() => [{ role: 'prev', img: prev }, { role: 'cur', img: current }, { role: 'next', img: next }], [prev, current, next]);

  return (
    <div className="card flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4" data-card="image">
      <div className="flex items-center gap-2">
        <span aria-hidden="true">🖼️</span>
        <h3 className="text-sm font-semibold text-gray-800">图片控制台</h3>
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
          className="rounded-md bg-rose-600 px-2.5 py-1 text-xs text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
        >
          导入照片
        </button>
      </div>

      {/* 三联缩略走带 */}
      <div className="grid grid-cols-3 items-center gap-2">
        {thumbList.map(({ role, img }) => {
          const isCur = role === 'cur';
          const disabled = !img;
          return (
            <button
              key={role}
              type="button"
              disabled={disabled || busy === 'photoJump'}
              onClick={() => {
                if (!img) return;
                const target = images.findIndex((x) => x.id === img.id);
                if (target >= 0) void jump(target);
              }}
              className={
                'relative aspect-video overflow-hidden rounded-md border-2 bg-gray-100 transition-all disabled:opacity-40 ' +
                (isCur ? 'border-rose-500 ring-2 ring-rose-200' : 'border-transparent hover:border-gray-300')
              }
              title={img ? `${img.filename}${isCur ? '（当前）' : ''} · 点击跳转` : '暂无照片'}
              data-thumb={role}
            >
              {img ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={imageRawSrc(img.url, img.id)}
                  alt={img.filename}
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              ) : (
                <span className="flex h-full items-center justify-center text-[11px] text-gray-400">
                  {loading ? '加载中' : '暂无'}
                </span>
              )}
              {isCur && img ? (
                <span className="absolute left-1 top-1 rounded bg-rose-600 px-1 text-[10px] text-white">当前</span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* 走带 */}
      <div className="flex items-center justify-center gap-2">
        <button
          type="button"
          disabled={empty || busy === 'photoJump'}
          onClick={() => void jump(index - 1)}
          title="上一张"
          className="rounded-md border border-gray-300 px-3 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          ⏮
        </button>
        <button
          type="button"
          disabled={empty || busy === 'photoCtrl'}
          onClick={() => void togglePause()}
          title={paused ? '恢复自动轮播' : '暂停自动轮播'}
          className="rounded-md border border-gray-300 px-3 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          {paused ? '▶' : '⏸'}
        </button>
        <button
          type="button"
          disabled={empty || busy === 'photoJump'}
          onClick={() => void jump(index + 1)}
          title="下一张"
          className="rounded-md border border-gray-300 px-3 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-40"
        >
          ⏭
        </button>
        <span className="ml-2 text-xs text-gray-400" data-testid="photo-counter">
          {empty ? '照片墙为空 · 先「导入照片」' : `${index + 1} / ${images.length}`}
        </span>
      </div>

      <div className="flex items-center justify-between text-[11px] text-gray-400">
        <span>
          模板 {screenCfg?.template || '—'} · 动画 {screenCfg?.effect || '—'} · 节奏 {screenCfg?.intervalSeconds || '—'}s
        </span>
        <button
          type="button"
          onClick={() => void refresh()}
          className="text-gray-400 underline-offset-2 hover:underline"
        >
          刷新列表
        </button>
      </div>

      {pickerOpen ? (
        <MediaPickerModal kind="image" onClose={() => setPickerOpen(false)} onConfirm={(r) => void onPicked(r)} />
      ) : null}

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
