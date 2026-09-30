'use client';

import { useState } from 'react';
import { verifyScreenPassword } from '@/lib/screenApi';

/**
 * 大屏专属密码门（PORT-SC-1 / P3-11，复刻 screen/components/PasswordGate.vue）。
 *
 * 由父级 page 依据 `/config/screen-state` 的 `screenPasswordSet` 与 sessionStorage
 * 决定是否挂载本组件——因此这里不再自己拉配置，只负责「输密码 → 服务端比对 → 通过」。
 *
 * 密码明文永不下发：比对完全在服务端（`POST /config/screen-verify`）完成。
 * 通过后写 sessionStorage，同一会话（含 F5 刷新）免再输；关掉标签页才需要重来。
 */

/** sessionStorage 记忆键（与主仓库同键名，便于现场排障时对齐预期） */
export const SCREEN_UNLOCK_KEY = 'wedding-screen-unlocked';

interface PasswordGateProps {
  /** 校验通过回调（父级据此放行整棵大屏组件树） */
  onUnlock: () => void;
}

export default function PasswordGate({ onUnlock }: PasswordGateProps) {
  const [password, setPassword] = useState('');
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState('');
  const [shake, setShake] = useState(false);

  const unlock = () => {
    try {
      sessionStorage.setItem(SCREEN_UNLOCK_KEY, '1');
    } catch {
      // 隐私模式等存不了就算了，大不了刷新再输一次
    }
    onUnlock();
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!password || checking) return;
    setChecking(true);
    setMessage('');
    try {
      const ok = await verifyScreenPassword(password);
      if (ok) {
        unlock();
      } else {
        setMessage('密码不对，请重新输入');
        setShake(true);
        window.setTimeout(() => setShake(false), 500);
      }
    } catch {
      setMessage('验证服务暂时连不上，请稍后再试');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="pw-gate">
      <form className="pw-card" onSubmit={submit}>
        <div className="pw-icon" aria-hidden="true">
          🔒
        </div>
        <h1 className="pw-title">现场大屏</h1>
        <p className="pw-sub">此大屏已开启密码保护，请输入密码后开始使用</p>
        <input
          className="pw-input"
          type="password"
          autoComplete="off"
          placeholder="请输入大屏密码"
          value={password}
          onChange={(event) => setPassword(event.target.value.trim())}
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
        />
        <button className="pw-btn" type="submit" disabled={checking}>
          {checking ? '验证中…' : '解锁大屏'}
        </button>
        <p className={`pw-err${shake ? ' shake' : ''}`}>{message}</p>
      </form>
    </div>
  );
}
