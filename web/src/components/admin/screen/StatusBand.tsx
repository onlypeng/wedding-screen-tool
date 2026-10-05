'use client';

/**
 * 状态带（docs/08 §7.1 / §1.1 ③）：大屏连接 / 观众弹幕 / 控制器 / 活动。
 *
 * 版式：**一行小徽标**（圆点 + 标签 + 值），约 24px 高。
 *
 * 原来是 2×2 四格、每格两行（label 在上 value 在下），紧凑档也要 53px —— 四格里
 * 有三格在现场几乎不变（控制器 / 活动 / 弹幕开关），却常年占着一块空间。
 * 改成一行后省下约 30px，正好补在控制台最缺的垂直方向上；信息一个字没少，
 * 只是从「四块砖」变成「一条状态条」，扫视反而更快。
 *
 * 纯展示组件：数据来自 {@link ScreenStatusDto}（WS code 20 或 HTTP `/screen/status`）。
 * 控制器生命周期为**真实值**（三期 SC3-BE-1：ACTIVE / IDLE / FROZEN）；IDLE / FROZEN 时
 * 若大屏上报过照片墙进度（`photoIndex >= 0`），追加一段「停在照片墙第 N 张 · 人来即续」。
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
  if (lifecycle === 'IDLE') return '已停摆';
  if (lifecycle === 'FROZEN') return '深休眠';
  return lifecycle || '—';
}

interface ChipProps {
  /** 便于端到端脚本按 key 取值 */
  name: string;
  label: string;
  value: string;
  on: boolean;
  /** 悬浮提示（docs/07 G3-5：大屏连接格说明现场台数 / 另有预览窗） */
  title?: string;
  /**
   * 取值长度**可枚举**、可被预算 ⇒ 这一枚**不许被压窄**（`shrink-0`）。
   * 只有长度不可控的那一枚（活动）才让出空间并被省略号吸收 —— 见下方说明。
   */
  bounded?: boolean;
}

function StatusChip({ name, label, value, on, title, bounded = false }: ChipProps) {
  return (
    <span
      // ⚠️ 这枚徽标必须**能被压窄**：这一行的可用宽只有 ~339px（预览卡 361px 减卡内边距），
      // 而「活动」取的是服务端真实活动码（`timePrize` / `luckyDraw` …，长度完全不可控）。
      // 以前值一变长第四枚就被 flex-wrap 挤到第二行、状态带高度翻倍 —— 现场 WS 每推一次就抖一下。
      //
      // 防御是三层的：
      //   ① 根 `min-w-0`：允许 flex 压到内容宽以下（默认 `min-width:auto` 压不动）；
      //   ② **只有 value 允许省略**（`truncate`），圆点与 label 一律 `shrink-0` ——
      //      「大屏」「活动」被压成「大…」「活…」比换行还难认；
      //   ③ `whitespace-nowrap`：中文值没有词边界，不锁住会在值中间断成两行。
      //
      // 为什么还要 `bounded`：flex 的收缩是**按基础宽度等比分摊**的，结果就是 —— 压力明明该由
      // 「活动」一个人扛，实际却连「开放中」「未连接」这种短值也被抽成「开放…」「未连…」
      // （压力测试实测四枚全被截断）。所以取值可枚举的三枚直接 `shrink-0` 锁死，
      // 让压力全部落到「活动」上。
      // 预算实测（web/scripts/verify-statusband-overflow.mjs ⑤，最坏值全灌满）：
      //   大屏 96 + 弹幕 75 + 控制器 86 + 3×2px 间距 = 263px，行宽 339px
      //   ⇒ 「活动」稳拿 76px，照样显示得下常见活动码。
      //
      // 省略掉的部分由 title 兜住（鼠标悬停看全名），另外把原始值写进 `data-value`
      // 给端到端脚本读 —— innerText 拿到的是**截断后**的文本，不能当判据。
      //
      // 内部 gap-0.5（原 gap-1）+ px-1（原 px-1.5）：四枚实宽合计 341px + 3×2px = 347px
      // > 339px，原本差 8px 就换行；收紧内部间距后余量 8px，加上省略机制足够稳。
      className={
        'flex min-w-0 items-center gap-0.5 whitespace-nowrap rounded border border-gray-200 bg-white px-1 py-0.5 text-[11px] leading-tight ' +
        (bounded ? 'shrink-0' : '')
      }
      title={title ?? `${label}：${value}`}
      data-status={name}
      data-value={value}
    >
      <span className={'h-1.5 w-1.5 shrink-0 rounded-full ' + (on ? 'bg-emerald-500' : 'bg-gray-300')} />
      <span className="shrink-0 text-gray-400">{label}</span>
      <span className="min-w-0 truncate font-semibold text-gray-800">{value}</span>
    </span>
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
    <div className="flex flex-col gap-0.5" data-testid="screen-status-band">
      {/*
        徽标行：`flex-nowrap`（原来是 flex-wrap）。
        这四项的正确排法是**始终一行** —— 换行会让状态带高度翻倍（16px→36px），
        把预览卡整体顶下去；而它左边就是 switches，右侧 adapt。
        现在由 StatusChip 的「value 可省略」来吸收超长内容，所以这里可以安全地禁止换行。
      */}
      <div className="flex flex-nowrap items-center gap-0.5" data-testid="screen-status-chips">
        {/* 前三枚 `bounded`：取值可枚举，锁死不许被压；唯一长度不可控的是「活动」 */}
        <StatusChip
          name="online"
          label="大屏"
          on={online > 0}
          value={online > 0 ? `${online} 台在线` : '未连接'}
          title={onlineTitle}
          bounded
        />
        <StatusChip name="bullet" label="弹幕" on={bulletOn} value={bulletOn ? '开放中' : '已静默'} bounded />
        <StatusChip
          name="lifecycle"
          label="控制器"
          on={lifecycle === 'ACTIVE'}
          value={lifecycle ? lifecycleLabel(lifecycle) : '—'}
          bounded
        />
        <StatusChip name="activity" label="活动" on={Boolean(activity)} value={activity || '—'} />
      </div>

      {/*
        备注行：**常驻**，高度定死（h-[14px]）。
        原来「停在照片墙第 N 张」「实时通道异常 · 5s 轮询中」都是条件挂载，平时不占位、
        一出现就把状态带从 16px 顶到 36px —— 现场 WS 一抖，预览卡跟着上下跳，
        而且左边的 switches 会被挤换行。现在两段文案都放进这条预留行里**永远占位**，
        显隐只切 visibility / 内容，尺寸常量。
      */}
      <div
        className="flex h-[14px] items-center gap-2 text-[11px] leading-none"
        data-testid="screen-band-note-line"
      >
        {parked ? (
          <span className="text-amber-600" data-testid="screen-idle-note">
            停在照片墙第 {restingPhoto} 张 · 人来即续
          </span>
        ) : null}
        {/*
          key 恒定：不随 polling 变化，避免节点被卸载后「原本占的位一起消失」。
          隐藏用 visibility（保留占位），不用 display:none / 条件卸载。
        */}
        <span
          className={'ml-auto text-amber-600 ' + (polling ? '' : 'invisible')}
          data-testid="screen-polling-note"
          data-active={polling ? '1' : '0'}
          aria-hidden={!polling}
        >
          实时通道异常 · 5s 轮询中
        </span>
      </div>
    </div>
  );
}
