'use client';

import { useEffect, useState } from 'react';
import { DEFAULT_PUBLIC_CONFIG, fetchPublicConfig } from '@/lib/publicConfig';
import type { PublicConfigDto } from '@/types/models';
import AccessGate from './AccessGate';
import { InviteConfigProvider } from './InviteConfigContext';
import InvitationPager from './InvitationPager';
import MusicPlayer from './MusicPlayer';
import WxShare from './WxShare';

interface InvitationClientProps {
  /** 服务端已拉取到的公开配置：SSR 即按真实配置渲染（无闪烁） */
  initialConfig?: PublicConfigDto;
}

/**
 * 经典布局（classic）客户端根组件（PORT-IN-2）。
 *
 * 组件树见 docs/06 §7：MusicPlayer + WxShare + InvitationPager(Section0..6)；
 * 全部改为从配置上下文读取文案/照片/音乐（时间轴与动画保持不变）。
 */
export default function InvitationClient({ initialConfig }: InvitationClientProps) {
  const [config, setConfig] = useState<PublicConfigDto>(initialConfig ?? DEFAULT_PUBLIC_CONFIG);

  useEffect(() => {
    let alive = true;
    // 配置不缓存（后端 no-cache），进入页面再对齐一次，保证管理台改动即时生效
    fetchPublicConfig().then((next) => {
      if (alive) setConfig(next);
    });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <InviteConfigProvider config={config}>
      <MusicPlayer />
      <WxShare />
      {/* 私密锁：配了访问口令时，未解锁的访客看到口令屏而不是请柬（见 AccessGate） */}
      <AccessGate>
        <InvitationPager />
      </AccessGate>
    </InviteConfigProvider>
  );
}
