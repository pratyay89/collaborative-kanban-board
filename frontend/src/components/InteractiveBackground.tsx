import { useEffect, useRef } from 'react';
import { fx, type FxColor } from '../lib/fx';
import { THEME_EVENT, currentTheme } from '../hooks/useTheme';

type RGB = [number, number, number];
type Ripple = { x: number; y: number; rgb: RGB; start: number; strength: number };

const SPACING = 24;
const BASE_SIZE = 1.3;
const RIPPLE_SPEED = 0.7; // px per ms
const RIPPLE_LIFE = 1800; // ms
const RIPPLE_BAND = 56; // px
const MAX_RIPPLES = 12;
const TRAIL_LIFE = 650; // ms
const TRAIL_RADIUS = 64; // px

type TrailPoint = { x: number; y: number; t: number };

function hexToRgb(hex: string, fallback: RGB): RGB {
  const m = hex.trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!m) return fallback;
  let h = m[1]!;
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function readPalette(): Record<FxColor | 'ink', RGB> {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fb: RGB) => hexToRgb(css.getPropertyValue(name), fb);
  return {
    ink: v('--ink', [28, 35, 51]),
    accent: v('--cobalt', [53, 83, 224]),
    danger: v('--danger', [201, 58, 44]),
    backlog: v('--lane-backlog', [138, 147, 168]),
    todo: v('--lane-todo', [91, 124, 250]),
    in_progress: v('--lane-in_progress', [242, 179, 61]),
    done: v('--lane-done', [47, 163, 107]),
  };
}

const rgba = ([r, g, b]: RGB, a: number) => `rgba(${r},${g},${b},${a})`;
const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/**
 * A field of dots behind the board that responds to what happens on it:
 *  - dots swell and lean away from the cursor, under a glow tinted by the column you're over;
 *  - the glow widens while you drag a card;
 *  - dropping a card sends a ripple in its new column's colour;
 *  - other people's changes ripple out from the card they touched;
 *  - clicking empty space sends a small ripple.
 * It only animates while something is moving, and is static for reduced-motion users.
 */
export function InteractiveBackground() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
    let reduced = reduceQuery.matches;
    let palette = readPalette();
    let dark = currentTheme() === 'dark';

    let width = 0;
    let height = 0;
    let raf = 0;
    const ripples: Ripple[] = [];
    const trail: TrailPoint[] = [];
    const pointer = { x: -1e4, y: -1e4, tx: -1e4, ty: -1e4, active: false };
    let glow = 0; // 0..1 spotlight strength
    let drag = 0; // 0..1 drag emphasis
    let dragTarget = 0;
    let tint: RGB = palette.accent;
    let tintTarget: RGB = palette.accent;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      schedule();
    };

    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };

    const draw = (now: number) => {
      raf = 0;
      let animating = false;

      // Ease toward targets.
      if (!reduced) {
        const ease = (from: number, to: number, k: number) => {
          const next = from + (to - from) * k;
          if (Math.abs(to - next) > 0.002) animating = true;
          return Math.abs(to - next) > 0.002 ? next : to;
        };
        pointer.x = ease(pointer.x, pointer.tx, 0.22);
        pointer.y = ease(pointer.y, pointer.ty, 0.22);
        glow = ease(glow, pointer.active ? 1 : 0, 0.08);
        drag = ease(drag, dragTarget, 0.12);
        tint = [
          ease(tint[0], tintTarget[0], 0.1),
          ease(tint[1], tintTarget[1], 0.1),
          ease(tint[2], tintTarget[2], 0.1),
        ];
      }
      for (let i = ripples.length - 1; i >= 0; i--) {
        if (now - ripples[i]!.start > RIPPLE_LIFE) ripples.splice(i, 1);
      }
      if (ripples.length) animating = true;
      while (trail.length && now - trail[0]!.t > TRAIL_LIFE) trail.shift();
      if (trail.length) animating = true;

      ctx.clearRect(0, 0, width, height);
      const px = pointer.x;
      const py = pointer.y;

      // Soft glow under the cursor.
      if (glow > 0.01) {
        const r = 340 + 180 * drag;
        const g = ctx.createRadialGradient(px, py, 0, px, py, r);
        const strength = (dark ? 0.26 : 0.22) * glow + 0.1 * drag;
        g.addColorStop(0, rgba(tint, strength));
        g.addColorStop(0.55, rgba(tint, strength * 0.35));
        g.addColorStop(1, rgba(tint, 0));
        ctx.fillStyle = g;
        ctx.fillRect(px - r, py - r, r * 2, r * 2);
      }

      // Ripple rings.
      const live = ripples.map((rp) => {
        // rAF timestamps can be slightly older than performance.now() at creation.
        const age = Math.max(0, now - rp.start);
        const life = Math.max(0, 1 - age / RIPPLE_LIFE);
        return { ...rp, radius: age * RIPPLE_SPEED, life: life * life };
      });
      for (const rp of live) {
        // A leading ring and a softer echo behind it.
        for (const [scale, alpha, w] of [
          [1, 0.5, 2.5],
          [0.72, 0.22, 1.5],
        ] as const) {
          ctx.beginPath();
          ctx.arc(rp.x, rp.y, rp.radius * scale, 0, Math.PI * 2);
          ctx.strokeStyle = rgba(rp.rgb, alpha * rp.life * rp.strength);
          ctx.lineWidth = w + 2.5 * rp.life;
          ctx.stroke();
        }
      }

      // Dot field. Unaffected dots are batched into one path.
      const baseAlpha = dark ? 0.28 : 0.24;
      const reach = 200 + 100 * drag;
      // Bounding box of the cursor trail, to skip the trail test for far dots.
      let tx0 = Infinity,
        ty0 = Infinity,
        tx1 = -Infinity,
        ty1 = -Infinity;
      for (const t of trail) {
        tx0 = Math.min(tx0, t.x - TRAIL_RADIUS);
        ty0 = Math.min(ty0, t.y - TRAIL_RADIUS);
        tx1 = Math.max(tx1, t.x + TRAIL_RADIUS);
        ty1 = Math.max(ty1, t.y + TRAIL_RADIUS);
      }
      const trailR2 = TRAIL_RADIUS * TRAIL_RADIUS;
      const reach2 = reach * reach;
      const offsetY = -((window.scrollY * 0.3) % SPACING);
      const offsetX = (width % SPACING) / 2;
      ctx.beginPath();
      ctx.fillStyle = rgba(palette.ink, baseAlpha);
      const special: Array<[number, number, number, string]> = [];
      for (let y = offsetY + SPACING / 2; y < height + SPACING; y += SPACING) {
        for (let x = offsetX; x < width + SPACING; x += SPACING) {
          let size = BASE_SIZE;
          let ox = 0;
          let oy = 0;
          let heat = 0;
          let color: RGB = tint;
          let colorWeight = 0;

          if (glow > 0.01) {
            const dx = x - px;
            const dy = y - py;
            const d2 = dx * dx + dy * dy;
            if (d2 < reach2) {
              const d = Math.sqrt(d2) || 1;
              const f = (1 - d / reach) ** 2 * glow;
              size += (2.6 + drag) * f;
              const push = f * (12 + 8 * drag);
              ox += (dx / d) * push;
              oy += (dy / d) * push;
              heat += f;
              colorWeight = f;
            }
          }
          if (x >= tx0 && x <= tx1 && y >= ty0 && y <= ty1) {
            let best = 0;
            for (const t of trail) {
              const dx = x - t.x;
              const dy = y - t.y;
              const d2 = dx * dx + dy * dy;
              if (d2 < trailR2) {
                const k = (1 - Math.sqrt(d2) / TRAIL_RADIUS) * Math.min(1, Math.max(0, 1 - (now - t.t) / TRAIL_LIFE));
                if (k > best) best = k;
              }
            }
            if (best > 0) {
              size += 1.6 * best;
              heat += 0.8 * best;
              if (best > colorWeight) {
                color = tint;
                colorWeight = best;
              }
            }
          }
          for (const rp of live) {
            const dx = x - rp.x;
            const dy = y - rp.y;
            const d = Math.sqrt(dx * dx + dy * dy) || 1;
            const band = Math.abs(d - rp.radius);
            if (band < RIPPLE_BAND) {
              const k = (1 - band / RIPPLE_BAND) * rp.life * rp.strength;
              size += 3 * k;
              ox += (dx / d) * 10 * k;
              oy += (dy / d) * 10 * k;
              heat += k;
              if (k > colorWeight) {
                color = rp.rgb;
                colorWeight = k;
              }
            }
          }

          if (heat < 0.02) {
            ctx.moveTo(x + BASE_SIZE, y);
            ctx.arc(x, y, BASE_SIZE, 0, Math.PI * 2);
          } else {
            const alpha = Math.min(0.95, baseAlpha + 0.7 * heat);
            special.push([x + ox, y + oy, size, rgba(mix(palette.ink, color, Math.min(1, colorWeight * 1.6)), alpha)]);
          }
        }
      }
      ctx.fill();
      for (const [x, y, s, fill] of special) {
        ctx.beginPath();
        ctx.fillStyle = fill;
        ctx.arc(x, y, s, 0, Math.PI * 2);
        ctx.fill();
      }

      if (animating && !document.hidden) schedule();
    };

    const laneUnder = (target: EventTarget | null): RGB => {
      const col = target instanceof Element ? target.closest('.column') : null;
      if (col) {
        for (const key of ['todo', 'in_progress', 'done', 'backlog'] as const) {
          if (col.classList.contains(`column--${key}`)) return palette[key];
        }
      }
      return palette.accent;
    };

    const onMove = (e: PointerEvent) => {
      if (reduced) return;
      pointer.tx = e.clientX;
      pointer.ty = e.clientY;
      const last = trail[trail.length - 1];
      if (!last || Math.abs(last.x - e.clientX) + Math.abs(last.y - e.clientY) > 8) {
        trail.push({ x: e.clientX, y: e.clientY, t: performance.now() });
        if (trail.length > 48) trail.shift();
      }
      if (!pointer.active) {
        pointer.x = e.clientX;
        pointer.y = e.clientY;
      }
      pointer.active = true;
      tintTarget = laneUnder(e.target);
      schedule();
    };
    const onLeave = (e: PointerEvent) => {
      if (e.relatedTarget === null || e.pointerType === 'touch') {
        pointer.active = false;
        schedule();
      }
    };
    const onDown = (e: PointerEvent) => {
      if (reduced) return;
      const t = e.target as Element | null;
      if (
        t?.closest(
          '.column__item, button, a, input, select, textarea, label, summary, .drawer-layer, .toast, .sim__panel',
        )
      )
        return;
      addRipple(e.clientX, e.clientY, laneUnder(t), 0.75);
    };

    const addRipple = (x: number, y: number, rgb: RGB, strength: number) => {
      if (reduced) return;
      ripples.push({ x, y, rgb, start: performance.now(), strength: Math.min(1.5, Math.max(0.2, strength)) });
      if (ripples.length > MAX_RIPPLES) ripples.shift();
      schedule();
    };

    const unsubscribe = fx.subscribe((event) => {
      if (event.kind === 'ripple') addRipple(event.x, event.y, palette[event.color], event.strength);
      else {
        dragTarget = event.active ? 1 : 0;
        schedule();
      }
    });

    const onScheme = () => {
      // CSS variables switch with the theme; read them after styles apply.
      requestAnimationFrame(() => {
        palette = readPalette();
        dark = currentTheme() === 'dark';
        tint = tintTarget = palette.accent;
        schedule();
      });
    };
    const onReduce = () => {
      reduced = reduceQuery.matches;
      if (reduced) {
        ripples.length = 0;
        pointer.active = false;
        glow = 0;
        drag = 0;
      }
      schedule();
    };
    const onVisible = () => {
      if (!document.hidden) schedule();
    };

    resize();
    window.addEventListener('resize', resize);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    document.documentElement.addEventListener('pointerleave', onLeave);
    window.addEventListener('pointerout', onLeave);
    document.addEventListener('visibilitychange', onVisible);
    darkQuery.addEventListener('change', onScheme);
    window.addEventListener(THEME_EVENT, onScheme);
    reduceQuery.addEventListener('change', onReduce);

    return () => {
      cancelAnimationFrame(raf);
      unsubscribe();
      window.removeEventListener('resize', resize);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      document.documentElement.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('pointerout', onLeave);
      document.removeEventListener('visibilitychange', onVisible);
      darkQuery.removeEventListener('change', onScheme);
      window.removeEventListener(THEME_EVENT, onScheme);
      reduceQuery.removeEventListener('change', onReduce);
    };
  }, []);

  return <canvas ref={canvasRef} className="fx-canvas" aria-hidden="true" />;
}
