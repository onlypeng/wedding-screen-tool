'use client';

/**
 * 仪式设置弹窗（docs/08 §7.3，SC2-FE-2）。
 *
 * 四字段回填 `cue.ceremony`，保存走 `setting/public {cue:{ceremony}}`：
 *   - 公告 announce（留空 = 切入不动当前公告）；
 *   - 弹幕 silenceBullet（true=切入静默 / false=保持）；
 *   - 音乐 musicAction（""=不干预 / "pause"=切入暂停·结束恢复）；
 *   - 背景 background（none/stars/hearts/petals/bokeh/snow，""=不干预）。
 */

import { useState } from 'react';
import Modal from './Modal';
import type { PublicCeremony } from '@/types/models';

const BACKGROUND_OPTIONS = [
  { value: '', label: '不干预（保持当前）' },
  { value: 'stars', label: '彩色星星' },
  { value: 'hearts', label: '粉色爱心' },
  { value: 'petals', label: '樱花花瓣' },
  { value: 'bokeh', label: '暖色光斑' },
  { value: 'snow', label: '白色飘雪' },
  { value: 'none', label: '纯色背景' },
];

interface CueCeremonyModalProps {
  ceremony: PublicCeremony | null;
  busy: boolean;
  onClose: () => void;
  onSave: (ceremony: PublicCeremony) => void;
}

export default function CueCeremonyModal({ ceremony, busy, onClose, onSave }: CueCeremonyModalProps) {
  const [announce, setAnnounce] = useState(ceremony?.announce ?? '');
  const [silenceBullet, setSilenceBullet] = useState(ceremony?.silenceBullet ?? true);
  const [musicAction, setMusicAction] = useState(ceremony?.musicAction ?? '');
  const [background, setBackground] = useState(ceremony?.background ?? '');

  return (
    <Modal
      title="仪式设置"
      subtitle="切入仪式模式时逐项生效，结束按快照回落"
      size="md"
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
            disabled={busy}
            onClick={() => onSave({ announce: announce.trim(), silenceBullet, musicAction, background })}
            className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
          >
            {busy ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">公告（留空 = 切入不动当前公告）</span>
          <input
            value={announce}
            onChange={(e) => setAnnounce(e.target.value)}
            maxLength={120}
            placeholder="如：请全体来宾起立，婚礼即将开始"
            className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">弹幕</span>
          <select
            value={silenceBullet ? 'silence' : 'keep'}
            onChange={(e) => setSilenceBullet(e.target.value === 'silence')}
            className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
          >
            <option value="silence">静默（切入时关闭观众弹幕）</option>
            <option value="keep">保持（不干预弹幕开关）</option>
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">音乐</span>
          <select
            value={musicAction}
            onChange={(e) => setMusicAction(e.target.value)}
            className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
          >
            <option value="">不干预</option>
            <option value="pause">切入暂停 · 结束恢复</option>
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-xs text-gray-500">背景</span>
          <select
            value={background}
            onChange={(e) => setBackground(e.target.value)}
            className="rounded border border-gray-300 px-2.5 py-1.5 text-sm"
          >
            {BACKGROUND_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </Modal>
  );
}
