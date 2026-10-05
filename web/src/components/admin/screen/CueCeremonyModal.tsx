'use client';

/**
 * 仪式设置弹窗（docs/08 §7.3，SC2-FE-2）。
 *
 * <p>内容与「编辑环节」**完全一致**的五个设置项（音乐 / 视频 / 图片 / 背景 / 公告），
 * 但**两侧都要配**：每项「开始时做什么 / 结束时做什么」，两侧都能「选择资源…」并展开二级列表。
 * 结束侧比环节多一档 **「恢复仪式前」且它是默认** ——
 * 不特意配置时，退出仪式就把音乐 / 视频 / 图片 / 背景 / 公告都还原回进来之前的样子。
 *
 * <p>另有一个弹幕策略开关（静默 / 保持）——它是「策略」不是「效果」，所以不在五项里；
 * 退出仪式时无论怎么配都会把弹幕开关还原。
 *
 * <p>保存走 `setting/public {cue:{ceremony}}`：只覆盖 ceremony 段，不动环节清单。
 */

import { useCallback, useEffect, useState } from 'react';
import Modal from './Modal';
import CueChannelRows from './CueChannelRows';
import { emptyChannels, normalizeChannels } from '@/lib/cueChannels';
import { getMediaList } from '@/lib/adminApi';
import type { MediaMetaDto, PublicCeremony, PublicCueChannels } from '@/types/models';

interface CueCeremonyModalProps {
  ceremony: PublicCeremony | null;
  busy: boolean;
  onClose: () => void;
  onSave: (ceremony: PublicCeremony) => void;
}

export default function CueCeremonyModal({ ceremony, busy, onClose, onSave }: CueCeremonyModalProps) {
  const [silenceBullet, setSilenceBullet] = useState(ceremony?.silenceBullet ?? true);
  const [channels, setChannels] = useState<PublicCueChannels>(() =>
    normalizeChannels(ceremony?.channels),
  );
  const [audios, setAudios] = useState<MediaMetaDto[]>([]);
  const [videos, setVideos] = useState<MediaMetaDto[]>([]);

  // 资源下拉的数据源：曲库 + 媒体库视频。拉不到就只留「不指定」，其余照常可编辑
  useEffect(() => {
    void (async () => {
      try {
        const [a, v] = await Promise.all([getMediaList('audio'), getMediaList('video')]);
        if (a.code === 200) setAudios(a.data ?? []);
        if (v.code === 200) setVideos(v.data ?? []);
      } catch {
        // 媒体库拉取失败：资源列表为空，其它设置仍可正常配置
      }
    })();
  }, []);

  const submit = useCallback(() => {
    onSave({ silenceBullet, channels: channels ?? emptyChannels() });
  }, [silenceBullet, channels, onSave]);

  return (
    <Modal
      title="仪式设置"
      subtitle="切入时按「开始时」生效，退出时按「结束时」生效（默认恢复仪式前）"
      size="lg"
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
            onClick={submit}
            className="rounded-md bg-rose-600 px-4 py-1.5 text-sm text-white transition-colors hover:bg-rose-700 disabled:opacity-60"
            data-testid="ceremony-save"
          >
            {busy ? '保存中…' : '保存'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <label className="flex items-center gap-2 text-xs text-gray-600">
          <input
            type="checkbox"
            checked={silenceBullet}
            onChange={(e) => setSilenceBullet(e.target.checked)}
            data-testid="ceremony-silence-bullet"
          />
          切入时静默观众弹幕（服务端强制；退出仪式自动恢复）
        </label>

        <div className="rounded-md border border-gray-100 p-3">
          <div className="mb-2 text-[11px] font-medium text-gray-500">
            设置项（每项：开始时做什么 / 结束时做什么）
          </div>
          <CueChannelRows
            value={channels}
            onChange={setChannels}
            audios={audios}
            videos={videos}
            ceremony
          />
        </div>
      </div>
    </Modal>
  );
}
