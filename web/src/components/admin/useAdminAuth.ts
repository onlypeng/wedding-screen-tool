'use client';

/** 管理端登录态 hook：adminToken 读取 / checking 态 / login / logout */
import { useCallback, useEffect, useState } from 'react';
import { getAdminToken, setAdminToken } from '@/lib/request';

/** `/admin` 登录守卫三态：`checking` 防止 SSR 水合闪烁 */
export type AdminAuthStatus = 'checking' | 'guest' | 'authed';

export interface AdminAuth {
  status: AdminAuthStatus;
  /** 登录成功：写入 adminToken 并进入后台 */
  login: (token: string) => void;
  /** 退出/过期：清除 adminToken 并回到登录表单 */
  logout: () => void;
}

export function useAdminAuth(): AdminAuth {
  const [status, setStatus] = useState<AdminAuthStatus>('checking');

  // localStorage 仅客户端可读：mount 后再落定，避免水合闪烁
  useEffect(() => {
    setStatus(getAdminToken() ? 'authed' : 'guest');
  }, []);

  const login = useCallback((token: string) => {
    setAdminToken(token);
    setStatus('authed');
  }, []);

  const logout = useCallback(() => {
    setAdminToken(null);
    setStatus('guest');
  }, []);

  return { status, login, logout };
}
