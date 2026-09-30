'use client';

import { useEffect } from 'react';
import { api } from '@/lib/request';
import { setupShare } from '@/lib/wx';
import { useInviteConfig } from './InviteConfigContext';

/**
 * 微信分享：动态注入 jweixin-1.6.0.js，用 getH5Config 的签名完成 wx.config，
 * 并在 wx.ready 后注册朋友圈/朋友分享四要素（title/desc/imgUrl/link）。
 *
 * P4-07：/wxconfig/getH5Config 已由后端把 share 段三层配置合并下发；此处再对
 * 空值做一次回退（回落到公开配置 share.*），确保后端某项为空时卡片仍有文案。
 * 无 UI（渲染 null）。非微信环境或签名失败时静默降级。
 */
export default function WxShare() {
  const config = useInviteConfig();
  const share = config.share;

  useEffect(() => {
    const url = window.location.href.split('#')[0];

    let cancelled = false;
    api
      .getH5Config(url)
      .then((res) => {
        if (cancelled) return;
        if (res.code !== 200 || !res.data) return;
        const data = res.data;
        return setupShare({
          ...data,
          // 后端合并结果为空时回退到公开配置（再空则 setupShare 内部兜底）
          title: data.title || share.title,
          desc: data.desc || share.desc,
          link: data.link || share.link,
          imgUrl: data.imgUrl || share.imageUrl,
        });
      })
      .catch(() => {
        // 非微信环境 / 签名失败：忽略
      });

    return () => {
      cancelled = true;
    };
  }, [share.title, share.desc, share.link, share.imageUrl]);

  return null;
}
