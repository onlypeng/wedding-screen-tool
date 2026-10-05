'use client';

/**
 * 大屏密码弹窗（docs/08 §7.3，SC1-FE-2）。
 *
 * 现场大屏的访问密码——设置后大屏打开会先弹密码门（`PasswordGate`），输对才能用。
 *
 *   - 徽标读 `status.screenPasswordSet`（服务端派生，明文永不下发）；
 *   - 设置：两次输入必须一致且 **≥4 位**；留空点保存 = 关闭密码保护（需二次确认）；
 *   - 关闭：当前已启用时，点「关闭密码保护」→ 二次确认 → 提交空串；
 *   - 保存走 `setting/public {screen:{password}}`（后端据此派生 `passwordRequired`）。
 */

import { useMemo, useState } from 'react';
import ConfirmDialog from '../ConfirmDialog';
import Modal from './Modal';
import type { ScreenStatusDto } from '@/types/models';

/** 大屏密码最小长度（docs/08 §7.3：≥4 位） */
export const SCREEN_PASSWORD_MIN = 4;

interface ScreenPasswordModalProps {
  status: ScreenStatusDto | null;
  busy: boolean;
  onClose: () => void;
  /** 保存密码补丁（`password` 传空串 = 关闭密码保护） */
  onSave: (password: string) => void;
}

export default function ScreenPasswordModal({ status, busy, onClose, onSave }: ScreenPasswordModalProps) {
  const enabled = Boolean(status?.screenPasswordSet);
  const [pwd, setPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [error, setError] = useState('');
  const [confirmOff, setConfirmOff] = useState(false);

  const dirty = pwd.length > 0 || confirmPwd.length > 0;

  const mismatch = useMemo(
    () => dirty && pwd.length > 0 && confirmPwd.length > 0 && pwd !== confirmPwd,
    [dirty, pwd, confirmPwd],
  );

  const submit = () => {
    setError('');
    if (!dirty) {
      setError('请输入新密码；若要关闭密码保护，请点下方「关闭密码保护」');
      return;
    }
    if (pwd !== confirmPwd) {
      setError('两次输入的密码不一致，请重新核对');
      return;
    }
    if (pwd.length < SCREEN_PASSWORD_MIN) {
      setError(`密码至少 ${SCREEN_PASSWORD_MIN} 位`);
      return;
    }
    onSave(pwd);
  };

  return (
    <>
      <Modal
        title="大屏访问密码"
        subtitle={enabled ? '已启用' : '未设置'}
        size="sm"
        onClose={onClose}
        footer={
          <>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-gray-300 px-4 py-1.5 text-sm text-gray-700 transition-colors hover:bg-gray-50"
            >
              取消
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={busy}
              className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
            >
              {busy ? '保存中…' : '保存并生效'}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <p className="flex items-center gap-2 text-xs text-gray-500">
            <span
              className={
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 ' +
                (enabled ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-500')
              }
              data-testid="screen-password-badge"
            >
              <span className={'h-1.5 w-1.5 rounded-full ' + (enabled ? 'bg-emerald-500' : 'bg-gray-400')} />
              {enabled ? '密码保护已开启' : '密码保护未开启'}
            </span>
          </p>

          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">新密码（至少 {SCREEN_PASSWORD_MIN} 位）</span>
            <input
              type="password"
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              data-autofocus
              value={pwd}
              autoComplete="new-password"
              onChange={(e) => setPwd(e.target.value.trim())}
              placeholder="请输入新密码"
              className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs text-gray-500">确认新密码</span>
            <input
              type="password"
              value={confirmPwd}
              autoComplete="new-password"
              onChange={(e) => setConfirmPwd(e.target.value.trim())}
              placeholder="再输一次"
              className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
            />
          </label>

          {mismatch ? (
            <p className="text-xs text-red-600">两次输入的密码不一致</p>
          ) : error ? (
            <p className="text-xs text-red-600">{error}</p>
          ) : null}

          {enabled ? (
            <div className="border-t border-gray-100 pt-3">
              <button
                type="button"
                onClick={() => setConfirmOff(true)}
                disabled={busy}
                className="rounded-md border border-red-200 px-3 py-1.5 text-xs text-red-600 transition-colors hover:bg-red-50 disabled:opacity-60"
              >
                关闭密码保护
              </button>
              <p className="mt-1 text-[11px] text-gray-400">关闭后大屏打开即用，无需输密码。</p>
            </div>
          ) : null}
        </div>
      </Modal>

      {confirmOff ? (
        <ConfirmDialog
          title="关闭大屏密码保护？"
          message="关闭后任何拿到大屏地址的人都能直接进入现场大屏，无需输入密码。确定关闭吗？"
          confirmText="关闭密码保护"
          danger
          onCancel={() => setConfirmOff(false)}
          onConfirm={() => {
            setConfirmOff(false);
            // 返回 Promise：弹窗的防连点守卫据此判断「处理中」何时结束
            return onSave('');
          }}
        />
      ) : null}
    </>
  );
}
