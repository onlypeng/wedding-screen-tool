'use client';

/** 管理端登录表单：密码输入、回车提交、提交中禁用、错误/过期提示区（P1-F8 / S-A3） */
import { useState, type FormEvent } from 'react';
import { adminLogin } from '@/lib/adminApi';
import { RequestError } from '@/lib/request';

interface LoginFormProps {
  /** Token 过期提示（由 AdminPage 在 401 分流后传入，展示于表单顶部） */
  expiredHint: string | null;
  /** 登录成功回调：传入 data.token，由上层写入存储并切换状态 */
  onLogin: (token: string) => void;
}

export default function LoginForm({ expiredHint, onLogin }: LoginFormProps) {
  const [pwd, setPwd] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting || !pwd.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await adminLogin(pwd.trim());
      if (res.code === 200 && res.data?.role === 'ADMIN') {
        onLogin(res.data.token);
        return;
      }
      // 业务负码不抛异常：-3 = 密码错误
      if (res.code === -3) {
        setError('密码错误');
      } else {
        setError(res.msg || '登录失败，请重试');
      }
    } catch (err) {
      setError(err instanceof RequestError ? err.message : '登录失败，请检查网络后重试');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-rose-50/60 p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-xl bg-white p-8 shadow-md"
      >
        <h1 className="text-center text-xl font-semibold text-gray-900">婚礼管理后台</h1>
        <p className="mt-1 text-center text-sm text-gray-500">请输入管理密码登录</p>

        {expiredHint && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700"
          >
            {expiredHint}
          </div>
        )}

        <label htmlFor="admin-pwd" className="mt-5 block text-sm font-medium text-gray-700">
          管理密码
        </label>
        <input
          id="admin-pwd"
          type="password"
          value={pwd}
          onChange={(e) => setPwd(e.target.value)}
          autoComplete="current-password"
          autoFocus
          disabled={submitting}
          placeholder="请输入密码"
          className="mt-1.5 w-full rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900 outline-none transition-colors focus:border-rose-400 focus:ring-2 focus:ring-rose-100 disabled:cursor-not-allowed disabled:bg-gray-50"
        />

        {error && (
          <div role="alert" className="mt-3 text-sm text-red-600">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || !pwd.trim()}
          className="mt-5 w-full rounded-md bg-rose-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-rose-300"
        >
          {submitting ? '登录中…' : '登 录'}
        </button>
      </form>
    </div>
  );
}
