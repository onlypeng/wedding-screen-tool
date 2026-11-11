'use client';

import { useCallback, useState } from 'react';
import type { ShowToast } from './useToast';

/**
 * 一客一链接的称呼清洗规则。
 *
 * 与宾客页侧逐字一致（两个运行环境只能各写一份）：
 *   · public/invite/public/js/invite-common.js 的 guestName()
 *   · src/components/invitation/GuestSalute.tsx 的 readGuestName()
 * 改限长/清洗规则要三处同步，由 scripts/verify-invite-guest-link.mjs 静态兜底。
 */
const NAME_MAX = 20;
/** 一次最多生成的链接条数（防手滑粘了整份通讯录把页面卡死） */
const MAX_LINKS = 200;

function cleanName(raw: string): string | null {
  const name = raw
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name) return null;
  return name.slice(0, NAME_MAX);
}

interface GuestLinkCardProps {
  showToast: ShowToast;
}

/**
 * 一客一链接生成器（P0-3）。
 *
 * 每行一个姓名 → 生成 `${origin}/invitation?to=${姓名}` 的专属链接。
 * 宾客打开后：封面显示「谨呈 姓名」（8 套静态模板 + classic 通用），
 * 回执表单的「称呼」自动预填（宾客自己改过的以宾客为准）。
 *
 * 落点是邀请函编辑器左列底部（below 插槽）—— 与「编辑本场婚礼内容」
 * 分开：这里产出的链接是发给宾客的，不是配置。
 */
export default function GuestLinkCard({ showToast }: GuestLinkCardProps) {
  const [input, setInput] = useState('');
  const [links, setLinks] = useState<Array<{ name: string; url: string }>>([]);

  const generate = useCallback(() => {
    const seen = new Set<string>();
    const next: Array<{ name: string; url: string }> = [];
    for (const line of input.split('\n')) {
      const name = cleanName(line);
      if (!name || seen.has(name)) continue;
      seen.add(name);
      next.push({ name, url: `${window.location.origin}/invitation?to=${encodeURIComponent(name)}` });
      if (next.length >= MAX_LINKS) break;
    }
    if (!next.length) {
      showToast('没有可生成的姓名：每行一个，别带空行', 'error');
      return;
    }
    setLinks(next);
    showToast(`已生成 ${next.length} 条专属链接`);
  }, [input, showToast]);

  const copy = useCallback(
    async (text: string, okMsg: string) => {
      try {
        await navigator.clipboard.writeText(text);
        showToast(okMsg);
      } catch {
        // 非安全上下文 / 无权限：退化为把内容摆到界面上让人手抄
        showToast('复制失败，请手动选中链接复制', 'error');
      }
    },
    [showToast],
  );

  return (
    <div
      className="rounded-lg border border-gray-200 bg-white p-4"
      data-testid="guest-link-card"
    >
      <h3 className="text-sm font-semibold text-gray-900">一客一链接</h3>
      <p className="mt-1 text-xs leading-relaxed text-gray-500">
        每行一个姓名，生成带 <code className="rounded bg-gray-100 px-1">?to=</code>{' '}
        的专属邀请链接。宾客打开后封面显示「谨呈 · 姓名」，回执表单自动带上称呼
        （宾客自己改过的以宾客为准）。姓名上限 {NAME_MAX} 字，重复的自动合并。
      </p>

      <textarea
        data-testid="guest-link-input"
        value={input}
        onChange={(e) => setInput(e.target.value)}
        rows={4}
        placeholder={'每行一个姓名，例如：\n张三\n李四\n王五'}
        className="mt-3 w-full rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-800 outline-none transition-colors focus:border-rose-400"
      />

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="guest-link-generate"
          onClick={generate}
          className="rounded-md bg-rose-600 px-3 py-1.5 text-sm text-white transition-colors hover:bg-rose-700"
        >
          生成链接
        </button>
        {links.length > 0 && (
          <button
            type="button"
            data-testid="guest-link-copy-all"
            onClick={() => void copy(links.map((l) => l.url).join('\n'), `已复制全部 ${links.length} 条链接`)}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-100"
          >
            复制全部
          </button>
        )}
        {links.length > 0 && (
          <span className="text-xs text-gray-400" data-testid="guest-link-count">
            共 {links.length} 条
          </span>
        )}
      </div>

      {links.length > 0 && (
        <ul className="mt-3 max-h-64 overflow-auto rounded-md border border-gray-100" data-testid="guest-link-list">
          {links.map((l) => (
            <li
              key={l.url}
              data-testid="guest-link-row"
              className="flex items-center justify-between gap-2 border-b border-gray-100 px-3 py-2 last:border-b-0"
            >
              <span className="shrink-0 text-sm text-gray-800">{l.name}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-gray-400">{l.url}</span>
              <button
                type="button"
                onClick={() => void copy(l.url, `已复制「${l.name}」的链接`)}
                className="shrink-0 rounded border border-gray-300 px-2 py-1 text-xs text-gray-600 transition-colors hover:bg-gray-100"
              >
                复制
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
