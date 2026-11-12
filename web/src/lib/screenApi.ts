/**
 * 大屏专用接口封装（PORT-SC-1，docs/06 §4.3 / §10）。
 *
 * 三个公开端点：
 *   - GET  /config/screen-state  拉齐运行态（公告 / 中奖名单 / 弹幕开关，P3-04）
 *   - POST /config/screen-verify 校验大屏访问密码（P3-11）
 *   - GET  /bullet/recent        弹幕回放（屏幕刷新 / 断线重连后补回最近几条）
 *
 * 三者都不带 Token（`token: null`）—— 均已在 JWT 白名单内，
 * 大屏是只读展示端，不参与任何鉴权分级；密码比对完全在服务端完成，明文不下发。
 */

import { request } from './request';
import type { BulletPayload, ScreenStateDto } from '@/types/models';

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

/** 回放条数：一屏 7 条轨道、每条在屏约 6 秒，20 条正好能铺起一屏又不至于排长队 */
const REPLAY_LIMIT = 20;

/**
 * 拉取最近弹幕（回放数据源）。
 *
 * <p>为什么需要：实时弹幕只走 WS 广播，只投给「当时在线」的连接。现场调分辨率、切全屏、
 * Wi-Fi 抖一下连接一断，这段时间的弹幕对这块屏就永久丢失——屏上静止一片，看着像坏了。
 *
 * <p>失败返回空数组而非抛错：回放是「锦上添花」，拉不到就继续等实时弹幕，
 * 绝不能因为一次回放请求失败把大屏弹幕层弄成异常态。
 */
export async function getRecentBullets(limit = REPLAY_LIMIT): Promise<BulletPayload[]> {
  try {
    const res = await request<BulletPayload[]>('/bullet/recent', {
      token: null,
      params: { limit },
    });
    if (res.code !== 200 || !Array.isArray(res.data)) return [];
    return res.data.filter((item) => item && typeof item.text === 'string' && item.text.length > 0);
  } catch {
    return [];
  }
}
