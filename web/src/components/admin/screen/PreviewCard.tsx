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
 *   - **大屏声音总开关**：即时下发 `screen.masterMute`（切换不打断正在播放的内容）。
 *     它是**大屏所有声音**的总开关（音乐 / 视频 / 任何音源），不是「音乐专用」——
 *     全屏静音的唯一入口放在这里，音乐控制台不再重复放一个。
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
  // `?preview=1` 让大屏页以「预览」角色连通道（计入 status.previews、不计入 online）。
  //
  // `&pvMuted=0|1` 把**初始静音态写进 URL**：iframe 的 `load` 事件只保证「资源加载完」，
  // 不保证子页的 `message` 监听器已经注册好——父页在 load 那一下发的消息会丢，
  // 表现就是「第一次打开大屏控制，之前设好的静音不生效、预览自己出声」。放进 URL 后
  // 首屏静音与消息时序彻底无关（子页另有一次 hello 握手兜底，见下面的监听）。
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
   * <p>与 URL 参数 `pvMuted` 是「双保险」，各治一种时序：
   * URL 负责「首屏还没连上」的确定性；握手负责「子页比父页晚就绪」——父页在 load 时发的那条
   * 可能早于子页注册监听而丢失，子页主动 hello 就不会错过。
   */
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; hello?: boolean } | null;
      if (!data || data.type !== PREVIEW_MSG_TYPE || !data.hello) return;
      // 只认自家 iframe 的消息（管理台页面上没有别的发这个 type 的窗口）
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
      sendMute(muted);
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
        // 16:9 —— 与现场大屏同比例。大屏页现在是「分辨率自适应」的（字号/尺寸都按
        // 设计单位 --u = min(1vw, 1.7778vh) 走），iframe 的视口就是它自己的尺寸，
        // 所以预览天然是现场画面的等比缩略；容器若用别的比例，预览就会变成「另一种
        // 宽高比的大屏」，失去所见即所得的意义（照片的留白、弹幕的疏密都会对不上）。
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
          // `allow="autoplay"` 是「预览里大屏音乐真能出声」的关键：
          // Chrome 的自动播策略对 **iframe** 还有额外一道闸——父页面拿到过用户激活
          // 也不会自动授予子框架，必须在 iframe 上显式声明 autoplay 权限，
          // 否则预览窗里的 audio.play() 永远被拒（只剩一条静音的时间轴），
          // 表现就是「后台预览的大屏音乐没声音／重新打开大屏控制后设置不生效」。
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={toggleMute}
          className="rounded-md border border-gray-300 px-2.5 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
          title="只静音本机预览窗的声音，现场大屏不受影响（要与现场联动请用右侧「大屏声音」总开关）"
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

        <span className="ml-auto flex items-center gap-2" title="大屏声音总开关：关掉后大屏彻底没声音（音乐 / 视频 / 所有声音），切换不打断播放。★ 只管背景音乐请用音乐控制台的喇叭按钮">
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
