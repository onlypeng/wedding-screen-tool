'use client';

/**
 * 邀请函模板选择器（PORT-AD-4 / docs/06 §9.3）。
 *
 * 展示内置布局的缩略图 + 名称，选中即写 `invite.layout`（由父级保存）。
 * 缩略图为静态资产 `web/public/invite/thumbs/<layout>.svg`（本轮生成）。
 *
 * 说明：内置布局共 9 套 —— `classic`（Next 手写分支，默认）+ 8 套静态模板目录
 * （modern/chinese/ins 完整滚动页 + forest/night/cream/film/garden 模板引擎壳页）。
 * classic 必须可被选中（它是 yaml 默认值），故一并给出缩略图。
 */

/** 内置布局清单（key 即 invite.layout 取值，与 /invite/<key>/ 目录一一对应） */
export const INVITE_LAYOUTS: Array<{ key: string; label: string; note: string }> = [
  { key: 'classic', label: '经典', note: '逐屏动画 · 默认' },
  { key: 'modern', label: '现代', note: '滚动相册' },
  { key: 'chinese', label: '中式', note: '滚动长页' },
  { key: 'ins', label: 'INS', note: '简约卡片' },
  { key: 'forest', label: '森系', note: '模板引擎' },
  { key: 'night', label: '星空', note: '模板引擎' },
  { key: 'cream', label: '奶油', note: '模板引擎' },
  { key: 'film', label: '胶片', note: '模板引擎' },
  { key: 'garden', label: '花园', note: '模板引擎' },
];

/** 缩略图直链（静态资产，next 直接托管 /public） */
export function layoutThumb(layout: string): string {
  return `/invite/thumbs/${layout}.svg`;
}

interface TemplatePickerProps {
  value: string;
  onChange: (layout: string) => void;
  /** 保存中禁用交互 */
  disabled?: boolean;
}

export default function TemplatePicker({ value, onChange, disabled = false }: TemplatePickerProps) {
  const current = INVITE_LAYOUTS.find((item) => item.key === value) ?? INVITE_LAYOUTS[0];

  return (
    <section>
      <h2 className="mb-3 text-base font-semibold text-gray-900">
        模板选择
        <span className="ml-2 text-sm font-normal text-gray-500">共 {INVITE_LAYOUTS.length} 套</span>
      </h2>
      {/*
        下拉而不是九宫格：套数一多（现在 9 套，后面还要再加），网格会把左列压成两三行
        小方块，缩略图小到看不出差别，反而是「名字 + 一句话说明」更好选。
        选完在旁边给一张缩略图 —— 换模板前后是不是同一套，一眼能确认。
      */}
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex min-w-[240px] flex-1 flex-col gap-1 sm:max-w-sm">
          <span className="text-xs text-gray-500">当前模板</span>
          <select
            data-testid="tpl-select"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            disabled={disabled}
            className="rounded border border-gray-300 px-2.5 py-1.5 text-sm disabled:opacity-60"
          >
            {INVITE_LAYOUTS.map((item) => (
              /*
                value 就是 invite.layout 的取值 —— 验收脚本靠它定位某一套模板，
                比「第 N 个按钮」稳（顺序一变、插一套新模板都不会点错）。
              */
              <option key={item.key} value={item.key}>
                {item.label} · {item.note}
              </option>
            ))}
          </select>
        </label>

        {/* 静态缩略图（/invite/thumbs/*.svg），无需 next/image 优化 */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          data-testid="tpl-thumb"
          src={layoutThumb(current.key)}
          alt={current.label}
          decoding="async"
          className="h-20 w-[45px] rounded border border-gray-200 bg-gray-100 object-cover"
        />
        <span className="text-xs text-gray-500" data-testid="tpl-current">
          已选：{current.label}
          <span className="ml-1 text-gray-400">（{current.note}）</span>
        </span>
      </div>
    </section>
  );
}
