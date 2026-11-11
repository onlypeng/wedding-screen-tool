'use client';

import { useEffect, useState } from 'react';
import { useInviteConfig } from './InviteConfigContext';

/**
 * 私密锁（邀请函访问口令）——classic 布局的门。
 *
 * <p>与静态模板侧的实现（{@code public/invite/public/js/invite-common.js} 的
 * {@code installAccessGate}）语义逐字一致：口令哈希在公开配置里、校验走服务端
 * {@code POST /invite/unlock}、解锁记忆按哈希做 localStorage key。
 * 两个运行环境只能各写一份，规则漂移的后果是「classic 能进、film 要口令」。
 *
 * <p><b>诚实边界</b>：请柬内容本来就在公开配置里，门防顺手转发、不防 devtools。
 */
export default function AccessGate({ children }: { children: React.ReactNode }) {
  const config = useInviteConfig();
  const hash = config.invite?.accessCodeHash ?? '';
  const [unlocked, setUnlocked] = useState(true);
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!hash) {
      setUnlocked(true);
      return;
    }
    try {
      setUnlocked(localStorage.getItem('wedding:invite-unlock:' + hash) === '1');
    } catch {
      setUnlocked(false);   // 隐私模式：每次都问
    }
  }, [hash]);

  async function submit() {
    const trimmed = code.trim();
    if (!trimmed) {
      setErr('请输入访问口令');
      return;
    }
    setBusy(true);
    setErr('');
    try {
      const res = await fetch('/invite/unlock', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: trimmed }),
      });
      const body = (await res.json()) as { code: number; msg?: string };
      if (body.code === 200) {
        try {
          localStorage.setItem('wedding:invite-unlock:' + hash, '1');
        } catch {
          /* 隐私模式：本次会话有效 */
        }
        setUnlocked(true);
        return;
      }
      setErr(body.msg || '口令不正确，请重试');
    } catch {
      setErr('网络不太好，请稍后再试');
    } finally {
      setBusy(false);
    }
  }

  if (!hash || unlocked) return <>{children}</>;

  return (
    <div className="inv-gate" data-testid="invite-access-gate">
      <form
        className="inv-gate__card"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className="inv-gate__title">私密邀请</p>
        <p className="inv-gate__sub">这场婚礼只邀请重要的你 · 请输入口令进入</p>
        <input
          className="inv-gate__input"
          type="password"
          placeholder="访问口令"
          maxLength={64}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          data-testid="invite-gate-input"
          autoFocus
        />
        <p className="inv-gate__err" data-testid="invite-gate-err">
          {err}
        </p>
        <button className="inv-gate__btn" type="submit" disabled={busy} data-testid="invite-gate-submit">
          {busy ? '进入中…' : '进 入'}
        </button>
      </form>
    </div>
  );
}
