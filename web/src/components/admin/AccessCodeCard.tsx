'use client';

/**
 * 访问口令卡（私密锁，公共设置弹层内）。
 *
 * <p><b>为什么单独即时保存、不进草稿 diff</b>：口令的「设置/清除」是一次性动作，
 * 混进编辑器草稿的话，之后每次「保存并刷新预览」都会带上一个空串 ——
 * 等于宾客还看着呢，新人顺手存了一次别的改动，锁就被清了。单独保存没这个歧义。
 *
 * <p><b>为什么只能看「有没有锁」、不能看口令</b>：服务端存的是哈希
 * （{@code AccessCodeCrypto}），管理台从来没有明文可显示 —— 忘了就只能重设。
 * 这不是缺陷，是「口令不落明文」的代价，产品语义照实写。
 */
import { useState } from 'react';
import { saveSiteSetting } from '@/lib/adminApi';
import type { ShowToast } from './useToast';

interface AccessCodeCardProps {
  /** 当前是否已设口令（由公开配置的 accessCodeHash 是否非空推得） */
  codeSet: boolean;
  disabled?: boolean;
  showToast: ShowToast;
}

export default function AccessCodeCard({ codeSet, disabled, showToast }: AccessCodeCardProps) {
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [set, setSet] = useState(codeSet);

  async function save(code: string) {
    setBusy(true);
    try {
      const res = await saveSiteSetting({ invite: { accessCode: code } });
      if (res.code !== 200) {
        showToast(res.msg || '保存失败，请稍后重试', 'error');
        return;
      }
      setSet(code.trim().length > 0);
      setDraft('');
      showToast(code.trim().length > 0 ? '口令已设置：未解锁的访客要先输口令' : '口令已清除：邀请函恢复公开');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存失败，请稍后重试', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg border border-gray-200 p-4" data-testid="access-code-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium text-gray-900">访问口令（私密锁）</p>
          <p className="mt-0.5 text-xs text-gray-500">
            给邀请函加一道口令屏：没输对的访客看到的是口令屏，不是请柬内容。
          </p>
        </div>
        <span
          className={
            'rounded-full px-2.5 py-0.5 text-xs ' +
            (set ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500')
          }
          data-testid="access-code-status"
        >
          {set ? '已设置' : '未设置'}
        </span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input
          type="password"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={set ? '输入新口令以更换（留空则不变）' : '设置访问口令'}
          maxLength={64}
          data-testid="access-code-input"
          className="min-w-[12rem] flex-1 rounded-md border border-gray-300 px-2.5 py-1.5 text-sm outline-none transition-colors focus:border-rose-400"
        />
        <button
          type="button"
          onClick={() => {
            const code = draft.trim();
            if (!code) {
              showToast('请先输入口令', 'error');
              return;
            }
            void save(code);
          }}
          disabled={busy || disabled}
          data-testid="access-code-save"
          className="rounded-md bg-rose-600 px-3 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
        >
          {busy ? '保存中…' : set ? '更换口令' : '设置口令'}
        </button>
        {set ? (
          <button
            type="button"
            onClick={() => void save('')}
            disabled={busy || disabled}
            data-testid="access-code-clear"
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm text-gray-600 transition-colors hover:bg-gray-100 disabled:opacity-60"
          >
            清除口令
          </button>
        ) : null}
      </div>

      <p className="mt-2 text-[11px] leading-relaxed text-gray-400">
        口令以哈希形式保存，设置后无法查看，忘了只能重设。这道门防的是「顺手转发」——
        请柬的照片与文案本来就在公开配置里，持 devtools 的人总能看到；真正的私密内容
        （如电话、地址细节）请不要写进邀请函。
      </p>
    </div>
  );
}
