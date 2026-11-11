'use client';

/**
 * 控制台「预览」弹窗（图片 / 音乐 / 视频三合一）。
 *
 * 语义：**只在本机看一眼，与大屏无关**——不推流、不下发任何指令、不影响现场任何一块屏。
 * 与列表里的「▶ 播放」严格区分：那个是让大屏真的放出来，这个是操作者自己确认内容对不对。
 *
 * 三种形态：
 *   - image：`<img>` 原图（直连 `/image/raw/{id}`）；
 *   - audio：`<audio controls autoPlay>`（后端 `/media/raw` 支持 Range，可拖进度）；
 *   - video：`<video controls playsInline>`，**桌面自动播、手机不自动播**。
 *
 * 弹窗由用户点击触发，因此「带声自动播」一定被浏览器放行（不需要静音兜底）。
 *
 * <h3>为什么视频在手机上不自动播（2026-11-08）</h3>
 * 这里是手机看「大屏控制视频列表」时唯一的播放器：手指点开 👁 往往只是想确认是哪一段，
 * 一点就带着声音播起来既耗流量又吓人。所以视频的「自动播」改成 **effect 里的 play() +
 * `isTouchDevice()` 判断**，而不是给元素挂 `autoPlay` —— 属性在服务端渲染时就已落地，
 * 水合前浏览器就起播了，手机端根本拦不住。
 * 音乐（audio）保持自动播：点开就是来听那一段的。
 */

import { useCallback, useEffect, useRef } from 'react';
import { isTouchDevice } from '@/lib/touchDevice';
import Modal from './Modal';

export type MediaPreviewKind = 'image' | 'audio' | 'video';

export interface MediaPreviewItem {
  kind: MediaPreviewKind;
  /** 弹窗标题（通常是文件名 / 曲名） */
  title: string;
  /** 可直接用于 src 的绝对地址 */
  src: string;
}

interface MediaPreviewModalProps {
  item: MediaPreviewItem;
  onClose: () => void;
}

const KIND_LABEL: Record<MediaPreviewKind, string> = {
  image: '图片',
  audio: '音乐',
  video: '视频',
};

export default function MediaPreviewModal({ item, onClose }: MediaPreviewModalProps) {
  const mediaRef = useRef<HTMLAudioElement | HTMLVideoElement | null>(null);

  /**
   * 关闭：先把声音停掉，再交给父级卸载。
   *
   * <p>⚠️ <b>不要</b>写成「副作用清理时 {@code removeAttribute('src')}」——那正是本弹窗
   * 曾出现「音乐/视频预览打不开」的原因：开发模式 {@code reactStrictMode}（next.config.mjs
   * 显式开启）会把 effect 跑两遍（挂载 → 清理 → 再挂载），而 {@code src} 这个 prop 前后
   * <b>没有变化</b>，React 不会把它重新写回去 —— 于是 {@code <audio>} 永久失去 src。
   * 实测现场：元素在、{@code readyState=0}、连一次字节请求都不发；而图片能正常显示，
   * 差别就在 {@code <img>} 没有那段清理。
   *
   * <p>改成在关闭回调里 {@code pause()}：覆盖全部关闭路径（✕ / 底部按钮 / Esc / 点遮罩，
   * 见 {@link Modal}），且与 StrictMode 的双跑无关。
   */
  const close = useCallback(() => {
    const el = mediaRef.current;
    if (el) {
      try {
        el.pause();
        el.currentTime = 0;
      } catch {
        // 还没加载元数据时改 currentTime 会抛，忽略即可（元素随后就被卸载）
      }
    }
    onClose();
  }, [onClose]);

  /** 视频：桌面自动播、触屏设备不播（理由见文件头） */
  useEffect(() => {
    if (item.kind !== 'video') return;
    const el = mediaRef.current;
    if (!el || isTouchDevice()) return;
    void el.play().catch(() => undefined);
  }, [item.kind, item.src]);

  return (
    <Modal
      title={`预览${KIND_LABEL[item.kind]} · ${item.title}`}
      subtitle="仅本机预览，与大屏无关"
      size="lg"
      onClose={close}
      footer={
        <button
          type="button"
          onClick={close}
          className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-50"
        >
          关闭
        </button>
      }
    >
      <div className="flex justify-center">
        {item.kind === 'image' ? (
          // eslint-disable-next-line @next/next/no-img-element -- 直连原始字节，不走 Next 图片优化
          <img
            src={item.src}
            alt={item.title}
            className="max-h-[62vh] w-auto rounded-md object-contain"
          />
        ) : item.kind === 'audio' ? (
          <div className="w-full">
            <audio ref={mediaRef as React.RefObject<HTMLAudioElement>} src={item.src} controls autoPlay className="w-full" />
            <p className="mt-2 truncate text-center text-xs text-gray-500">{item.title}</p>
          </div>
        ) : (
          <video
            ref={mediaRef as React.RefObject<HTMLVideoElement>}
            src={item.src}
            controls
            playsInline
            className="max-h-[62vh] w-full rounded-md bg-black"
          />
        )}
      </div>
    </Modal>
  );
}
