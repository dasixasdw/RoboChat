import { useEffect, useRef } from 'react';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  tx: number;
  ty: number;
  weight: 1 | 2 | 3 | 4;
}

interface PointerState {
  x: number;
  y: number;
  active: boolean;
}

/**
 * 量化线场 Logo：把 RoboChat 字标采样成四档竖线粒子。
 * - 指针靠近时粒子被推开（带衰减弹簧），离开后重组回字标；
 * - 背景是缓慢漂移的四档竖线场 + 扫描框；
 * - 尊重 prefers-reduced-motion，减少动效时只画静态帧。
 */
export interface QuantizedLogoFieldProps {
  className?: string;
  title?: string;
  subtitle?: string;
}

export function QuantizedLogoField({
  className = '',
  title = 'RoboChat',
  subtitle = 'SECURE MESSAGING',
}: QuantizedLogoFieldProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const ctx = canvas.getContext('2d');
    if (ctx === null) return;

    const cv: HTMLCanvasElement = canvas;
    const c: CanvasRenderingContext2D = ctx;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let width = 0;
    let height = 0;
    let particles: Particle[] = [];
    let columns: Array<{ x: number; weight: number; phase: number }> = [];
    let frame = 0;
    const started = performance.now();
    const pointer: PointerState = { x: -9999, y: -9999, active: false };

    function sample(): void {
      const rect = cv.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.floor(width * dpr);
      cv.height = Math.floor(height * dpr);
      c.setTransform(dpr, 0, 0, dpr, 0, 0);

      const offscreen = document.createElement('canvas');
      offscreen.width = width;
      offscreen.height = height;
      const mask = offscreen.getContext('2d');
      if (mask === null) return;

      const wordSize = Math.min(width * 0.17, height * 0.20);
      mask.fillStyle = '#ffffff';
      mask.textAlign = 'center';
      mask.textBaseline = 'middle';
      mask.font = `800 ${wordSize}px Inter, "Segoe UI", "Microsoft YaHei", sans-serif`;
      mask.fillText(title, width / 2, height * 0.47);
      mask.font = `600 ${wordSize * 0.22}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      mask.fillText(subtitle, width / 2, height * 0.62);

      const data = mask.getImageData(0, 0, width, height).data;
      const step = Math.max(5, Math.round(width / 78));
      particles = [];
      for (let y = step / 2; y < height; y += step) {
        for (let x = step / 2; x < width; x += step) {
          const alpha = data[(Math.floor(y) * width + Math.floor(x)) * 4 + 3] ?? 0;
          if (alpha < 72) continue;
          const weight = alpha > 230 ? 4 : alpha > 180 ? 3 : alpha > 120 ? 2 : 1;
          particles.push({ x, y, vx: 0, vy: 0, tx: x, ty: y, weight });
        }
      }

      const gap = Math.max(9, Math.round(width / 46));
      columns = [];
      let columnIndex = 0;
      for (let x = gap / 2; x < width; x += gap) {
        let total = 0;
        let count = 0;
        for (let sy = 0; sy < height; sy += 6) {
          total += data[(Math.floor(sy) * width + Math.floor(x)) * 4 + 3] ?? 0;
          count += 1;
        }
        const average = count === 0 ? 0 : total / count / 255;
        columns.push({ x, weight: 1 + Math.floor(average * 3.99), phase: columnIndex * 0.37 });
        columnIndex += 1;
      }
    }

    function drawField(time: number): void {
      const drift = reduceMotion ? 0 : (time - started) * 0.00045;
      for (const column of columns) {
        const wave = reduceMotion ? 0 : Math.sin(drift * 2.2 + column.phase) * 2.2;
        const x = column.x + wave;
        c.strokeStyle = `rgba(129, 140, 248, ${0.055 + column.weight * 0.012})`;
        c.lineWidth = column.weight;
        c.beginPath();
        c.moveTo(x, 0);
        c.lineTo(x, height);
        c.stroke();
      }
    }

    function drawParticles(): void {
      for (const particle of particles) {
        const speed = Math.min(1, Math.hypot(particle.vx, particle.vy) / 8);
        const accent = speed > 0.25;
        c.strokeStyle = accent
          ? `rgba(103, 232, 249, ${0.45 + speed * 0.45})`
          : `rgba(199, 210, 254, ${particle.weight >= 3 ? 0.9 : 0.62})`;
        c.lineWidth = particle.weight;
        c.beginPath();
        c.moveTo(particle.x, particle.y - particle.weight * 1.4);
        c.lineTo(particle.x, particle.y + particle.weight * 1.4);
        c.stroke();
      }
    }

    function drawPointer(): void {
      if (!pointer.active) return;
      c.save();
      c.strokeStyle = 'rgba(103, 232, 249, 0.55)';
      c.lineWidth = 1;
      c.setLineDash([4, 4]);
      c.strokeRect(pointer.x - 26, pointer.y - 26, 52, 52);
      c.setLineDash([]);
      c.strokeStyle = 'rgba(103, 232, 249, 0.9)';
      c.beginPath();
      c.moveTo(pointer.x - 8, pointer.y);
      c.lineTo(pointer.x + 8, pointer.y);
      c.moveTo(pointer.x, pointer.y - 8);
      c.lineTo(pointer.x, pointer.y + 8);
      c.stroke();
      c.fillStyle = 'rgba(103, 232, 249, 0.75)';
      c.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace';
      c.fillText(`${Math.round(pointer.x)},${Math.round(pointer.y)}`, pointer.x + 32, pointer.y - 30);
      c.restore();
    }

    function step(time: number): void {
      c.clearRect(0, 0, width, height);
      drawField(time);

      const radius = Math.max(60, Math.min(110, width * 0.22));
      for (const particle of particles) {
        if (pointer.active) {
          const dx = particle.x - pointer.x;
          const dy = particle.y - pointer.y;
          const distance = Math.hypot(dx, dy) || 1;
          if (distance < radius) {
            const force = (1 - distance / radius) ** 2 * 2.6;
            particle.vx += (dx / distance) * force;
            particle.vy += (dy / distance) * force;
          }
        }
        // 弹簧回位 + 阻尼：指针移开后重新聚合成字标
        particle.vx += (particle.tx - particle.x) * 0.075;
        particle.vy += (particle.ty - particle.y) * 0.075;
        particle.vx *= 0.82;
        particle.vy *= 0.82;
        particle.x += particle.vx;
        particle.y += particle.vy;
      }

      drawParticles();
      drawPointer();
      if (!reduceMotion) frame = requestAnimationFrame(step);
    }

    function handlePointerMove(event: PointerEvent): void {
      const rect = cv.getBoundingClientRect();
      pointer.x = event.clientX - rect.left;
      pointer.y = event.clientY - rect.top;
      pointer.active = true;
      if (reduceMotion) step(performance.now());
    }

    function handlePointerLeave(): void {
      pointer.active = false;
      if (reduceMotion) step(performance.now());
    }

    function redraw(): void {
      sample();
      if (reduceMotion) step(performance.now());
    }

    const observer = new ResizeObserver(redraw);
    observer.observe(canvas);
    cv.addEventListener('pointermove', handlePointerMove);
    cv.addEventListener('pointerleave', handlePointerLeave);

    redraw();
    if (!reduceMotion) frame = requestAnimationFrame(step);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      cv.removeEventListener('pointermove', handlePointerMove);
      cv.removeEventListener('pointerleave', handlePointerLeave);
    };
  }, [title, subtitle]);

  return (
    <canvas
      ref={canvasRef}
      className={`block h-full w-full cursor-crosshair ${className}`}
      aria-label="RoboChat 量化线场 Logo 动画"
      role="img"
    />
  );
}
