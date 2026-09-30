/**
 * 大屏专用接口封装（PORT-SC-1，docs/06 §4.3 / §10）。
 *
 * 两个公开端点：
 *   - GET  /config/screen-state  拉齐运行态（公告 / 中奖名单 / 弹幕开关，P3-04）
 *   - POST /config/screen-verify 校验大屏访问密码（P3-11）
 *
 * 两者都不带 Token（`token: null`）—— `/config/**` 本就在 JWT 白名单内，
 * 大屏是只读展示端，不参与任何鉴权分级；密码比对完全在服务端完成，明文不下发。
 */

import { request } from './request';
import type { ScreenStateDto } from '@/types/models';

/**
 * 拉取大屏「展示状态」。失败（后端没起 / 网络抖动）返回 `null`，
 * 由调用方沿用本地当前状态，绝不因一次拉取失败把大屏打白。
 */
export async function getScreenState(): Promise<ScreenStateDto | null> {
  try {
    const res = await request<ScreenStateDto>('/config/screen-state', { token: null });
    return res.code === 200 ? res.data : null;
  } catch {
    return null;
  }
}

/**
 * 校验大屏访问密码。
 *
 * @param password 用户输入
 * @returns 校验通过为 `true`；密码错误为 `false`。
 * @throws 网络/服务不可用时抛出（调用方据此提示「稍后再试」而非「密码错误」）
 */
export async function verifyScreenPassword(password: string): Promise<boolean> {
  const res = await request<boolean>('/config/screen-verify', {
    method: 'POST',
    body: { password },
    token: null,
  });
  return res.code === 200 && res.data === true;
}
