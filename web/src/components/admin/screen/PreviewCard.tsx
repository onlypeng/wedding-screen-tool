'use client';

/**
 * 大屏实时预览卡：iframe 指向真正的 `/screen`，预览即真身。
 *
 * <p>取舍：src 在挂载后才设置（登录页 / 其它 Tab 不会漏出声音）；预览静音经 postMessage
 * 只影响本机；关闭预览会卸载 iframe（断 WS、省 CPU），但状态带与大屏声音总开关保留。
 *
 * <p>2026-11-11：**浮动（画中画）已删除**（用户要求「去除控制台悬浮功能」）——
 * 预览恒在网格里显示，不再 portal、不再可拖动、不再记位置。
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
  /**
   * 预览开关变化。
   *
   * <p>父级（网格槽位）据此决定这张卡占多大：关掉预览后卡片只剩一条「已关闭 +
   * ▶ 开启预览」的状态条，槽位改成通栏横条并把多余高度让出来。
   */
  onOpenChange?: (open: boolean) => void;
}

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
  onOpenChange,
}: PreviewCardProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const [src, setSrc] = useState('');
  const [muted, setMuted] = useState(true);
  /** 预览是否已关闭（关 = 卸载 iframe，不再占本机资源） */
  const [open, setOpen] = useState(true);

  /**
   * 开关预览：同步通知父级（网格槽位据此把卡片收成横条 / 恢复整格）。
   * 只管「显示与否」——卸载 iframe 的既有语义不变（状态带 + 声音总开关保留）。
   */
  const changeOpen = useCallback(
    (next: boolean) => {
      setOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange],
  );

  useEffect(() => {
    const initial = readMuted();
    setMuted(initial);
    setSrc(`${window.location.origin}/screen?preview=1&pvMuted=${initial ? '1' : '0'}`);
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

  /**
   * 子页握手：大屏页在**监听器就绪后**会喊一声 `hello`，我们据此把当前静音态回给它。
   *
   * <p>与 URL 参数 `pvMuted` 是双保险：URL 负责首屏，握手负责「子页比父页晚就绪」。
   */
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; hello?: boolean } | null;
      if (!data || data.type !== PREVIEW_MSG_TYPE) return;
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
      if (data.hello) sendMute(muted);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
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

  return (
    <div
      className={
        'card flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4 ' +
        // 关掉预览后 self-start：不再被网格 stretch 成一整格高（只剩状态条那么高）
        (open ? '' : 'self-start')
      }
      data-card="preview"
      data-open={open ? '1' : '0'}
    >
      <div className="flex items-center gap-2">
        <span aria-hidden="true">📺</span>
        <h3 className="text-sm font-semibold text-gray-800">大屏实时预览</h3>
        {open ? <span className="text-xs text-gray-400">所见即所得</span> : null}
        {!open ? <span className="text-xs text-amber-600">已关闭</span> : null}
        <span className="flex-1" />
        {!open ? (
          <button
            type="button"
            onClick={() => changeOpen(true)}
            className="rounded-md border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs text-rose-700 transition-colors hover:bg-rose-100"
            data-testid="preview-open-btn"
            title="重新加载大屏预览（会重新连一条预览通道）"
          >
            ▶ 开启预览
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => changeOpen(false)}
          className="rounded-md border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
          data-testid="preview-close-btn"
          title="关闭预览：卸载预览画面（断开预览通道、不再占用本机资源）；状态带与大屏声音开关仍保留"
        >
          ✕
        </button>
      </div>

      {open ? (
        <div
          className="relative w-full overflow-hidden rounded-md border border-gray-200 bg-black"
          // 16:9 —— 与现场大屏同比例。大屏页是分辨率自适应的（字号按 --u 走），
          // 容器比例变了预览就不是「所见即所得」。
          style={{ aspectRatio: '16 / 9' }}
          data-preview-stage="1"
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
            // `allow="autoplay"`：Chrome 对 iframe 另有一道闸，不显式声明的话
            // 预览里的 audio.play() 永远被拒（表现为「后台预览的音乐没声音」）。
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          />
        </div>
      ) : (
        <div
          className="rounded-md border border-dashed border-gray-300 bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-500"
          data-testid="preview-closed-note"
        >
          预览画面已关闭（预览通道已断开，不再占用本机资源）。现场状态与大屏声音开关照常可用。
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {open ? (
          <button
            type="button"
            onClick={toggleMute}
            className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
            title="只静音本机预览窗的声音，现场大屏不受影响（要与现场联动请用右侧「大屏声音」总开关）"
          >
            {muted ? '🔇 预览静音' : '🔊 预览声音'}
          </button>
        ) : null}

        <span
          className="ml-auto flex items-center gap-2"
          title="大屏声音总开关：关掉后大屏彻底没声音（音乐 / 视频 / 所有声音），切换不打断播放。★ 只管背景音乐请用音乐控制台的喇叭按钮"
        >
          <span className="text-xs text-gray-500">大屏声音</span>
          <button
            type="button"
            role="switch"
            id="screenMasterMuteToggle"
            data-testid="screen-master-mute"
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
          <span className="text-xs text-gray-600">{masterMute ? '静音' : '出声'}</span>
        </span>
      </div>

      <StatusBand status={status} polling={polling} photoIndex={photoIndex} />
    </div>
  );
}
