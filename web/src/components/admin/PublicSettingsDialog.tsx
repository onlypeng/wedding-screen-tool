'use client';

/**
 * 「公共设置」弹层：装那些**不属于任何邀请函模板**、却又必须能改的全站配置。
 *
 * <p><b>为什么要有它</b>：微信分享卡片和地图凭证原先都夹在邀请函编辑区里
 * （一个挂在编辑器底部，一个占着「地图」tab 的第一组）。它们都是全站唯一一份 ——
 * 换模板不带走、也不必每个模板各填一遍 —— 却摆在「编辑这个模板」的动线上，
 * 既挤占编辑区，又让人误以为「换个模板要重新配一次」。现在统一收进这里，
 * 编辑区剩下的就全是本场婚礼的内容。
 *
 * <p><b>改动仍然是同一份草稿</b>：这里改的是 {@code draft.share} / {@code draft.map}，
 * 和编辑区共用一次「保存并刷新预览」—— 不新增第二套保存逻辑，也就不会出现
 * 「这边存了那边没存」。
 *
 * <p>底部给「保存并关闭」而不只是关闭：弹层里改完还要记得回页头点保存太容易忘，
 * 而它调的就是页头那个保存，没有第二套实现。
 */

import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import AccessCodeCard from './AccessCodeCard';
import MapCredentialsCard from './MapCredentialsCard';
import ShareCard from './ShareCard';
import type { ShowToast } from './useToast';
import type { MapProvider } from '@/lib/geo';
import type { ImageMetaDto, PublicMap, PublicShare } from '@/types/models';

interface PublicSettingsDialogProps {
  share: PublicShare;
  map: PublicMap;
  /** 是否已设访问口令（由公开配置的 accessCodeHash 推得；明文永不回前端） */
  accessCodeSet: boolean;
  showToast: ShowToast;
  /** 当前地图服务商（已归一化） */
  provider: MapProvider;
  library: ImageMetaDto[];
  disabled?: boolean;
  onShareChange: (next: PublicShare) => void;
  onMapPatch: (patch: Partial<PublicMap>) => void;
  onProviderChange: (next: MapProvider) => void;
  /** 保存并关闭（页头那个保存） */
  onSave: () => void;
  onClose: () => void;
  /**
   * 内部嵌着更靠前的弹层（如分享卡片的裁切器）时为 true：本层的
   * Esc / 点遮罩 / 关闭 / 取消全部屏蔽。
   *
   * <p><b>为什么</b>：Esc 是「窗口级」监听，弹层与裁切器各有一个 ——
   * 不屏蔽的话一下 Esc 关两层，而裁切结果（服务端真裁 + 配置可能已改指）
   * 还会照常落进草稿，表现为「UI 全关了，改动却静默发生了」。
   * 由 ShareCard 通过 {@link onBlockCloseChange} 上报。
   */
  blockClose?: boolean;
  onBlockCloseChange?: (open: boolean) => void;
}

export default function PublicSettingsDialog({
  share,
  map,
  accessCodeSet,
  showToast,
  provider,
  library,
  disabled,
  onShareChange,
  onMapPatch,
  onProviderChange,
  onSave,
  onClose,
  blockClose,
  onBlockCloseChange,
}: PublicSettingsDialogProps) {
  // Esc 关闭（与 ConfirmDialog 一致）；里层弹层开着时让给它，别一下关两层
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !blockClose) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, blockClose]);

  /*
    走 portal 到 body：管理台有些容器带 transform / filter / contain
    （例如早先大屏控制台的 ConsoleFitScale 等比缩放容器），
    它们会成为 position:fixed 的包含块，弹层会被困在卡片里而不是铺满视口。
  */
  return createPortal(
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4"
      onClick={() => {
        // 里层弹层开着时点遮罩不关本层（关闭路径统一由 blockClose 把门）
        if (!blockClose) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="公共设置"
      data-testid="public-settings-backdrop"
    >
      <div
        data-testid="public-settings-dialog"
        className="max-h-[88vh] w-full max-w-3xl overflow-auto rounded-lg bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-gray-900">公共设置</h3>
            <p className="mt-0.5 text-xs text-gray-500">
              全站共用的配置，<b>不随邀请函模板切换</b> —— 改一次，所有模板与小程序都用同一份
            </p>
          </div>
          <button
            type="button"
            data-testid="public-settings-close"
            onClick={onClose}
            disabled={blockClose}
            className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100 disabled:cursor-not-allowed disabled:text-gray-400"
          >
            关闭
          </button>
        </div>

        <div className="flex flex-col gap-4">
          <ShareCard
            value={share}
            onChange={onShareChange}
            library={library}
            disabled={disabled}
            onNestedOpenChange={onBlockCloseChange}
          />
          <MapCredentialsCard
            map={map}
            provider={provider}
            onPatch={onMapPatch}
            onProviderChange={onProviderChange}
            disabled={disabled}
          />
          <AccessCodeCard codeSet={accessCodeSet} disabled={disabled} showToast={showToast} />
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <span className="mr-auto text-[11px] text-gray-400">
            改动会进同一份草稿，随页头的「保存并刷新预览」一起生效
          </span>
          <button
            type="button"
            onClick={onClose}
            disabled={disabled || blockClose}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:text-gray-400"
          >
            取消
          </button>
          <button
            type="button"
            data-testid="public-settings-save"
            onClick={onSave}
            disabled={disabled || blockClose}
            className="rounded-md bg-rose-600 px-3 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {disabled ? '保存中…' : '保存并关闭'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
