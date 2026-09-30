/**
 * 统一媒体库 · 前端类型（docs/11 §3.2 / §3.4）。
 *
 * 把「音乐 / 图片 / 视频」三类资源归一为同一行视图 {@link MediaRow}，
 * 让三个子 Tab 与挑选弹窗共用同一套筛选/池/选择内核，杜绝逻辑漂移。
 *
 * 唯一真源是后端两张表：
 * - 音乐、视频 → `media` 表（走 `/media/list`）；
 * - 图片 → `image` 表（走 `/admin/api/image/list`）。
 * 二者元信息列同名同义（`group_name`/`tags`/`screen_enabled`）。
 */

/** 三个子 Tab 的类别。audio/video 走 media，image 走 image（严格分离，不混排）。 */
export type MediaKind = 'audio' | 'image' | 'video';

/**
 * 统一行视图：把 `MediaMetaDto` / `ImageMetaDto` 归一给同一套内核。
 *
 * | 字段 | audio | image | video |
 * | --- | --- | --- | --- |
 * | displayName | name‖filename | filename | name‖filename |
 * | meta | durationMs | fileSize | durationMs |
 */
export interface MediaRow {
  id: number;
  kind: MediaKind;
  /** 列表主标题：audio/video = name 或 filename；image = filename */
  displayName: string;
  /** 原始文件名（副标题 / 下载兜底名） */
  filename: string;
  /** 分组（单选归属），空串 = 未分组 */
  groupName: string;
  /** 标签（已 split / trim / 去重） */
  tags: string[];
  /** 是否加入大屏（图片=照片墙轮播；音视频=大屏专用库） */
  screenEnabled: boolean;
  /** 直链（相对路径；渲染时拼 API_BASE_URL） */
  url: string;
  /** 卡片副信息：audio/video = 时长毫秒；image = 文件字节数（未知为 null） */
  meta: number | null;
}

/** 单个子 Tab 的筛选条件（三 Tab 各存一份，互不干扰，docs/11 §3.4） */
export interface MediaFilters {
  /** 关键词：匹配 displayName/filename/groupName/tags，不区分大小写 */
  keyword: string;
  /** 分组单选：'' = 全部 */
  group: string;
  /** 标签多选：需**同时命中**（AND） */
  tags: string[];
}

/** 空筛选常量（引用的稳定空值，避免每处 new 造成无谓重渲染） */
export const EMPTY_FILTERS: MediaFilters = { keyword: '', group: '', tags: [] };

/** 分组池 / 标签池（由当前库全量派生，不受筛选影响，docs/11 §3.4 C20） */
export interface MediaPools {
  groups: string[];
  tags: string[];
}

/** 批量标签写入模式：追加（默认）/ 覆盖 */
export type TagsMode = 'append' | 'replace';

/** 单条编辑提交载荷（编辑弹窗总是带上当前值 → 视为显式设置，允许清空） */
export interface MediaEditPayload {
  /** 展示名（audio/video 用；image 忽略，改名走 filename） */
  name?: string;
  /** 文件名（image 用；audio/video 忽略） */
  filename?: string;
  groupName: string;
  /** 逗号分隔标签串 */
  tags: string;
  screenEnabled: boolean;
}

/** 批量设置载荷（留空字段不下发，防误抹，docs/11 §3.4 Q4/C19） */
export interface MediaBatchPayload {
  /** 分组：undefined = 不改；空串 = 清空 */
  groupName?: string;
  /** 标签串：undefined = 不改 */
  tags?: string;
  /** 标签写入模式（append 追加 / replace 覆盖） */
  tagsMode: TagsMode;
  /** 大屏可用三态：true 设 / false 取消 / undefined 不改 */
  screenEnabled?: boolean;
}

/** 把后端「逗号分隔标签串」拆为去空去重数组 */
export function splitTags(raw?: string | null): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const tag = part.trim();
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
    }
  }
  return out;
}

/** 把标签数组合并为后端「逗号分隔标签串」 */
export function joinTags(tags: readonly string[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const tag = raw.trim();
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
    }
  }
  return out.join(',');
}
