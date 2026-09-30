'use client';

/**
 * 大屏实时预览卡（docs/08 §1.1 ① / §7.4，SC1-FE-1）。
 *
 * 「所见即所得」：iframe 指向真正的大屏页 `/screen`——预览即真身，天然同步。
 *
 * 几条刻意的取舍：
 *   - **src 不写死在 JSX**：组件只在「已登录 + 停在大屏控制 Tab」时挂载，挂载后才 setSrc，
 *     切走即卸载 → 登录页 / 其它 Tab 里不会漏出预览声音；
 *   - **预览声音**：父页经 `postMessage` 通知 iframe 内媒体静音（只影响本机预览，
 *     现场大屏不受影响）；`localStorage` 记忆 `wedding-admin-pv-muted`；
 *   - **浮动 + 尺寸三档**：浮动为画中画（右下固定），尺寸 280/340/430；
 *   - **大屏音乐总开关**：即时下发 `screen.masterMute`（切换不打断正在播放的内容）。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScreenStatusDto } from '@/types/models';
import StatusBand from './StatusBand';

/** 预览静音记忆键（docs/08 §7.4，与主仓库同键名） */
export const PREVIEW_MUTED_KEY = 'wedding-admin-pv-muted';

/** 预览声音控制的 postMessage 通道标识（大屏 page.tsx 监听同名 type） */
export const PREVIEW_MSG_TYPE = 'wedding-admin-pv';

interface PreviewCardProps {
  status: ScreenStatusDto | null;
  polling: boolean;
  masterMute: boolean;
  onToggleMasterMute: (next: boolean) => void;
  busy: boolean;
  /** 照片墙当前张（0 起；-1 = 未上报）—— 透传给状态带（IDLE 时显示「停在照片墙第 N 张」） */
  photoIndex?: number;
}

/** 浮动尺寸档（像素宽） */
const SIZE_OPTIONS = [
  { key: 'sm', label: '小', width: 280 },
  { key: 'md', label: '中', width: 340 },
  { key: 'lg', label: '大', width: 430 },
] as const;

type SizeKey = (typeof SIZE_OPTIONS)[number]['key'];

function readMuted(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(PREVIEW_MUTED_KEY);
    // 默认静音：预览是「看一眼」，不该一进页面就出声
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

export default function PreviewCard({
  status,
  polling,
  masterMute,
  onToggleMasterMute,
  busy,
  photoIndex = -1,
}: PreviewCardProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [src, setSrc] = useState('');
  const [floating, setFloating] = useState(false);
  const [size, setSize] = useState<SizeKey>('md');
  const [muted, setMuted] = useState(true);

  // 挂载后才装载真实大屏页（ssr 时无 src，登录页/其它 Tab 不挂载本组件）；
  // `?preview=1` 让大屏页以「预览」角色连通道（计入 status.previews、不计入 online）
  useEffect(() => {
    setSrc(`${window.location.origin}/screen?preview=1`);
    setMuted(readMuted());
  }, []);

  const sendMute = useCallback((next: boolean) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage({ type: PREVIEW_MSG_TYPE, muted: next }, '*');
    } catch {
      // 跨域/未就绪忽略：iframe 加载完成后会再同步一次
    }
  }, []);

  // iframe 每次加载完成：把当前静音状态同步进去
  const onFrameLoad = useCallback(() => {
    sendMute(muted);
  }, [muted, sendMute]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(PREVIEW_MUTED_KEY, next ? '1' : '0');
      } catch {
        // 隐私模式忽略
      }
      sendMute(next);
      return next;
    });
  }, [sendMute]);

  const width = SIZE_OPTIONS.find((o) => o.key === size)?.width ?? 340;

  return (
    <div
      className={
        'card flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4 ' +
        (floating ? 'fixed bottom-4 right-4 z-30 shadow-2xl' : '')
      }
      style={floating ? { width: `${width + 32}px` } : undefined}
      data-card="preview"
    >
      <div className="flex items-center gap-2">
        <span aria-hidden="true">📺</span>
        <h3 className="text-sm font-semibold text-gray-800">大屏实时预览</h3>
        <span className="text-xs text-gray-400">所见即所得</span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={() => setFloating((v) => !v)}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
          title="浮动为画中画，可置顶"
        >
          {floating ? '⧉ 取消浮动' : '⧉ 浮动'}
        </button>
      </div>

      <div
        className="relative w-full overflow-hidden rounded-md border border-gray-200 bg-black"
        style={{ aspectRatio: '16 / 9' }}
      >
        {/* 故意不在 JSX 写死 src：挂载后由 effect 设置 */}
        <iframe
          ref={iframeRef}
          title="大屏实时预览"
          data-preview-frame="1"
          src={src || undefined}
          scrolling="no"
          className="absolute inset-0 h-full w-full"
          onLoad={onFrameLoad}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={toggleMute}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
          title="预览里大屏音乐/视频的声音开关，只影响本机预览，现场大屏不受影响"
        >
          {muted ? '🔇 预览静音' : '🔊 预览声音'}
        </button>

        <span className="inline-flex overflow-hidden rounded-md border border-gray-300" title="浮动预览尺寸">
          {SIZE_OPTIONS.map((o) => (
            <button
              key={o.key}
              type="button"
              onClick={() => setSize(o.key)}
              className={
                'px-2.5 py-1 text-xs transition-colors ' +
                (size === o.key ? 'bg-rose-600 text-white' : 'text-gray-600 hover:bg-gray-100')
              }
            >
              {o.label}
            </button>
          ))}
        </span>

        <span className="ml-auto flex items-center gap-2" title="大屏音乐总开关：全场静默 / 出声，切换不打断播放">
          <span className="text-xs text-gray-500">大屏音乐</span>
          <button
            type="button"
            role="switch"
            aria-checked={!masterMute}
            disabled={busy}
            onClick={() => onToggleMasterMute(!masterMute)}
            className={
              'relative h-5 w-10 rounded-full transition-colors disabled:opacity-60 ' +
              (masterMute ? 'bg-gray-300' : 'bg-rose-500')
            }
          >
            <span
              className={
                'absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ' +
                (masterMute ? 'left-0.5' : 'left-[22px]')
              }
            />
          </button>
          <span className="text-xs text-gray-600">{masterMute ? '静默' : '出声'}</span>
        </span>
      </div>

      <StatusBand status={status} polling={polling} photoIndex={photoIndex} />
    </div>
  );
}
