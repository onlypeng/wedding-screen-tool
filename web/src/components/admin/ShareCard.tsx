'use client';

/**
 * 微信分享卡片设置（`share.*`）。
 *
 * <p><b>为什么要有这块：</b>分享文案此前只能改 yaml 或 `SITE_SHARE_*` 环境变量 —— 现场
 * 想换一句文案得上服务器重启。而它是宾客在微信里看到的**第一眼**：签名通了但文案是
 * 「测试婚礼邀请函」，等于白配。这里把它做成管理台可编辑项，保存即生效
 * （`/config/public` 最长 1 秒后下发新值，`WxShare` 在 `wx.ready` 后注册的就是它）。
 *
 * <p><b>链接必须是完整 URL 且在 JS 安全域名下</b>：微信会拿 `link` 与「JS接口安全域名」比对，
 * 域名不一致则分享卡片降级（标题变页面标题、图丢失）。所以这里显式提示 H5 域名，
 * 而不是让用户填个相对路径。
 *
 * <p><b>封面图为什么给下拉而不是自由输入</b>：`imgUrl` 必须是**微信能取到的绝对地址**
 * （微信服务器不去读你的相对路径）。下拉只给媒体库里已有的直链，避免出现「配了却裂图」。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { absAssetUrl, cropCoverImage, imageThumbSrc } from '@/lib/adminApi';
import PhotoCropper, { cropRectOf, defaultFocal } from './PhotoCropper';
import type { ImageMetaDto, InviteFocal, PublicShare } from '@/types/models';

interface ShareCardProps {
  value: PublicShare;
  onChange: (next: PublicShare) => void;
  /** 图片库（封面图候选） */
  library: ImageMetaDto[];
  disabled?: boolean;
  /**
   * 裁切弹窗的开合状态（含「裁切请求在飞」）。外层弹层（公共设置）据此
   * 屏蔽自己的 Esc / 遮罩 / 关闭：一下关两层的话，裁切结果还会照常落进
   * 草稿 —— 表现为「UI 全关了，改动却静默发生了」，最难排查的那种。
   */
  onNestedOpenChange?: (open: boolean) => void;
}

/** 正在裁切的源图（含原图宽高比，算选区要用它） */
interface CropTarget {
  id: number;
  src: string;
  filename: string;
  /** 原图宽高比（宽/高）；拿不到时按 1 处理，选区退化为居中方形 */
  nr: number;
}

/** 输入框通用样式（与 MiniConfigPanel 保持一致） */
const FIELD_CLASS =
  'w-full rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-900 outline-none transition-colors focus:border-rose-400 focus:ring-2 focus:ring-rose-100';

export default function ShareCard({
  value,
  onChange,
  library,
  disabled,
  onNestedOpenChange,
}: ShareCardProps) {
  const patch = (p: Partial<PublicShare>) => onChange({ ...value, ...p });

  /** 当前封面图在库里能找到的那一项（命中就用缩略图，省得预览拉整张原图） */
  const picked = library.find((it) => it.id > 0 && value.imageUrl === it.url);

  /**
   * 封面图<b>不能</b>直接把库里的值喂给 `src`：它可能是 `/image/raw/{id}` 这种相对直链，
   * 也可能是默认配置留下的不可达外链。两种都会表现为「预览是空的」。
   */
  const coverSrc = useMemo(() => {
    const raw = (value.imageUrl ?? '').trim();
    if (!raw) return '';
    return picked ? imageThumbSrc(picked.id, 160) : absAssetUrl(raw);
  }, [value.imageUrl, picked]);

  /**
   * 封面真加载不出来时的兜底。
   *
   * <p><b>为什么要专门处理</b>：默认配置里躺着 `https://example.com/share.png`
   * 这种占位值，浏览器能发出请求但永远拿不到图 —— `<img>` 既不报错也不占位，
   * 界面上就是一个透明方块，让人以为「预览组件坏了」而非「地址是假的」。
   */
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [coverSrc]);

  /** 裁切弹窗的源图；非空 = 弹窗打开 */
  const [cropTarget, setCropTarget] = useState<CropTarget | null>(null);
  const [cropBusy, setCropBusy] = useState(false);
  /** 裁切结果提示：成功摆出真实字节数，超限要明说「微信会不显示」 */
  const [cropNote, setCropNote] = useState<{ ok: boolean; text: string } | null>(null);

  /**
   * 连续选图的探测竞态令牌。
   *
   * <p>{@link probeRatio} 是异步的：连选 A、B 两张图时，A 的探测完全可能
   * 比 B 的晚回来 —— 后落的 {@code setCropTarget} 会把裁切器指向 A，
   * 用户对着 B 点的确认，裁出来的是 A。只有最新一次选中才允许落 state。
   */
  const openSeqRef = useRef(0);

  /**
   * 裁切弹窗开合状态上报外层（见 {@link ShareCardProps.onNestedOpenChange}）。
   * 用 ref 存回调：父级传的箭头函数每次渲染都是新引用，进依赖会让 effect 反复重跑。
   */
  const nestedOpenRef = useRef(onNestedOpenChange);
  nestedOpenRef.current = onNestedOpenChange;
  const nestedOpen = cropTarget !== null;
  useEffect(() => {
    nestedOpenRef.current?.(nestedOpen);
  }, [nestedOpen]);

  /**
   * 量原图宽高比。{@link cropRectOf} 要用它把焦点换算成「原图的哪一块」，
   * 而裁切器内部那份 natural 不便外传 —— 图片已缓存，这次加载几乎不花时间；
   * 加载失败按 1 处理（选区退化成居中方形，不至于卡住流程）。
   */
  const probeRatio = (src: string) =>
    new Promise<number>((resolve) => {
      const probe = new Image();
      probe.onload = () => resolve(probe.naturalWidth / Math.max(1, probe.naturalHeight));
      probe.onerror = () => resolve(1);
      probe.src = src;
    });

  /**
   * 选中图片 → 直接弹裁切窗（与邀请函模板「更换图片」一个节奏）。
   *
   * <p><b>为什么选中即弹、而不是先设封面再手动点「裁切并压缩」</b>：
   * 微信缩略图超限的表现是「卡片没图」，与没配图一模一样 —— 让用户多一个
   * 可跳过的步骤，就等于给了他把 2MB 原图直接设成封面的机会。
   * 现在选了图就必须过这一道，压不压得进 32KB 当场就见分晓。
   *
   * <p><b>此时不改草稿</b>：确认了才落 `imageUrl`，取消则封面保持原样。
   */
  const openCropper = async (image: ImageMetaDto) => {
    if (disabled) return;
    const seq = (openSeqRef.current += 1);
    const src = absAssetUrl(image.url);
    setCropNote(null);
    const nr = await probeRatio(src);
    // 探测回来时若已经不是最新一次选中（中间又选了别的图），这次结果作废
    if (openSeqRef.current !== seq) return;
    setCropTarget({ id: image.id, src, filename: image.filename, nr });
  };

  /**
   * 确认范围 → 后台自动裁切压缩 → 新图直接设为封面。
   *
   * <p>点确认之后用户不用再管任何事：裁切、压到 32KB 以内、换封面地址都是这条
   * 链路自己完成的，唯一的人工动作就是看一眼下面的结果提示。
   */
  const confirmCrop = async (focal: InviteFocal) => {
    if (!cropTarget) return;
    setCropBusy(true);
    try {
      const rect = cropRectOf(1, cropTarget.nr, focal);
      const res = await cropCoverImage({
        id: cropTarget.id,
        x: rect.left,
        y: rect.top,
        w: rect.width,
        h: rect.height,
      });
      if (res.code !== 200 || !res.data) {
        setCropNote({ ok: false, text: res.msg || '裁切失败，换一张图试试' });
        return;
      }
      const { bytes, edge, withinLimit, url, configSynced } = res.data;
      patch({ imageUrl: url });
      /*
        ⚠️ 文案必须照实区分两种情况：裁切是**服务端突变**（新图落库、配置可能
        当场改指），而管理台是「草稿，保存才生效」。不分清就写成「已设为封面」，
        等于替后端承诺它没做的事 —— 用户据此不再点保存，新封面就一直停在草稿里。
        configSynced = 配置原先指着被清掉的旧封面、后端已改指（不保存也生效）。
      */
      const kb = (bytes / 1024).toFixed(1);
      const head = withinLimit
        ? `已生成封面 ${edge}×${edge}，${kb} KB —— 在 32KB 以内，微信能显示`
        : `已生成封面，但压到最小仍有 ${kb} KB，微信很可能不显示图，换一张简单点的图再裁`;
      setCropNote({
        ok: withinLimit,
        text: configSynced
          ? `${head}；站点配置已同步指向这张图`
          : `${head}；站点配置要保存后才会更新`,
      });
      setCropTarget(null);
    } catch {
      setCropNote({ ok: false, text: '裁切失败，请稍后重试' });
    } finally {
      setCropBusy(false);
    }
  };

  return (
    <section className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-gray-900">微信分享卡片</h3>
        <p className="text-xs text-gray-500">
          宾客把邀请函转发到微信会话 / 朋友圈时看到的标题、描述与封面图
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-700">分享标题</span>
          <input
            className={FIELD_CLASS}
            value={value.title ?? ''}
            onChange={(e) => patch({ title: e.target.value })}
            placeholder="例如：张伟 & 李娜 婚礼邀请函"
            disabled={disabled}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-700">分享链接</span>
          <input
            className={FIELD_CLASS}
            value={value.link ?? ''}
            onChange={(e) => patch({ link: e.target.value })}
            placeholder="https://ws.ylpxz.top/invitation"
            disabled={disabled}
          />
          <span className="text-[11px] leading-4 text-gray-500">
            必须是 HTTPS 完整地址，且域名与公众号「JS接口安全域名」一致，否则卡片会降级
          </span>
        </label>

        <label className="flex flex-col gap-1 md:col-span-2">
          <span className="text-xs font-medium text-gray-700">分享描述</span>
          <input
            className={FIELD_CLASS}
            value={value.desc ?? ''}
            onChange={(e) => patch({ desc: e.target.value })}
            placeholder="诚挚邀请您参加我们的婚礼"
            disabled={disabled}
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-700">封面图</span>
          <select
            data-testid="share-cover-select"
            className={FIELD_CLASS}
            value={cropTarget ? String(cropTarget.id) : picked ? String(picked.id) : ''}
            onChange={(e) => {
              const id = Number(e.target.value);
              const hit = library.find((it) => it.id === id);
              // 选「不使用」：直接清空，不弹裁切
              if (!hit) {
                patch({ imageUrl: '' });
                return;
              }
              // 选中图片：立刻弹裁切范围（跟邀请函模板「更换图片」一个节奏），
              // 确认了才落封面 —— 取消则保持原封面不变。
              void openCropper(hit);
            }}
            disabled={disabled || cropBusy}
          >
            <option value="">不使用（或已在下方手填）</option>
            {library.map((it) => (
              <option key={it.id} value={it.id}>
                {it.filename}
              </option>
            ))}
          </select>
          <span className="text-[11px] leading-4 text-gray-500">
            选中图片会<b>直接弹出裁切范围</b>；确认后后台自动裁成方形、压到 32KB
            以内并写回封面地址 —— 微信缩略图超限会直接不显示，而这在界面上跟没配图一模一样
          </span>
          {value.imageUrl && !picked ? (
            /*
              裁切产物不进媒体库（那是婚礼方挑照片的地方，塞一张 300×300 的小图只会碍事），
              所以当前封面在下拉里选不到 —— 不说明一句，看着就像「封面丢了」。
              下拉在这里的语义是「挑一张原图来裁」，不是「当前是哪张」。
            */
            <span
              data-testid="cover-outside-library"
              className="text-[11px] leading-4 text-gray-400"
            >
              当前封面是裁切生成的小图，不在媒体库里；上方下拉选的是「要裁哪张原图」
            </span>
          ) : null}
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-gray-700">封面图地址</span>
          <input
            className={FIELD_CLASS}
            value={value.imageUrl ?? ''}
            onChange={(e) => patch({ imageUrl: e.target.value })}
            placeholder="/image/raw/12"
            disabled={disabled}
          />
          <span className="text-[11px] leading-4 text-gray-500">
            微信要的是绝对地址；这里填相对直链即可，前端会按当前站点域名拼成绝对地址
          </span>
        </label>
      </div>

      {coverSrc ? (
        <div className="mt-3 flex items-center gap-3">
          {broken ? (
            <span
              data-cover-preview="broken"
              className="flex h-20 w-20 shrink-0 flex-col items-center justify-center rounded-md border border-dashed border-gray-300 bg-gray-50 px-1 text-center text-[10px] leading-3 text-gray-400"
            >
              <span aria-hidden="true">🖼️</span>
              封面图无法访问
            </span>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- 预览原字节，不走 Next 图片优化
            <img
              src={coverSrc}
              alt="封面图预览"
              data-cover-preview={broken ? 'broken' : 'ok'}
              className="h-20 w-20 rounded-md border border-gray-200 bg-gray-50 object-cover"
              onError={() => setBroken(true)}
            />
          )}
          <p className="text-xs text-gray-500">
            {broken
              ? '这个地址取不到图（可能是占位值或已失效），请从上方「封面图」下拉选一张媒体库图片'
              : '预览（微信里实际显示为正方形缩略图）'}
          </p>
        </div>
      ) : null}

      {cropNote ? (
        <p
          data-testid="share-crop-note"
          className={`mt-3 rounded border px-2 py-1.5 text-[11px] leading-tight ${
            cropNote.ok
              ? 'border-green-200 bg-green-50 text-green-700'
              : 'border-amber-200 bg-amber-50 text-amber-700'
          }`}
        >
          {cropNote.text}
        </p>
      ) : null}

      {/*
        裁切弹窗。与邀请函照片共用同一个裁切器：几何只有一份（cropRectOf），
        差别只在语义 —— 邀请函存「显示哪一块」，这里是拿选区去真裁一张新图，
        所以按钮与底部说明都换成了封面说法。
      */}
      {cropTarget ? (
        <PhotoCropper
          src={cropTarget.src}
          title={`封面：${cropTarget.filename}`}
          ratio={1}
          ratioLabel="1:1 方形（微信缩略图）"
          focal={defaultFocal()}
          hint={
            <>
              拖到想要的构图，点「用这个范围」之后<b>不用再做任何操作</b>：
              后台会自动裁成方形、压到 32KB 以内；原图不动，还在照片墙里。
              下面的结果提示会说明它是「已同步」还是「保存后生效」。
            </>
          }
          busy={cropBusy}
          onCancel={() => setCropTarget(null)}
          onConfirm={confirmCrop}
        />
      ) : null}
    </section>
  );
}
