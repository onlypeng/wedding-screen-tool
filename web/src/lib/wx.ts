/** 微信 JS-SDK（jweixin-1.6.0）动态加载 + config + 分享四要素 */

import type { H5Config } from '@/types/models';

const JWEIXIN_SRC = 'https://res.wx.qq.com/open/js/jweixin-1.6.0.js';

interface WxSharePayload {
  title: string;
  desc?: string;
  link: string;
  imgUrl: string;
  success?: () => void;
}

interface WxApi {
  config(config: {
    debug: boolean;
    appId: string;
    timestamp: string;
    nonceStr: string;
    signature: string;
    jsApiList: string[];
  }): void;
  ready(callback: () => void): void;
  error(callback: (error: unknown) => void): void;
  updateAppMessageShareData(payload: WxSharePayload): void;
  updateTimelineShareData(payload: WxSharePayload): void;
}

declare global {
  interface Window {
    wx?: WxApi;
  }
}

let scriptPromise: Promise<WxApi> | null = null;

/**
 * 动态注入 jweixin-1.6.0.js（幂等）。返回 window.wx。
 */
export function loadJweixin(): Promise<WxApi> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('jweixin 仅在浏览器环境可用'));
  }
  if (window.wx) return Promise.resolve(window.wx);
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise<WxApi>((resolve, reject) => {
    const resolveWx = () => {
      if (window.wx) resolve(window.wx);
      else reject(new Error('jweixin 加载后未暴露 wx'));
    };
    const fail = () => {
      scriptPromise = null;
      reject(new Error('jweixin 加载失败'));
    };

    const existing = document.querySelector<HTMLScriptElement>(`script[src="${JWEIXIN_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', resolveWx);
      existing.addEventListener('error', fail);
      return;
    }

    const script = document.createElement('script');
    script.src = JWEIXIN_SRC;
    script.async = true;
    script.addEventListener('load', resolveWx);
    script.addEventListener('error', fail);
    document.head.appendChild(script);
  });

  return scriptPromise;
}

/**
 * 用后端返回的签名配置 wx，并注册朋友圈/朋友分享四要素。
 *
 * @param config GET /wxconfig/getH5Config 的 data
 */
export async function setupShare(config: H5Config): Promise<void> {
  const wx = await loadJweixin();
  wx.config({
    debug: false,
    appId: config.appid,
    timestamp: config.timestamp,
    nonceStr: config.nonceStr,
    signature: config.signature,
    jsApiList: ['updateAppMessageShareData', 'updateTimelineShareData'],
  });

  wx.ready(() => {
    // 空值回退（P4-07）：标题落到页面标题，链接落到当前地址（去 hash）
    const fallbackLink =
      typeof window !== 'undefined' ? window.location.href.split('#')[0] : config.link;
    const payload: WxSharePayload = {
      title: config.title || (typeof document !== 'undefined' ? document.title : '婚礼邀请函'),
      desc: config.desc || '',
      link: config.link || fallbackLink,
      imgUrl: config.imgUrl || '',
    };
    wx.updateAppMessageShareData(payload);
    wx.updateTimelineShareData({
      title: payload.title,
      link: payload.link,
      imgUrl: payload.imgUrl,
    });
  });
}
