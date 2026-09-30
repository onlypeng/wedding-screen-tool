'use client';

/**
 * 状态带 2×2（docs/08 §7.1 / §1.1 ③）：大屏连接 / 观众弹幕 / 控制器 / 活动。
 *
 * 纯展示组件：数据来自 {@link ScreenStatusDto}（WS code 20 或 HTTP `/screen/status`）。
 * 控制器生命周期为**真实值**（三期 SC3-BE-1：ACTIVE / IDLE / FROZEN）；IDLE / FROZEN 时
 * 若大屏上报过照片墙进度（`photoIndex >= 0`），追加一行「停在照片墙第 N 张 · 人来即续」。
 */

import type { ScreenStatusDto } from '@/types/models';

interface StatusBandProps {
  status: ScreenStatusDto | null;
  /** 是否处于轮询降级态（角标提示「实时/轮询」） */
  polling?: boolean;
  /** 照片墙当前张（0 起；-1 = 未上报）—— IDLE / FROZEN 时显示「停在照片墙第 N 张」 */
  photoIndex?: number;
}

/** 控制器生命周期 → 中文短语（照主仓库语义） */
function lifecycleLabel(lifecycle: string): string {
  if (lifecycle === 'ACTIVE') return '运行中';
  if (lifecycle === 'IDLE') return '已停摆 · 省资源';
  if (lifecycle === 'FROZEN') return '深度休眠';
  return lifecycle || '—';
}

interface CellProps {
  label: string;
  value: string;
  on: boolean;
  /** 悬浮提示（docs/07 G3-5：大屏连接格说明现场台数 / 另有预览窗） */
  title?: string;
}

function StatusCell({ label, value, on, title }: CellProps) {
  return (
    <div className="flex items-center gap-2 rounded-md border border-gray-200 bg-white px-3 py-2" title={title}>
      <span className={'h-2 w-2 shrink-0 rounded-full ' + (on ? 'bg-emerald-500' : 'bg-gray-300')} />
      <div className="min-w-0">
        <div className="text-[11px] leading-tight text-gray-400">{label}</div>
        <div className="truncate text-xs font-semibold text-gray-800">{value}</div>
      </div>
    </div>
  );
}

export default function StatusBand({ status, polling = false, photoIndex = -1 }: StatusBandProps) {
  const online = status?.online ?? 0;
  const previews = status?.previews ?? 0;
  const bulletOn = status?.bulletEnabled ?? false;
  const lifecycle = status?.lifecycle ?? '';
  const activity = status?.activityCode ?? '';
  // 空闲 / 深休眠且大屏报过照片墙进度：给出「停在照片墙第 N 张」的可读文案
  const restingPhoto = photoIndex >= 0 ? photoIndex + 1 : 0;
  const parked = (lifecycle === 'IDLE' || lifecycle === 'FROZEN') && restingPhoto > 0;
  // 悬浮说明（对齐参考文案）：有预览窗时点明「另有 N 个预览窗 · 未计入」
  const onlineTitle = previews > 0 ? `另有 ${previews} 个预览窗 · 未计入` : '现场大屏连接数';

  return (
    <div>
      <div className="grid grid-cols-2 gap-2" data-testid="screen-status-band">
        <StatusCell
          label="大屏连接"
          on={online > 0}
          value={online > 0 ? `${online} 台在线` : '未连接'}
          title={onlineTitle}
        />
        <StatusCell label="观众弹幕" on={bulletOn} value={bulletOn ? '开放中' : '已静默'} />
        <StatusCell
          label="控制器"
          on={lifecycle === 'ACTIVE'}
          value={lifecycle ? lifecycleLabel(lifecycle) : '—'}
        />
        <StatusCell label="活动" on value={activity || '—'} />
      </div>
      {parked ? (
        <p className="mt-1 text-[11px] text-amber-600" data-testid="screen-idle-note">
          停在照片墙第 {restingPhoto} 张 · 人来即续
        </p>
      ) : null}
      {polling ? (
        <p className="mt-1 text-right text-[11px] text-amber-600">实时通道异常 · 5s 轮询中</p>
      ) : null}
    </div>
  );
}
