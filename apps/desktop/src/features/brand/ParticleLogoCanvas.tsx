import { useEffect, useRef } from 'react';

interface LogoParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  homeX: number;
  homeY: number;
  radius: number;
  mass: number;
  hueBase: number;
  phase: number;
  alpha: number;
  isEmblem: boolean;
}

interface AmbientDot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  baseVx: number;
  baseVy: number;
  radius: number;
  mass: number;
  alpha: number;
  hue: number;
  phase: number;
  energy: number;
}

interface Shockwave {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  strength: number;
}

interface PointerState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  active: boolean;
}

export interface ParticleLogoCanvasProps {
  className?: string;
  title?: string;
  subtitle?: string;
  /** 紧凑模式：用于聊天主区等中等区域。 */
  compact?: boolean;
  /**
   * 构图位置：
   * - `center`：居中展示；
   * - `split-left`：宽屏（≥820px）自动落在左侧开放极光区域，为右侧悬浮登录卡片留白；
   *   窄屏（<820px）自动落在顶部开放区域，避免被下方居中登录卡片遮挡。
   */
  layout?: 'center' | 'split-left';
  /** 开启全局指针监听：作为整屏或工作区背景层时，即使上层有内容也能响应指针扫动与空白区点击。 */
  globalPointer?: boolean;
  /** 轻柔水印模式：用于聊天会话活跃背景，降低徽标对比度以保障消息可读性，同时保留全场物理粒子互动。 */
  subtle?: boolean;
}

/** 宽屏左右分栏阈值（与 LoginPage 断点保持严格一致，确保绝不重叠）。 */
const SPLIT_BREAKPOINT_PX = 820;

/** 绘制圆角矩形路径（兼容所有 WebView/Canvas 环境）。 */
function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/** 绘制 RoboChat 几何徽标遮罩（供高密度粒子采样）。 */
function drawEmblemMask(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
): void {
  const half = size / 2;
  ctx.save();
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#ffffff';

  // 外框柔润方圆轮廓
  ctx.lineWidth = Math.max(3.5, size * 0.11);
  roundedRectPath(ctx, cx - half, cy - half * 0.78, size, size * 0.78, size * 0.28);
  ctx.stroke();

  // 顶部天线光点与连杆
  const stemH = size * 0.2;
  ctx.lineWidth = Math.max(2.8, size * 0.085);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, cy - half * 0.78);
  ctx.lineTo(cx, cy - half * 0.78 - stemH);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(
    cx,
    cy - half * 0.78 - stemH - size * 0.04,
    Math.max(3.2, size * 0.095),
    0,
    Math.PI * 2,
  );
  ctx.fill();

  // 机器人双眼发光圆点
  const eyeOffsetX = size * 0.21;
  const eyeY = cy - size * 0.09;
  const eyeR = Math.max(4, size * 0.095);
  ctx.beginPath();
  ctx.arc(cx - eyeOffsetX, eyeY, eyeR, 0, Math.PI * 2);
  ctx.arc(cx + eyeOffsetX, eyeY, eyeR, 0, Math.PI * 2);
  ctx.fill();

  // 底部微笑弧线（与双眼清晰分离）
  ctx.lineWidth = Math.max(2.8, size * 0.072);
  ctx.beginPath();
  ctx.arc(cx, cy + size * 0.04, size * 0.17, Math.PI * 0.18, Math.PI * 0.82);
  ctx.stroke();

  ctx.restore();
}

/**
 * 物理粒子互动背景与 Logo（可直接融入整屏或聊天背景，无需独立窗口框）：
 * - 将 RoboChat 几何徽标与字标采样为发光物理粒子，同时布满全场可交互物理漂浮粒子；
 * - 鼠标扫过时对徽标粒子与全场漂浮粒子施加径向排斥 + 速度尾流牵引 + 流体旋涡扰动，并点亮邻近粒子微光连线；
 * - 点击空白背景释放扩散冲击波；
 * - 指针移开后通过胡克定律弹性势能 + 空气阻尼丝滑回归原形与自然漂移；
 * - 尊重 prefers-reduced-motion。
 */
export function ParticleLogoCanvas({
  className = '',
  title = 'RoboChat',
  subtitle = 'END-TO-END ENCRYPTED',
  compact = false,
  layout = 'center',
  globalPointer = false,
  subtle = false,
}: ParticleLogoCanvasProps) {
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
    let logoCenterX = 0;
    let logoSubtitleY = 0;
    let showSubtitle = false;
    let particles: LogoParticle[] = [];
    let ambientDots: AmbientDot[] = [];
    const shockwaves: Shockwave[] = [];
    let frame = 0;
    const started = performance.now();
    const pointer: PointerState = { x: -9999, y: -9999, vx: 0, vy: 0, active: false };
    let lastPointerX = 0;
    let lastPointerY = 0;
    let hasLastPointer = false;

    function buildAmbient(): void {
      const areaCount = Math.round((width * height) / (subtle ? 12500 : 17000));
      const count = subtle
        ? Math.max(54, Math.min(96, areaCount))
        : compact
        ? Math.max(42, Math.min(72, areaCount))
        : Math.max(64, Math.min(108, areaCount));
      ambientDots = [];
      for (let i = 0; i < count; i += 1) {
        const angle = (i * 2.39996) % (Math.PI * 2);
        const speed = 0.14 + Math.random() * 0.24;
        const baseVx = Math.cos(angle) * speed;
        const baseVy = Math.sin(angle) * speed;
        ambientDots.push({
          x: Math.random() * width,
          y: Math.random() * height,
          vx: baseVx,
          vy: baseVy,
          baseVx,
          baseVy,
          radius: subtle ? 1.15 + Math.random() * 1.75 : 1.0 + Math.random() * 1.65,
          mass: 0.75 + Math.random() * 0.65,
          alpha: subtle ? 0.24 + Math.random() * 0.3 : 0.18 + Math.random() * 0.3,
          hue: 188 + Math.random() * 96,
          phase: Math.random() * Math.PI * 2,
          energy: 0,
        });
      }
    }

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

      const splitDesktop = layout === 'split-left' && width >= SPLIT_BREAKPOINT_PX;
      const stackedMobile = layout === 'split-left' && width < SPLIT_BREAKPOINT_PX;

      let stageWidth: number;
      let emblemSize: number;
      let emblemCenterY: number;
      let wordSize: number;
      let wordY: number;

      if (splitDesktop) {
        // 精确预留右侧登录卡片 + 边距，保证左侧粒子 Logo 永远完整独立展示、不与卡片重叠
        const cardReserve = width >= 1280 ? 520 : width >= 1024 ? 488 : 436;
        const leftRegion = Math.max(260, width - cardReserve);
        logoCenterX = leftRegion * 0.52;
        stageWidth = leftRegion * 0.88;
        emblemSize = Math.min(stageWidth * 0.22, height * 0.165, 114);
        emblemCenterY = height * 0.37;
        wordSize = Math.min(stageWidth * 0.18, height * 0.14, 102);
        wordY = height * 0.57;
        logoSubtitleY = wordY + wordSize * 0.78;
        showSubtitle = !compact && subtitle.length > 0 && leftRegion >= 360;
      } else if (stackedMobile) {
        // 窄屏自动落在顶部开放天幕区域（y: 36..196），完全位于下方登录卡片之上，绝不遮挡
        logoCenterX = width * 0.5;
        stageWidth = Math.min(width * 0.88, 380);
        emblemSize = Math.min(stageWidth * 0.18, 56);
        emblemCenterY = 82;
        wordSize = Math.min(stageWidth * 0.145, 44);
        wordY = 148;
        logoSubtitleY = 180;
        showSubtitle = false;
      } else {
        logoCenterX = width * 0.5;
        stageWidth = width;
        emblemSize = compact
          ? Math.min(stageWidth * 0.18, height * 0.2, subtle ? 86 : 76)
          : Math.min(stageWidth * 0.18, height * 0.17, 114);
        emblemCenterY = compact ? (subtle ? height * 0.36 : height * 0.32) : height * 0.37;
        wordSize = compact
          ? Math.min(stageWidth * 0.12, height * 0.13, subtle ? 58 : 48)
          : Math.min(stageWidth * 0.155, height * 0.145, 104);
        wordY = compact ? (subtle ? height * 0.52 : height * 0.56) : height * 0.575;
        logoSubtitleY = wordY + wordSize * 0.78;
        showSubtitle = !compact && subtitle.length > 0;
      }

      const emblemBottom = emblemCenterY + emblemSize * 0.45;

      // 1. 采样几何徽标
      drawEmblemMask(mask, logoCenterX, emblemCenterY, emblemSize);

      // 2. 采样主字标
      mask.fillStyle = '#ffffff';
      mask.textAlign = 'center';
      mask.textBaseline = 'middle';
      mask.font = `800 ${wordSize}px Inter, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif`;
      mask.fillText(title, logoCenterX, wordY);

      const data = mask.getImageData(0, 0, width, height).data;
      // 采样步长严格绑定字标尺寸（而非整屏宽度），确保宽屏/窄屏/聊天水印都保持细腻清晰的粒子密度
      const step = Math.max(3.2, Math.min(4.8, wordSize / 15));

      const minX = Math.max(0, logoCenterX - stageWidth * 0.54);
      const maxX = Math.min(width, logoCenterX + stageWidth * 0.54);
      const spanX = Math.max(1, maxX - minX);

      const nextParticles: LogoParticle[] = [];
      for (let y = step / 2; y < height; y += step) {
        for (let x = minX + step / 2; x < maxX; x += step) {
          const idx = (Math.floor(y) * width + Math.floor(x)) * 4 + 3;
          const alpha = data[idx] ?? 0;
          if (alpha < 72) continue;

          const normX = Math.max(0, Math.min(1, (x - minX) / spanX));
          const isEmblem = y <= emblemBottom;
          const density = alpha / 255;
          const mass = 0.72 + Math.random() * 0.64;
          const baseHue = isEmblem ? 188 + normX * 50 : 198 + normX * 86;

          const scatter = reduceMotion ? 0 : (Math.random() - 0.5) * 24;
          nextParticles.push({
            x: x + scatter,
            y: y + (reduceMotion ? 0 : (Math.random() - 0.5) * 18),
            vx: 0,
            vy: 0,
            homeX: x,
            homeY: y,
            radius: (compact || stackedMobile ? 1.0 : 1.16) + density * (isEmblem ? 0.88 : 0.74),
            mass,
            hueBase: baseHue,
            phase: (x * 0.02 + y * 0.017) % (Math.PI * 2),
            alpha: (subtle ? 0.22 : 0.54) + density * (subtle ? 0.16 : 0.44),
            isEmblem,
          });
        }
      }
      particles = nextParticles;
      buildAmbient();
    }

    function drawPointerHalo(): void {
      if (!pointer.active) return;
      const speed = Math.min(26, Math.hypot(pointer.vx, pointer.vy));
      const haloRadius = (compact ? 88 : 136) + speed * 1.6;
      const gradient = c.createRadialGradient(
        pointer.x,
        pointer.y,
        0,
        pointer.x,
        pointer.y,
        haloRadius,
      );
      gradient.addColorStop(0, subtle ? 'rgba(103, 232, 249, 0.14)' : 'rgba(103, 232, 249, 0.20)');
      gradient.addColorStop(0.45, subtle ? 'rgba(129, 140, 248, 0.06)' : 'rgba(129, 140, 248, 0.09)');
      gradient.addColorStop(1, 'rgba(129, 140, 248, 0)');
      c.fillStyle = gradient;
      c.beginPath();
      c.arc(pointer.x, pointer.y, haloRadius, 0, Math.PI * 2);
      c.fill();
    }

    function drawShockwaves(): void {
      for (let i = shockwaves.length - 1; i >= 0; i -= 1) {
        const wave = shockwaves[i]!;
        wave.radius += 8;
        const progress = wave.radius / wave.maxRadius;
        if (progress >= 1) {
          shockwaves.splice(i, 1);
          continue;
        }
        const alpha = (1 - progress) * (subtle ? 0.24 : 0.36);
        c.strokeStyle = `rgba(125, 211, 252, ${alpha.toFixed(3)})`;
        c.lineWidth = 1.5 * (1 - progress * 0.6);
        c.beginPath();
        c.arc(wave.x, wave.y, wave.radius, 0, Math.PI * 2);
        c.stroke();
      }
    }

    function step(now: number): void {
      c.clearRect(0, 0, width, height);
      const elapsed = reduceMotion ? 0 : (now - started) * 0.001;
      const hueShift = Math.sin(elapsed * 0.35) * 14;

      pointer.vx *= 0.84;
      pointer.vy *= 0.84;
      const pointerSpeed = Math.hypot(pointer.vx, pointer.vy);

      const ambientInfluence = Math.max(95, Math.min(165, width * 0.16));
      const linkDist = subtle ? 115 : 96;
      const linkDistSq = linkDist * linkDist;

      // 1. 全场物理互动漂浮粒子（鼠标划过排斥/尾流/旋涡 + 自动柔和回稳 + 邻近星轨连线）
      for (const dot of ambientDots) {
        if (!reduceMotion) {
          if (pointer.active) {
            const dx = dot.x - pointer.x;
            const dy = dot.y - pointer.y;
            const distSq = dx * dx + dy * dy;
            if (distSq < ambientInfluence * ambientInfluence) {
              const dist = Math.sqrt(distSq) || 0.001;
              const falloff = 1 - dist / ambientInfluence;
              const quad = falloff * falloff;
              const invMass = 1 / dot.mass;
              const push = quad * (1.55 + Math.min(2.4, pointerSpeed * 0.1)) * invMass;
              const nx = dx / dist;
              const ny = dy / dist;
              dot.vx += nx * push + pointer.vx * quad * 0.16 * invMass;
              dot.vy += ny * push + pointer.vy * quad * 0.16 * invMass;
              if (pointerSpeed > 1.5) {
                const swirl = quad * Math.min(0.6, pointerSpeed * 0.025) * invMass;
                dot.vx += -ny * swirl;
                dot.vy += nx * swirl;
              }
              dot.energy = Math.min(1, dot.energy + falloff * 0.35);
            }
          }

          for (const wave of shockwaves) {
            const dx = dot.x - wave.x;
            const dy = dot.y - wave.y;
            const dist = Math.hypot(dx, dy) || 0.001;
            const band = Math.abs(dist - wave.radius);
            if (band < 34) {
              const waveForce = (1 - band / 34) * wave.strength * 0.72 * (1 / dot.mass);
              dot.vx += (dx / dist) * waveForce;
              dot.vy += (dy / dist) * waveForce;
              dot.energy = Math.min(1, dot.energy + 0.45);
            }
          }

          // 弹性回稳到自然漂移速度
          dot.vx += (dot.baseVx - dot.vx) * 0.045;
          dot.vy += (dot.baseVy - dot.vy) * 0.045;
          dot.energy *= 0.94;

          dot.x += dot.vx;
          dot.y += dot.vy;
          if (dot.x < -12) dot.x = width + 12;
          if (dot.x > width + 12) dot.x = -12;
          if (dot.y < -12) dot.y = height + 12;
          if (dot.y > height + 12) dot.y = -12;
        }
      }

      // 邻近漂浮粒子轻柔连线（聊天背景尤为通透有科技质感）
      if (subtle || pointer.active) {
        c.lineWidth = 0.8;
        for (let i = 0; i < ambientDots.length; i += 1) {
          const a = ambientDots[i]!;
          const aNearPointer =
            pointer.active &&
            Math.hypot(a.x - pointer.x, a.y - pointer.y) < ambientInfluence * 1.45;
          if (!subtle && !aNearPointer && a.energy < 0.12) continue;

          for (let j = i + 1; j < ambientDots.length; j += 1) {
            const b = ambientDots[j]!;
            const dx = a.x - b.x;
            const dy = a.y - b.y;
            const dSq = dx * dx + dy * dy;
            if (dSq > linkDistSq) continue;
            const distFactor = 1 - Math.sqrt(dSq) / linkDist;
            const boost = Math.max(a.energy, b.energy);
            const baseLineAlpha = subtle ? 0.115 : 0.028;
            const lineAlpha = distFactor * (baseLineAlpha + boost * 0.3);
            if (lineAlpha < 0.015) continue;
            c.strokeStyle = `rgba(125, 211, 252, ${lineAlpha.toFixed(3)})`;
            c.beginPath();
            c.moveTo(a.x, a.y);
            c.lineTo(b.x, b.y);
            c.stroke();
          }
        }
      }

      for (const dot of ambientDots) {
        const twinkle = reduceMotion ? 1 : 0.72 + Math.sin(elapsed * 1.4 + dot.phase) * 0.28;
        const hue = (dot.hue + hueShift - dot.energy * 18 + 360) % 360;
        const alpha = Math.min(0.95, dot.alpha * twinkle + dot.energy * 0.45);
        const r = dot.radius * (1 + dot.energy * 0.55);
        if (dot.energy > 0.18) {
          c.fillStyle = `hsla(${hue.toFixed(1)}, 95%, 78%, ${(dot.energy * 0.24).toFixed(3)})`;
          c.beginPath();
          c.arc(dot.x, dot.y, r * 2.5, 0, Math.PI * 2);
          c.fill();
        }
        c.fillStyle = `hsla(${hue.toFixed(1)}, 88%, ${(74 + dot.energy * 18).toFixed(0)}%, ${alpha.toFixed(3)})`;
        c.beginPath();
        c.arc(dot.x, dot.y, r, 0, Math.PI * 2);
        c.fill();
      }

      drawPointerHalo();
      drawShockwaves();

      // 2. 徽标与字标物理粒子更新与渲染
      const influenceRadius = compact
        ? Math.max(76, Math.min(125, width * 0.18))
        : Math.max(105, Math.min(155, width * 0.14));

      for (const p of particles) {
        const breatheX = reduceMotion ? 0 : Math.sin(elapsed * 1.1 + p.phase) * 0.68;
        const breatheY = reduceMotion ? 0 : Math.cos(elapsed * 0.92 + p.phase) * 0.68;
        const targetX = p.homeX + breatheX;
        const targetY = p.homeY + breatheY;

        if (pointer.active) {
          const dx = p.x - pointer.x;
          const dy = p.y - pointer.y;
          const distSq = dx * dx + dy * dy;
          if (distSq < influenceRadius * influenceRadius) {
            const dist = Math.sqrt(distSq) || 0.001;
            const falloff = 1 - dist / influenceRadius;
            const quad = falloff * falloff;
            const invMass = 1 / p.mass;

            const push = quad * (2.8 + Math.min(3.4, pointerSpeed * 0.15)) * invMass;
            const nx = dx / dist;
            const ny = dy / dist;
            p.vx += nx * push;
            p.vy += ny * push;

            const wake = quad * 0.28 * invMass;
            p.vx += pointer.vx * wake;
            p.vy += pointer.vy * wake;

            if (pointerSpeed > 2) {
              const swirl = quad * Math.min(0.95, pointerSpeed * 0.032) * invMass;
              p.vx += -ny * swirl;
              p.vy += nx * swirl;
            }
          }
        }

        for (const wave of shockwaves) {
          const dx = p.x - wave.x;
          const dy = p.y - wave.y;
          const dist = Math.hypot(dx, dy) || 0.001;
          const band = Math.abs(dist - wave.radius);
          if (band < 30) {
            const waveForce = (1 - band / 30) * wave.strength * (1 / p.mass);
            p.vx += (dx / dist) * waveForce;
            p.vy += (dy / dist) * waveForce;
          }
        }

        // 胡克定律弹性回位 + 空气阻尼
        const springK = 0.052 + (1 / p.mass) * 0.012;
        p.vx += (targetX - p.x) * springK;
        p.vy += (targetY - p.y) * springK;
        p.vx *= 0.865;
        p.vy *= 0.865;

        p.x += p.vx;
        p.y += p.vy;

        const disp = Math.hypot(p.x - p.homeX, p.y - p.homeY);
        const vel = Math.hypot(p.vx, p.vy);
        const energy = Math.min(1, disp / 38 + vel / 11);

        const hue = (p.hueBase + hueShift - energy * 24 + 360) % 360;
        const sat = 84 + energy * 16;
        const light = (p.isEmblem ? 75 : 70) + energy * 23;
        const alpha = Math.min(subtle ? 0.72 : 1, p.alpha + energy * (subtle ? 0.34 : 0.35));
        const r = p.radius * (1 + energy * 0.55);

        if (energy > 0.22) {
          c.fillStyle = `hsla(${hue.toFixed(1)}, 96%, 76%, ${(energy * (subtle ? 0.18 : 0.24)).toFixed(3)})`;
          c.beginPath();
          c.arc(p.x, p.y, r * 2.4, 0, Math.PI * 2);
          c.fill();
        }

        c.fillStyle = `hsla(${hue.toFixed(1)}, ${sat.toFixed(0)}%, ${light.toFixed(0)}%, ${alpha.toFixed(3)})`;
        c.beginPath();
        c.arc(p.x, p.y, r, 0, Math.PI * 2);
        c.fill();
      }

      if (showSubtitle) {
        c.save();
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.font = '500 11px Inter, "Segoe UI", system-ui, sans-serif';
        c.fillStyle = 'rgba(186, 230, 253, 0.72)';
        const spaced = subtitle.split('').join(' ');
        c.fillText(spaced, logoCenterX, logoSubtitleY);
        c.restore();
      }

      if (!reduceMotion) {
        frame = requestAnimationFrame(step);
      }
    }

    function handlePointerMove(event: PointerEvent): void {
      const rect = cv.getBoundingClientRect();
      const nextX = event.clientX - rect.left;
      const nextY = event.clientY - rect.top;
      if (nextX < 0 || nextY < 0 || nextX > rect.width || nextY > rect.height) {
        pointer.active = false;
        hasLastPointer = false;
        return;
      }
      if (hasLastPointer) {
        const rawVx = nextX - lastPointerX;
        const rawVy = nextY - lastPointerY;
        pointer.vx = pointer.vx * 0.45 + Math.max(-36, Math.min(36, rawVx)) * 0.55;
        pointer.vy = pointer.vy * 0.45 + Math.max(-36, Math.min(36, rawVy)) * 0.55;
      }
      lastPointerX = nextX;
      lastPointerY = nextY;
      hasLastPointer = true;
      pointer.x = nextX;
      pointer.y = nextY;
      pointer.active = true;
      if (reduceMotion) step(performance.now());
    }

    function handlePointerLeave(): void {
      pointer.active = false;
      hasLastPointer = false;
      if (reduceMotion) step(performance.now());
    }

    function handlePointerDown(event: PointerEvent): void {
      if (reduceMotion) return;
      if (globalPointer && event.target instanceof Element) {
        // 点击表单控件、输入框或忽略区域时不触发背景冲击波，只响应背景空白区域点击
        if (event.target.closest('form, button, input, textarea, a, [data-particle-ignore="true"]')) {
          return;
        }
      }
      const rect = cv.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;
      shockwaves.push({
        x,
        y,
        radius: 6,
        maxRadius: Math.min(width, height) * 0.48,
        strength: subtle ? 3.4 : 4.5,
      });
    }

    function redraw(): void {
      sample();
      if (reduceMotion) step(performance.now());
    }

    const observer = new ResizeObserver(redraw);
    observer.observe(cv);

    if (globalPointer) {
      window.addEventListener('pointermove', handlePointerMove, { passive: true });
      window.addEventListener('pointerdown', handlePointerDown, { passive: true });
      document.addEventListener('pointerleave', handlePointerLeave);
    } else {
      cv.addEventListener('pointermove', handlePointerMove);
      cv.addEventListener('pointerleave', handlePointerLeave);
      cv.addEventListener('pointerdown', handlePointerDown);
    }

    redraw();
    if (!reduceMotion) frame = requestAnimationFrame(step);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      if (globalPointer) {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerdown', handlePointerDown);
        document.removeEventListener('pointerleave', handlePointerLeave);
      } else {
        cv.removeEventListener('pointermove', handlePointerMove);
        cv.removeEventListener('pointerleave', handlePointerLeave);
        cv.removeEventListener('pointerdown', handlePointerDown);
      }
    };
  }, [title, subtitle, compact, layout, globalPointer, subtle]);

  return (
    <canvas
      ref={canvasRef}
      className={`block h-full w-full select-none ${globalPointer ? 'pointer-events-none' : 'cursor-pointer'} ${className}`}
      aria-label="RoboChat 物理粒子互动背景"
      role="img"
    />
  );
}
