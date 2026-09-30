'use client';

/**
 * `/admin` 页面：登录守卫唯一入口。
 *
 * - `checking`：mount 前占位，防 SSR 水合闪烁；
 * - `guest`：登录表单（含 Token 过期提示）；
 * - `authed`：后台主界面。
 *
 * 本组件是全工程**唯一**的 `setUnauthorizedHandler` 注册点：
 * ADMIN 链路 401 时 request.ts 已清 adminToken，这里把状态打回 guest 并提示过期；
 * 卸载时注销回调，避免悬空引用。
 */
import { useCallback, useEffect, useState } from 'react';
import { setUnauthorizedHandler } from '@/lib/request';
import LoginForm from '@/components/admin/LoginForm';
import AdminShell from '@/components/admin/AdminShell';
import { useAdminAuth } from '@/components/admin/useAdminAuth';

export default function AdminPage() {
  const { status, login, logout } = useAdminAuth();
  const [expiredHint, setExpiredHint] = useState<string | null>(null);

  useEffect(() => {
    setUnauthorizedHandler((reason) => {
      if (reason === 'admin') {
        // request.ts 401 分流已清 adminToken，这里只负责 UI 回退
        setExpiredHint('登录已过期，请重新登录');
        logout();
      }
      // reason === 'user'：USER 链路过期与本页无关，交给对应页面处理
    });
    return () => setUnauthorizedHandler(null);
  }, [logout]);

  // 主动退出/重新进入登录页时清掉过期提示
  const handleLogout = useCallback(() => {
    setExpiredHint(null);
    logout();
  }, [logout]);

  const handleLogin = useCallback(
    (token: string) => {
      setExpiredHint(null);
      login(token);
    },
    [login],
  );

  if (status === 'checking') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <div
          className="h-8 w-8 animate-spin rounded-full border-2 border-rose-200 border-t-rose-500"
          role="status"
          aria-label="加载中"
        />
      </div>
    );
  }

  if (status === 'guest') {
    return <LoginForm expiredHint={expiredHint} onLogin={handleLogin} />;
  }

  return <AdminShell onLogout={handleLogout} />;
}
