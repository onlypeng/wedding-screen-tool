'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { DEFAULT_PUBLIC_CONFIG, invitePhotoUrls, mediaUrl, photoUrlForSlot } from '@/lib/publicConfig';
import type { PublicConfigDto } from '@/types/models';

/**
 * 邀请函配置上下文（PORT-IN-2）。
 *
 * 经典布局的 7 个 Section 通过 useInviteConfig() 读取 brand/invite/map，
 * 从而把原本写死的文案与照片地址改为配置驱动（视觉与时间轴不动）。
 */
const InviteConfigContext = createContext<PublicConfigDto>(DEFAULT_PUBLIC_CONFIG);

/**
 * 编辑态「草稿照片」上下文（`?__edit=1&__draft=[{"n":槽位,"url":…}]`）。
 *
 * <p>管理台每改一张照片就重载预览 iframe，把**未保存**的槽位带过来。静态模板的
 * `invite-runtime.js` 一直在读这个参数，classic（React 版）此前没读 ⇒
 * 「照片选好了，右边预览还是旧图」，看起来就像「这个主题的图片不显示」。
 *
 * <p>`null` = 非编辑态（正常访客），此时完全走已保存配置。
 */
interface InviteDraft {
  /** 槽位号 → 图片地址（管理台明确指定的那张） */
  bySlot: Map<number, string>;
  /** 已填槽位按序排列：未指定槽位按它循环兜底（与静态模板规则一致） */
  list: string[];
}

const InviteDraftContext = createContext<InviteDraft | null>(null);

/** 解析 URL 里的草稿参数；非编辑态 / 解析失败一律返回 null */
function readDraftFromUrl(): InviteDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('__edit') !== '1') return null;
    if (!params.has('__draft')) return null;
    const raw: unknown = JSON.parse(params.get('__draft') || '[]');
    if (!Array.isArray(raw)) return null;
    const bySlot = new Map<number, string>();
    const list: string[] = [];
    for (const item of raw) {
      const entry = item as { n?: unknown; url?: unknown };
      const url = typeof entry?.url === 'string' ? mediaUrl(entry.url) : '';
      if (!url) continue;
      const n = Number(entry?.n);
      if (Number.isFinite(n) && n > 0) bySlot.set(n, url);
      list.push(url);
    }
    return { bySlot, list };
  } catch {
    return null;
  }
}

interface InviteConfigProviderProps {
  config: PublicConfigDto;
  children: React.ReactNode;
}

export function InviteConfigProvider({ config, children }: InviteConfigProviderProps) {
  /*
   * 草稿在**挂载后**才读：SSR 没有 location.search，若渲染期直接读会让服务端/客户端
   * 产出不同的背景图（水合不修正属性 ⇒ 预览停在旧图）。挂载后再切换成草稿，
   * 是一次正常的 state 更新，React 会真的改样式。
   */
  const [draft, setDraft] = useState<InviteDraft | null>(null);
  useEffect(() => {
    setDraft(readDraftFromUrl());
  }, []);

  return (
    <InviteConfigContext.Provider value={config}>
      <InviteDraftContext.Provider value={draft}>{children}</InviteDraftContext.Provider>
    </InviteConfigContext.Provider>
  );
}

/** 读取当前邀请函配置 */
export function useInviteConfig(): PublicConfigDto {
  return useContext(InviteConfigContext);
}

/**
 * 第 N 槽照片地址（优先级：编辑态草稿 → 已保存配置按槽位循环 → 调用方兜底素材）。
 *
 * <p>规则与静态模板的 `invite-runtime.js#urlForSlot` 对齐，这样管理台里 classic 的预览
 * 与另外 8 套模板表现一致：改一张照片就能立刻在预览里看到。
 */
export function useSlotPhoto(): (slot: number, fallback: string) => string {
  const config = useInviteConfig();
  const draft = useContext(InviteDraftContext);
  const photos = useMemo(() => invitePhotoUrls(config.invite), [config.invite]);
  return useCallback(
    (slot: number, fallback: string) => {
      if (draft) {
        const exact = draft.bySlot.get(slot);
        if (exact) return exact;
        // 编辑态但该槽位没指定：用「已填槽位」循环兜底（与静态模板一致）
        if (draft.list.length) {
          return draft.list[(Math.max(1, slot) - 1) % draft.list.length];
        }
        // 管理台明确传了空草稿 ⇒ 就是要空
        return '';
      }
      return photoUrlForSlot(slot, photos, fallback);
    },
    [draft, photos],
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
