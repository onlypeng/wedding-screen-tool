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
  return (
    <section>
      <h2 className="mb-3 text-base font-semibold text-gray-900">
        模板选择
        <span className="ml-2 text-sm font-normal text-gray-500">共 {INVITE_LAYOUTS.length} 套</span>
      </h2>
      <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-9">
        {INVITE_LAYOUTS.map((item) => {
          const selected = value === item.key;
          return (
            <button
              key={item.key}
              type="button"
              disabled={disabled}
              onClick={() => onChange(item.key)}
              aria-pressed={selected}
              className={
                'group flex flex-col overflow-hidden rounded-md border text-left transition-colors disabled:opacity-60 ' +
                (selected
                  ? 'border-rose-500 ring-2 ring-rose-200'
                  : 'border-gray-200 hover:border-rose-300')
              }
            >
              {/* 静态缩略图（/invite/thumbs/*.svg），无需 next/image 优化 */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={layoutThumb(item.key)}
                alt={item.label}
                loading="lazy"
                decoding="async"
                className="aspect-[9/16] w-full bg-gray-100 object-cover"
              />
              <span className="px-2 py-1.5">
                <span className="block truncate text-xs font-medium text-gray-800">{item.label}</span>
                <span className="block truncate text-[10px] text-gray-400">{item.note}</span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
