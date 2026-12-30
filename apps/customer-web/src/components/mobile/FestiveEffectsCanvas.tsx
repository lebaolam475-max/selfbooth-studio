import { useEffect, useRef } from 'react';
import type { AlbumThemePreset } from '@selfbooth/shared';

interface FestiveEffectsCanvasProps {
  theme: AlbumThemePreset;
}

interface FireworkParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  alpha: number;
  decay: number;
  color: string;
  size: number;
}

interface DriftParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  alpha: number;
  phase: number;
  color: string;
}

const FIREWORK_COLORS = ['#FFE066', '#FF6B9D', '#7CE8FF', '#FFA94D', '#C084FC', '#86EFAC'];
const SPARKLE_COLORS = ['#FFE066', '#FFF3BF', '#FDE68A', '#FFFFFF'];
const VALENTINE_COLORS = ['#FF6B9D', '#FDA4AF', '#F43F5E', '#FFE4E6'];

export function FestiveEffectsCanvas({ theme }: FestiveEffectsCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (theme === 'none') return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 0;
    let height = 0;
    let rafId = 0;
    let lastFrameTime = 0;
    let lastBurstTime = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = Math.max(1, Math.floor(rect.width));
      height = Math.max(1, Math.floor(rect.height));
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);

    const fireworks: FireworkParticle[] = [];
    const drifters: DriftParticle[] = [];

    const seedDrifters = () => {
      drifters.length = 0;
      const count = theme === 'christmas' ? 28 : theme === 'valentine' ? 18 : 22;
      for (let i = 0; i < count; i++) {
        if (theme === 'christmas') {
          drifters.push({
            x: Math.random() * width,
            y: Math.random() * height,
            vx: (Math.random() - 0.5) * 0.45,
            vy: 0.4 + Math.random() * 0.85,
            size: 1.5 + Math.random() * 2.4,
            alpha: 0.35 + Math.random() * 0.55,
            phase: Math.random() * Math.PI * 2,
            color: '#FFFFFF',
          });
        } else if (theme === 'valentine') {
          drifters.push({
            x: Math.random() * width,
            y: Math.random() * height,
            vx: (Math.random() - 0.5) * 0.35,
            vy: -(0.35 + Math.random() * 0.65),
            size: 4 + Math.random() * 4,
            alpha: 0.35 + Math.random() * 0.45,
            phase: Math.random() * Math.PI * 2,
            color: VALENTINE_COLORS[i % VALENTINE_COLORS.length],
          });
        } else {
          drifters.push({
            x: Math.random() * width,
            y: Math.random() * height,
            vx: (Math.random() - 0.5) * 0.18,
            vy: (Math.random() - 0.5) * 0.18,
            size: 1.2 + Math.random() * 2.2,
            alpha: 0.25 + Math.random() * 0.55,
            phase: Math.random() * Math.PI * 2,
            color: SPARKLE_COLORS[i % SPARKLE_COLORS.length],
          });
        }
      }
    };

    const spawnFireworkBurst = () => {
      const cx = width * (0.14 + Math.random() * 0.72);
      const cy = height * (0.16 + Math.random() * 0.46);
      const baseColor = FIREWORK_COLORS[Math.floor(Math.random() * FIREWORK_COLORS.length)];
      const count = 20;
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.18;
        const speed = 0.7 + Math.random() * 1.9;
        fireworks.push({
          x: cx,
          y: cy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          alpha: 0.95,
          decay: 0.014 + Math.random() * 0.012,
          color: i % 4 === 0 ? '#FFFFFF' : baseColor,
          size: 1.4 + Math.random() * 1.4,
        });
      }
    };

    if (theme === 'new_year') {
      spawnFireworkBurst();
    } else {
      seedDrifters();
    }

    const drawHeart = (x: number, y: number, size: number) => {
      ctx.beginPath();
      const topCurveHeight = size * 0.3;
      ctx.moveTo(x, y + topCurveHeight);
      ctx.bezierCurveTo(x, y, x - size / 2, y, x - size / 2, y + topCurveHeight);
      ctx.bezierCurveTo(
        x - size / 2,
        y + (size + topCurveHeight) / 2,
        x,
        y + (size + topCurveHeight) / 1.15,
        x,
        y + size
      );
      ctx.bezierCurveTo(
        x,
        y + (size + topCurveHeight) / 1.15,
        x + size / 2,
        y + (size + topCurveHeight) / 2,
        x + size / 2,
        y + topCurveHeight
      );
      ctx.bezierCurveTo(x + size / 2, y, x, y, x, y + topCurveHeight);
      ctx.closePath();
      ctx.fill();
    };

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (document.hidden) return;
      // Throttle to ~28 FPS to stay battery-friendly on mobile
      if (now - lastFrameTime < 35) return;
      lastFrameTime = now;

      ctx.clearRect(0, 0, width, height);

      if (theme === 'new_year') {
        if (now - lastBurstTime > 1450 && fireworks.length < 70) {
          spawnFireworkBurst();
          lastBurstTime = now;
        }
        for (let i = fireworks.length - 1; i >= 0; i--) {
          const p = fireworks[i];
          p.x += p.vx;
          p.y += p.vy;
          p.vx *= 0.97;
          p.vy = p.vy * 0.97 + 0.032;
          p.alpha -= p.decay;
          if (p.alpha <= 0.02) {
            fireworks.splice(i, 1);
            continue;
          }
          ctx.globalAlpha = Math.max(0, p.alpha);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        return;
      }

      for (const p of drifters) {
        p.phase += 0.045;
        p.x += p.vx + Math.sin(p.phase) * 0.22;
        p.y += p.vy;

        if (p.y > height + 10) {
          p.y = -8;
          p.x = Math.random() * width;
        } else if (p.y < -10) {
          p.y = height + 8;
          p.x = Math.random() * width;
        }
        if (p.x > width + 10) p.x = -8;
        if (p.x < -10) p.x = width + 8;

        const twinkle =
          theme === 'default' ? 0.45 + 0.55 * Math.abs(Math.sin(p.phase)) : 1;
        ctx.globalAlpha = Math.max(0.1, p.alpha * twinkle);
        ctx.fillStyle = p.color;

        if (theme === 'valentine') {
          drawHeart(p.x, p.y, p.size);
        } else {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [theme]);

  if (theme === 'none') return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 w-full h-full"
    />
  );
}
