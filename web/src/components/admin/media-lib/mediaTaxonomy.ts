'use client';

import { useEffect, useState } from 'react';

/**
 * 标签 / 分组的**本机词表**。
 *
 * <p>为什么需要它：媒体库的数据模型里（docs/11 §1.1 D5）标签与分组都是**自由文本**，
 * 直接挂在每行上，没有注册表 —— 好处是不用建表、改名就是批量替换；代价是
 * 「新建一个还没挂到任何文件上的标签」无处存放，下拉列表里也就看不到它。
 *
 * <p>于是加一层**补充候选**：新建的名称先落到本机词表，选择列表 = 数据派生池 ∪ 词表。
 * 它不是数据真源（真源永远是文件上的 `group_name` / `tags`）：
 * <ul>
 *   <li>改名 / 删除会**同时**改文件和词表，两边不会各说各话；</li>
 *   <li>词表按浏览器存（`localStorage`），换台电脑打开管理台只是少掉「还没被用过的名字」，
 *       已被使用的标签/分组照旧从数据里派生出来；</li>
 *   <li>词表条目显示使用条数为 0，可以随时删掉。</li>
 * </ul>
 */

/** 词表的两类条目（与数据派生池同构） */
export type TaxonomyKind = 'tag' | 'group';

export interface MediaVocab {
  groups: string[];
  tags: string[];
}

/** 空词表常量：引用稳定，避免每次渲染都造新对象触发 effect 重跑 */
export const EMPTY_VOCAB: MediaVocab = { groups: [], tags: [] };

const STORAGE_KEY = 'wedding.media.taxonomy.v1';

/** 进程内缓存：同一页面的多处选择器共用一份，避免反复读 localStorage */
let cache: MediaVocab | null = null;
const listeners = new Set<() => void>();

/** 去掉空串 / 首尾空白，去重并按中文排序 */
function normalize(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const name = String(raw ?? '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out.sort((a, b) => a.localeCompare(b, 'zh-Hans-CN'));
}

function read(): MediaVocab {
  if (typeof window === 'undefined') return EMPTY_VOCAB;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY_VOCAB;
    const parsed = JSON.parse(raw) as Partial<MediaVocab>;
    return { groups: normalize(parsed.groups), tags: normalize(parsed.tags) };
  } catch {
    // 损坏 / 隐私模式下不可读：退回空词表（功能不受影响，只是少几个候选）
    return EMPTY_VOCAB;
  }
}

function write(next: MediaVocab) {
  cache = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // 配额满 / 隐私模式：内存里仍然生效，只是这次不落盘
    }
  }
  listeners.forEach((fn) => fn());
}

/** 当前词表快照（引用稳定：内容不变时返回同一个对象） */
export function vocabSnapshot(): MediaVocab {
  if (!cache) cache = read();
  return cache;
}

/** 订阅词表变化（返回退订函数） */
export function subscribeVocab(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** 新建一个名称；已存在时返回 false（大小写不敏感，避免「Vip / VIP」两条） */
export function addTerm(kind: TaxonomyKind, name: string): boolean {
  const term = name.trim();
  if (!term) return false;
  const cur = vocabSnapshot();
  const list = kind === 'group' ? cur.groups : cur.tags;
  if (list.some((item) => item.toLowerCase() === term.toLowerCase())) return false;
  write(
    kind === 'group'
      ? { ...cur, groups: normalize([...cur.groups, term]) }
      : { ...cur, tags: normalize([...cur.tags, term]) },
  );
  return true;
}

/** 改名（`to` 已存在时视为合并，合并后只留一条） */
export function renameTerm(kind: TaxonomyKind, from: string, to: string): void {
  const src = from.trim();
  const dst = to.trim();
  if (!src || !dst || src === dst) return;
  const cur = vocabSnapshot();
  const list = kind === 'group' ? cur.groups : cur.tags;
  const next = normalize(list.map((item) => (item === src ? dst : item)));
  write(kind === 'group' ? { ...cur, groups: next } : { ...cur, tags: next });
}

/** 从词表删除（文件上的值由调用方另行清理） */
export function removeTerm(kind: TaxonomyKind, name: string): void {
  const term = name.trim();
  if (!term) return;
  const cur = vocabSnapshot();
  const list = kind === 'group' ? cur.groups : cur.tags;
  const next = list.filter((item) => item !== term);
  if (next.length === list.length) return;
  write(kind === 'group' ? { ...cur, groups: next } : { ...cur, tags: next });
}

/**
 * 在组件里读词表（自动跟随新建 / 改名 / 删除刷新）。
 *
 * <p>初值刻意给空词表、在 effect 里再读：`localStorage` 在服务端不存在，
 * 直接用它做 `useState` 初值会让 SSR 与首帧不一致（水合告警）。
 */
export function useMediaVocab(): MediaVocab {
  const [vocab, setVocab] = useState<MediaVocab>(EMPTY_VOCAB);
  useEffect(() => {
    setVocab(vocabSnapshot());
    return subscribeVocab(() => setVocab(vocabSnapshot()));
  }, []);
  return vocab;
}
