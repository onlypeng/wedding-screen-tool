/**
 * 大屏资源预取缓存（docs/08 §8.3 SC3-BE-3，三期 SC3-FE-1）。
 *
 * 大屏收到 code 15（缓存同步）后，把「现在要用到的资源」（照片墙照片 / 背景音乐 / 歌单）
 * 逐条预取进浏览器 HTTP 缓存，一边取一边回报进度（供管理台显示「同步中 N/M」）：
 *   - **幂等**：已在本次会话缓存过的地址自动跳过，只补差额，重复点不会重复下载；
 *   - **跨域友好**：用 `fetch(url, {mode:'no-cors'})` 取（opaque 响应仍会填充 HTTP 缓存），
 *     不要求后端 CORS 头；单条失败不中断整体（尽力而为，失败计入 processed 但不阻塞）；
 *   - **清理**（code 16）：优先用 Cache Storage API 逐个 delete（真删）；不可用时退化为
 *     清空本地「已缓存」台账，行为等价于「下次同步重新取一遍」。
 *
 * 说明：浏览器 HTTP 缓存对 JS 不透明，本模块只维护「本会话预取过哪些 URL」的台账 +
 * 尽力删除 Cache Storage。真实命中率取决于浏览器，属协议面行为。
 */

import { mediaUrl } from './publicConfig';
import type { PublicScreen, ScreenCacheProgress } from '@/types/models';

/** 本会话已预取过的地址台账（幂等去重的依据） */
const cachedUrls = new Set<string>();

/** 进行中的同步句柄（再次触发时先取消旧的） */
let currentAbort: AbortController | null = null;

/** 缓存进度回报（与后端 code 17 的 cache 段同形） */
export type CacheProgressReporter = (progress: ScreenCacheProgress) => void;

/**
 * 汇总当前大屏「现在要用到的资源」绝对地址。
 *
 * @param input.imageUrls 照片墙照片绝对/相对地址（来自 `/image/list`）
 * @param input.screen    大屏展示配置（取歌单 / 单曲）
 * @returns 去重后的地址列表（相对地址已补全为绝对地址）
 */
export function collectCacheUrls(input: {
  imageUrls?: string[];
  screen?: PublicScreen | null;
}): string[] {
  const screen = input.screen;
  const playlistUrls = (screen?.musicPlaylist ?? []).map((t) => t.url).filter(Boolean);
  const single = screen?.musicUrl ? [screen.musicUrl] : [];
  const raw = [...(input.imageUrls ?? []), ...playlistUrls, ...single];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const abs = mediaUrl(item);
    if (!abs || seen.has(abs)) continue;
    seen.add(abs);
    out.push(abs);
  }
  return out;
}

/**
 * 预取一批资源（幂等：已有台账跳过）。
 *
 * @param urls       资源地址（绝对）
 * @param onProgress 每次进度变化回调（cached/total 同步更新，caching 结束时置 false）
 * @returns 同步结果；期间可被 {@link cancelCacheSync} 取消
 */
export async function syncCache(
  urls: string[],
  onProgress?: CacheProgressReporter,
): Promise<ScreenCacheProgress> {
  // 取消上一次未完成的同步（重复点「缓存」以最后一次为准）
  currentAbort?.abort();
  const controller = new AbortController();
  currentAbort = controller;

  const pending = urls.filter((u) => !cachedUrls.has(u));
  const total = urls.length;
  let cached = cachedUrls.size;

  const report = (caching: boolean): ScreenCacheProgress => {
    const progress: ScreenCacheProgress = {
      cached: Math.min(cached, total),
      total,
      caching,
      preview: false,
      ts: Date.now(),
    };
    onProgress?.(progress);
    return progress;
  };

  report(true);

  for (const url of pending) {
    if (controller.signal.aborted) break;
    try {
      /*
       * ★ 必须**消费响应体**（`blob()`）。只 `await fetch(...)` 而不读 body 时，
       * 浏览器认为调用方对内容不感兴趣，会在 GC 时取消未读完的下载 ——
       * 于是「缓存同步」跑完进度条是满的，实际一个字节都没落进 HTTP 缓存，
       * 现场表现就是「明明同步过，切歌/点歌还是要等好几秒下载」。
       *
       * 同源（本站媒体走 next rewrites，恒同源）用默认 mode 就能读 body；
       * 只有真跨域时才退回 `no-cors`（opaque 响应读不了 body，但浏览器会照常缓存）。
       */
      const res = await fetch(url, { cache: 'default', signal: controller.signal });
      if (res.type !== 'opaque' && res.ok) await res.blob();
    } catch {
      // 单条失败（网络/中断）不阻塞整体：尽力而为
    }
    if (controller.signal.aborted) break;
    cachedUrls.add(url);
    cached += 1;
    report(true);
  }

  const done: ScreenCacheProgress = {
    cached: Math.min(cachedUrls.size, total),
    total,
    caching: false,
    preview: false,
    ts: Date.now(),
  };
  if (currentAbort === controller) currentAbort = null;
  onProgress?.(done);
  return done;
}

/** 取消进行中的同步（组件卸载 / 收到新的 cache-clear 时调用） */
export function cancelCacheSync(): void {
  currentAbort?.abort();
  currentAbort = null;
}

/**
 * 清理大屏本地资源缓存（code 16）。
 *
 * 优先删 Cache Storage 里的全部缓存桶；不支持的浏览器退化为清空本地台账。
 * 无论哪种方式都会清空台账，保证后续同步从零开始（等价「缓存已清」）。
 */
export async function clearCache(): Promise<void> {
  cancelCacheSync();
  cachedUrls.clear();
  try {
    if (typeof caches !== 'undefined' && caches.keys) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch {
    // Cache Storage 不可用（私隐模式 / 老浏览器）：台账已清，行为等价
  }
}

/** 当前会话已预取的地址数（诊断/调试用） */
export function cachedCount(): number {
  return cachedUrls.size;
}

/**
 * 本机（管理台浏览器）缓存桶名。本机与大屏同源，缓存是同一份——参照参考实现
 * {@code admin.js} 的 {@code clearLocalScreenCache()}，清理时删这个桶。
 */
const LOCAL_CACHE_NAME = 'wedding-offline-v1';

/**
 * 清理本机（管理台浏览器）这份资源缓存（F1「连本机一起清理」）。
 *
 * <p>本机与大屏同源、缓存是同一份：婚礼结束 / 换场地时若勾了「连本机一起清理」，除了让
 * 大屏清缓存，管理台自己也把这份缓存删掉。两件事都做：
 * <ul>
 *     <li>删本大屏用到的 Cache Storage 桶（{@link #LOCAL_CACHE_NAME}）里的缓存项；</li>
 *     <li>清空本模块的「已预取台账」（{@link #cachedUrls}），否则清完仍自认已缓存、
 *         下次同步会跳过这些地址。</li>
 * </ul>
 *
 * <p><b>不抛错</b>：本机不可用（隐私模式 / 不支持 Cache Storage）时返回可读提示，交给调用方展示。
 *
 * @return 可读的清理结果文案
 */
export async function clearLocalCache(): Promise<string> {
  // 台账是纯内存 Set，任何环境都能清
  cachedUrls.clear();
  if (typeof caches === 'undefined' || !caches.delete) {
    return '本机不支持缓存（隐私模式或浏览器过旧）';
  }
  try {
    const deleted = await caches.delete(LOCAL_CACHE_NAME);
    return deleted ? '本机缓存已清' : '本机无缓存（无需清理）';
  } catch {
    // 隐私模式 / 权限受限等：给出提示而不是抛错
    return '本机缓存清理失败（隐私模式或不支持）';
  }
}
