/**
 * 公开配置消费层（PORT-IN-2，docs/06 §8、§11）。
 *
 * 邀请函不再硬编码文案/照片/音乐/坐标，统一从 GET /config/public 读取。
 * 这里提供：
 *   - DEFAULT_PUBLIC_CONFIG：与后端 yaml 默认值语义一致的前端兜底（等于「未配置」）
 *   - fetchPublicConfig()：拉取并深合并到兜底之上（数组整体替换，对象递归合并）
 *   - mediaUrl()：把后端相对地址（/media/raw/{id}、/image/raw/{id}）补成可直用地址
 *
 * 与服务端 SSR / 客户端一次性拉取两种用法都兼容；invite.photos 空缺时由调用方
 * 回落本地兜底素材（P4-04）。
 */

import { API_BASE_URL } from './config';
import { emptyChannels } from './cueChannels';
import type { PublicConfigDto, PublicInvite } from '@/types/models';

/** 后端统一响应体 */
interface ResEnvelope<T> {
  code: number;
  msg?: string;
  data?: T;
}

/**
 * 前端兜底配置：刻意与「后端什么都没配」时保持一致（brand 留空、坐标 0），
 * 邀请函的最终兜底文案由各组件内联的默认值负责（等价主仓库页面里写死的文案）。
 */
export const DEFAULT_PUBLIC_CONFIG: PublicConfigDto = {
  activityCode: 'timePrize',
  brand: {
    groom: '',
    bride: '',
    weddingDate: '',
    dateShort: '',
    place: '',
    address: '',
    contact: '',
    title: '婚礼邀请函',
  },
  map: { ak: '', longitude: 0, latitude: 0, zoom: 15, placeName: '' },
  share: { link: '', title: '', desc: '', imageUrl: '' },
  features: { sendBullet: true },
  invite: {
    layout: 'classic',
    photos: [],
    musicUrl: '',
    musicName: '',
    musicEnabled: true,
    videoUrl: '',
    copy: {},
    rsvpEnabled: true,
    commentsEnabled: true,
    photoFocal: {},
  },
  screen: {
    template: 'full',
    effect: 'fade',
    intervalSeconds: 5,
    transitionMs: 1000,
    fit: 'auto',
    mask: 'blur',
    maskOpacity: 60,
    maskColor: '#101018',
    background: 'stars',
    backgroundColor: '#000000',
    musicUrl: '',
    musicName: '',
    musicEnabled: false,
    musicVolume: 60,
    musicMode: 'sequence',
    masterMute: false,
    musicMute: false,
    musicPlaylist: [],
    videoVolume: 80,
    videoMode: 'full',
    videoLoopMode: 'one',
    videoAutoPause: true,
    videoPhotoYield: true,
    videoPauseRestore: true,
    videoPhotoPauseRestore: true,
    videoPauseEffect: true,
    passwordRequired: false,
    announcePosition: 'bottom',
  },
  cue: {
    list: [],
    ceremony: { silenceBullet: true, channels: emptyChannels() },
  },
  mini: {
    activity: {
      title: '开奖倒计时',
      joinText: '点击送祝福 参与抽奖',
      joinedText: '已参与，等待开奖',
      winText: '恭喜你，已中奖！',
      loseText: '未中奖，谢谢参与~',
      accent: '#f2786d',
      bgImage: '',
      showPrizeList: true,
    },
    bullet: {
      placeholder: '新婚快乐~',
      sendText: '立即发送',
      emptyText: '赶快发送祝福吧~',
      offText: '弹幕已关闭，请稍后再来~',
      accent: '#f2786d',
      showSwiper: true,
    },
  },
  wechatEnabled: false,
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 深合并：数组整体替换、对象递归合并（docs/06 风险 #4 定案） */
function deepMerge<T>(base: T, patch: unknown): T {
  if (!isPlainObject(patch)) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(patch)) {
    const current = out[key];
    if (isPlainObject(value) && isPlainObject(current)) {
      out[key] = deepMerge(current, value);
    } else if (value !== undefined) {
      out[key] = value;
    }
  }
  return out as T;
}

/**
 * 统一的公开配置兜底合并（容错优先，docs/06 §8）。
 *
 * **SSR 与客户端两条路径必须都经过这里**，否则「后端返回不完整配置」时两条路径
 * 行为不一致：客户端会补齐 `invite`/`brand`/`screen` 等顶层键，而 SSR 直接透传
 * 缺失键 → 消费点解引用 `undefined.xxx` 直接 500。
 *
 * 入参允许为 `null`/`undefined`/非对象：此时原样返回 DEFAULT（等价「后端什么都没配」）。
 */
export function normalizePublicConfig(data?: unknown): PublicConfigDto {
  return deepMerge(DEFAULT_PUBLIC_CONFIG, data);
}

/** 拉取公开配置；失败时返回兜底（保证邀请函始终可展示） */
export async function fetchPublicConfig(): Promise<PublicConfigDto> {
  try {
    const res = await fetch(`${API_BASE_URL}/config/public`, {
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) return DEFAULT_PUBLIC_CONFIG;
    const body = (await res.json()) as ResEnvelope<PublicConfigDto>;
    if (body && body.code === 200) {
      // 与 SSR 路径共用同一套兜底合并（normalizePublicConfig）
      return normalizePublicConfig(body.data);
    }
  } catch {
    // 后端未起 / 跨域失败：用兜底，页面照常展示
  }
  return DEFAULT_PUBLIC_CONFIG;
}

/** 把后端站内相对地址补成可直接引用的地址（外链 / data: 原样返回） */
export function mediaUrl(url?: string | null): string {
  if (!url) return '';
  if (/^(https?:)?\/\//i.test(url) || url.startsWith('data:')) return url;
  return `${API_BASE_URL.replace(/\/+$/, '')}${url}`;
}

/** 从 invite 配置里取出可用照片地址列表（过滤空项，并按需补全后端域名） */
export function invitePhotoUrls(invite: PublicInvite | undefined): string[] {
  const list = invite?.photos ?? [];
  return list
    .filter((photo) => photo && photo.url)
    .map((photo) => mediaUrl(photo.url));
}

/**
 * 第 N 槽位的照片地址：有配置就按槽位循环取（与 invite-runtime.js 的槽位规则一致），
 * 没有配置就回落到调用方给的本地兜底素材（P4-04：0 张照片不空白）。
 */
export function photoUrlForSlot(slot: number, photos: string[], fallback: string): string {
  if (!photos.length) return fallback;
  const index = (Math.max(1, slot) - 1) % photos.length;
  return photos[index];
}

/** 把姓名拆成「陈 林」这样的字间隔（经典布局的排版习惯） */
export function spacedName(name: string): string {
  return name.trim().split('').join(' ');
}
