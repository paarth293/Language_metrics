"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import { cn } from "@/lib/cn";
import { GREETINGS } from "./greetings";

type Vec = [number, number, number];

/** Evenly spread points over a unit sphere (Fibonacci lattice). */
function sphere(count: number, squash = 1): Vec[] {
  const golden = Math.PI * (3 - Math.sqrt(5));
  return Array.from({ length: count }, (_, i) => {
    const y = (1 - ((i + 0.5) / count) * 2) * squash;
    const r = Math.sqrt(1 - y * y);
    return [Math.sin(golden * i) * r, y, Math.cos(golden * i) * r];
  });
}

const WORD_POINTS = sphere(GREETINGS.length, 0.88);
const DOTS = sphere(720);
/** Resting lean of the globe, in radians. */
const REST_TILT = 0.25;

function rotate([x, y, z]: Vec, spin: number, tilt: number): Vec {
  const x1 = x * Math.cos(spin) + z * Math.sin(spin);
  const z1 = z * Math.cos(spin) - x * Math.sin(spin);
  return [x1, y * Math.cos(tilt) - z1 * Math.sin(tilt), y * Math.sin(tilt) + z1 * Math.cos(tilt)];
}

/**
 * A draggable globe made of greetings. It turns the selected language to face
 * the visitor. Purely a pointer toy: keyboard and screen-reader users pick
 * languages with the buttons next to it, so the globe is hidden from them.
 */
export default function Globe({ selected, onSelect }: { selected: number; onSelect: (index: number) => void }) {
  const reduce = useReducedMotion();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const words = useRef<(HTMLButtonElement | null)[]>([]);
  const spin = useRef(0);
  const tilt = useRef(REST_TILT);
  const targetTilt = useRef(REST_TILT);
  const target = useRef<number | null>(null);
  const drag = useRef<{ x: number; moved: number } | null>(null);
  const picked = useRef(selected);

  useEffect(() => {
    picked.current = selected;
    const [x, y, z] = WORD_POINTS[selected];
    // Lean the globe so the word lands in the middle, then take the shortest turn to it.
    targetTilt.current = Math.atan2(y, Math.hypot(x, z));
    const wanted = -Math.atan2(x, z);
    const delta = Math.atan2(Math.sin(wanted - spin.current), Math.cos(wanted - spin.current));
    target.current = spin.current + delta;
  }, [selected]);

  useEffect(() => {
    const el = box.current;
    const cv = canvas.current;
    if (!el || !cv) return;
    const ctx = cv.getContext?.("2d") ?? null;
    let size = 0;
    let frame = 0;
    let raf = 0;
    let visible = true;
    let ink = "#231d5e";
    let gold = "#c7982f";

    const resize = () => {
      size = el.clientWidth;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = size * dpr;
      cv.height = size * dpr;
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const draw = () => {
      // Follow the light/dark toggle without re-reading styles every frame.
      if (frame++ % 30 === 0) {
        const css = getComputedStyle(el);
        ink = css.getPropertyValue("--text").trim() || ink;
        gold = css.getPropertyValue("--brand-gold").trim() || gold;
      }
      if (target.current !== null) {
        spin.current += (target.current - spin.current) * 0.06;
        if (Math.abs(target.current - spin.current) < 0.002) target.current = null;
      } else if (!drag.current && !reduce) {
        spin.current += 0.0012;
        targetTilt.current += (REST_TILT - targetTilt.current) * 0.004;
      }
      tilt.current += (targetTilt.current - tilt.current) * 0.06;
      const c = size / 2;
      const radius = size * 0.4;

      if (ctx) {
        ctx.clearRect(0, 0, size, size);
        for (const p of DOTS) {
          const [x, y, z] = rotate(p, spin.current, tilt.current);
          ctx.globalAlpha = z > 0 ? 0.14 + z * 0.34 : 0.07;
          ctx.fillStyle = z > 0.55 ? gold : ink;
          ctx.beginPath();
          ctx.arc(c + x * radius, c - y * radius, z > 0 ? 1.1 + z * 0.9 : 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
        // Two flight paths circling the globe.
        ctx.globalAlpha = 0.45;
        ctx.strokeStyle = gold;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 7]);
        ctx.lineDashOffset = reduce ? 0 : -frame * 0.35;
        for (const [rx, ry, turn] of [[1.2, 0.34, -0.38], [1.13, 0.5, 0.55]]) {
          ctx.beginPath();
          ctx.ellipse(c, c, radius * rx, radius * ry, turn, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }

      WORD_POINTS.forEach((p, i) => {
        const node = words.current[i];
        if (!node) return;
        const [x, y, z] = rotate(p, spin.current, tilt.current);
        const depth = (z + 1) / 2;
        const on = i === picked.current;
        const scale = (0.55 + depth * 0.6) * (on ? 1.45 : 1);
        node.style.transform = `translate(-50%,-50%) translate(${x * radius * 1.04}px, ${-y * radius * 1.04}px) scale(${scale})`;
        node.style.opacity = on ? "1" : String(Math.max(0.08, depth * depth));
        node.style.zIndex = String(on ? 200 : Math.round(depth * 100));
        node.style.pointerEvents = z > 0 ? "auto" : "none";
      });
    };

    const loop = () => {
      if (visible) draw();
      raf = requestAnimationFrame(loop);
    };

    resize();
    draw();
    raf = requestAnimationFrame(loop);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    ro?.observe(el);
    const io = typeof IntersectionObserver !== "undefined"
      ? new IntersectionObserver((entries) => { visible = entries[0]?.isIntersecting ?? true; })
      : null;
    io?.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      io?.disconnect();
    };
  }, [reduce]);

  return (
    <div
      ref={box}
      aria-hidden="true"
      className="relative aspect-square w-full cursor-grab touch-pan-y select-none active:cursor-grabbing"
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, moved: 0 };
        target.current = null;
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const dx = e.clientX - drag.current.x;
        drag.current = { x: e.clientX, moved: drag.current.moved + Math.abs(dx) };
        spin.current += dx * 0.006;
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerLeave={() => (drag.current = null)}
    >
      <div className="absolute inset-[10%] rounded-full bg-[radial-gradient(circle_at_32%_28%,var(--surface),var(--brand-gold-pale)_55%,transparent_75%)] shadow-[0_40px_90px_-30px_rgba(35,29,94,.45),inset_-30px_-40px_80px_rgba(80,70,200,.16)]" />
      <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
      {GREETINGS.map((g, i) => (
        <button
          key={g.language}
          ref={(node) => {
            words.current[i] = node;
          }}
          type="button"
          tabIndex={-1}
          onClick={() => onSelect(i)}
          className={cn(
            "absolute left-1/2 top-1/2 whitespace-nowrap rounded-full px-3 py-1 text-sm font-bold opacity-0 transition-colors sm:text-base",
            i === selected
              ? "bg-gold text-[var(--primitive-indigo-950)] shadow-glow-gold"
              : "border border-border bg-surface/90 text-text shadow-sm hover:border-gold",
          )}
        >
          {g.word}
        </button>
      ))}
    </div>
  );
}
