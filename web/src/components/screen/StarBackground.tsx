'use client';

import { useEffect, useRef } from 'react';

/**
 * 星光背景（canvas）。
 *
 * 复刻 bigScreen/src/annimationJS/star.ts 的 tsparticles 配置（等价重实现，
 * 因禁用 tsparticles 依赖）：
 * - 黑色背景 + 300 颗五角星；
 * - 12 色调色板（star.ts 的 particles.color.value）；
 * - direction=bottom / speed=3：向下匀速下落，到达底部后回收复用（outModes=out）；
 * - move.angle.value=15：叠加极小的水平漂移；
 * - roll.mode=horizontal / speed 5~15：每颗星水平方向自转（旋转五角星）。
 */

const COLORS: readonly string[] = [
  '#FFAEBC',
  '#A0E7E5',
  '#B4F8C8',
  '#FBE7C6',
  '#FFC9AE',
  '#FFAEE5',
  '#A0C6E7',
  '#A0E7C2',
  '#B4F8EA',
  '#C2F8B4',
  '#F4FBC6',
  '#FBCDC6',
];

const STAR_COUNT = 300;
const STAR_SIZE = 16; // 外接圆半径
const FALL_SPEED = 3; // px / frame(60fps)
const ROLL_SPEED_MIN = 5;
const ROLL_SPEED_MAX = 15;
const DRIFT_ANGLE_RAD = (15 * Math.PI) / 180; // move.angle.value = 15

interface Star {
  x: number;
  y: number;
  color: string;
  roll: number;
  rollSpeed: number;
  vx: number;
}

/** 在 (x, y) 处以 rotation 弧度绘制一个半径 radius 的五角星 */
function drawStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  rotation: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < 5; i += 1) {
    const outerAngle = ((i * 2) * Math.PI) / 5 - Math.PI / 2 + rotation;
    ctx.lineTo(x + Math.cos(outerAngle) * radius, y + Math.sin(outerAngle) * radius);
    const innerAngle = ((i * 2 + 1) * Math.PI) / 5 - Math.PI / 2 + rotation;
    ctx.lineTo(x + Math.cos(innerAngle) * radius * 0.5, y + Math.sin(innerAngle) * radius * 0.5);
  }
  ctx.closePath();
  ctx.fill();
}

export default function StarBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = window.innerWidth;
    let height = window.innerHeight;

    const createStar = (spawnInside: boolean): Star => ({
      x: Math.random() * width,
      y: spawnInside ? Math.random() * height : -STAR_SIZE,
      color: COLORS[Math.floor(Math.random() * COLORS.length)],
      roll: Math.random() * Math.PI * 2,
      rollSpeed:
        (ROLL_SPEED_MIN + Math.random() * (ROLL_SPEED_MAX - ROLL_SPEED_MIN)) *
        (Math.random() < 0.5 ? -1 : 1) *
        0.02,
      vx: Math.sin(DRIFT_ANGLE_RAD) * FALL_SPEED * 0.2,
    });

    const stars: Star[] = Array.from({ length: STAR_COUNT }, () => createStar(true));

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    let raf = 0;
    let last = performance.now();
    const frame = (now: number) => {
      const delta = Math.min(now - last, 50);
      last = now;
      const k = delta / 16.667; // 以 60fps 为基准的时间缩放

      ctx.clearRect(0, 0, width, height);
      for (let i = 0; i < stars.length; i += 1) {
        const star = stars[i];
        star.y += FALL_SPEED * k;
        star.x += star.vx * k;
        star.roll += star.rollSpeed * k;
        if (star.y - STAR_SIZE > height) {
          stars[i] = createStar(false);
          continue;
        }
        ctx.fillStyle = star.color;
        drawStar(ctx, star.x, star.y, STAR_SIZE, star.roll);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
    };
  }, []);

  return <canvas ref={canvasRef} className="stars-canvas" aria-hidden="true" />;
}
