'use client';

import { useEffect, useRef, useState } from 'react';
import { mediaUrl } from '@/lib/publicConfig';
import { useInviteConfig } from './InviteConfigContext';

/** 未配置曲目时的本地兜底音乐 */
const FALLBACK_MUSIC = '/music/music.mp3';

/**
 * 背景音乐开关（邀请函，P4-05 配置驱动）。
 *
 * 复刻 H5/public/js/audio.js：首次用户手势后尝试播放，可点击右上角按钮静音/暂停；
 * 播放时按钮边框持续旋转（CSS animation-play-state）。
 * 曲目地址读 invite.musicUrl（曲库 /media/raw/{id} 或外链）；musicEnabled=false 时不渲染。
 */
export default function MusicPlayer() {
  const config = useInviteConfig();
  // 容错优先（见 BackgroundFx.normalizeBackground 注释）：后端配置不完整时 config.invite
  // 可能缺失，这里一律按「未配置」处理而不是解引用崩溃 —— 保证邀请函整页仍能渲染。
  const invite = config?.invite;
  const musicEnabled = invite?.musicEnabled !== false;
  const musicSrc = mediaUrl(invite?.musicUrl) || FALLBACK_MUSIC;

  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !musicEnabled) return;

    const start = () => {
      audio
        .play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    };

    // 首次用户手势后自动开始播放（浏览器自动播放策略）
    const onFirstGesture = () => {
      start();
      window.removeEventListener('touchstart', onFirstGesture);
      window.removeEventListener('click', onFirstGesture);
    };
    // 先尝试直接播放（桌面端可能允许）
    start();
    window.addEventListener('touchstart', onFirstGesture, { once: true });
    window.addEventListener('click', onFirstGesture, { once: true });

    return () => {
      window.removeEventListener('touchstart', onFirstGesture);
      window.removeEventListener('click', onFirstGesture);
    };
  }, [musicEnabled, musicSrc]);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio
        .play()
        .then(() => setPlaying(true))
        .catch(() => setPlaying(false));
    } else {
      audio.pause();
      setPlaying(false);
    }
  };

  if (!musicEnabled) return null;

  return (
    <>
      <audio ref={audioRef} src={musicSrc} loop preload="auto" />
      <button
        type="button"
        className={`music-btn${playing ? ' playing' : ''}`}
        onClick={toggle}
        aria-label="背景音乐开关"
      >
        ♪
      </button>
    </>
  );
}
