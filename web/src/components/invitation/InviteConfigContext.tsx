'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { DEFAULT_PUBLIC_CONFIG, invitePhotoUrls, photoUrlForSlot } from '@/lib/publicConfig';
import type { PublicConfigDto } from '@/types/models';

/**
 * 邀请函配置上下文（PORT-IN-2）。
 *
 * 经典布局的 7 个 Section 通过 useInviteConfig() 读取 brand/invite/map，
 * 从而把原本写死的文案与照片地址改为配置驱动（视觉与时间轴不动）。
 */
const InviteConfigContext = createContext<PublicConfigDto>(DEFAULT_PUBLIC_CONFIG);

interface InviteConfigProviderProps {
  config: PublicConfigDto;
  children: React.ReactNode;
}

export function InviteConfigProvider({ config, children }: InviteConfigProviderProps) {
  return <InviteConfigContext.Provider value={config}>{children}</InviteConfigContext.Provider>;
}

/** 读取当前邀请函配置 */
export function useInviteConfig(): PublicConfigDto {
  return useContext(InviteConfigContext);
}

/**
 * 第 N 槽照片地址：配置了照片就按槽位循环取（与 invite-runtime.js 一致），
 * 否则回落到调用方给的本地兜底素材（P4-04）。
 */
export function useSlotPhoto(): (slot: number, fallback: string) => string {
  const config = useInviteConfig();
  const photos = useMemo(() => invitePhotoUrls(config.invite), [config.invite]);
  return useCallback(
    (slot: number, fallback: string) => photoUrlForSlot(slot, photos, fallback),
    [photos],
  );
}

/**
 * 阳历婚期 → 农历文本（P4-03：只填阳历，农历自动换算）。
 * 依赖解析期同步加载的 lunar.js；未配置婚期或脚本未就绪时返回空串，
 * 由调用方回落到页面里的手写农历文案。
 */
export function useLunarText(weddingDate: string): string {
  const [text, setText] = useState('');
  useEffect(() => {
    const lunar = typeof window === 'undefined' ? undefined : window.__LUNAR__;
    if (!weddingDate || !lunar) {
      setText('');
      return;
    }
    const matched = String(weddingDate).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
    if (!matched) {
      setText('');
      return;
    }
    const date = new Date(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3]));
    if (Number.isNaN(date.getTime())) {
      setText('');
      return;
    }
    setText(lunar.fromSolar(date) ?? '');
  }, [weddingDate]);
  return text;
}
