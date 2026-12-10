"use client";

import { useEffect, useRef } from "react";
import { animate, useInView, useReducedMotion } from "framer-motion";
import { PLATFORM_STATS } from "../facts";

function CountUp({ value, decimals }: { value: number; decimals: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: "-60px" });
  const reduce = useReducedMotion();

  useEffect(() => {
    const node = ref.current;
    if (!node || !inView || reduce) return;
    const controls = animate(0, value, {
      duration: 1.4,
      ease: "easeOut",
      onUpdate: (v) => {
        node.textContent = v.toFixed(decimals);
      },
    });
    return () => controls.stop();
  }, [inView, reduce, value, decimals]);

  // Server and no-JS render the real number; the count-up only replays it.
  return <span ref={ref}>{value.toFixed(decimals)}</span>;
}

export default function ProofStrip() {
  return (
    <section aria-label="Language Metrics in numbers" className="relative z-10 -mt-14 px-4 sm:px-6 lg:px-8">
      <dl className="mx-auto grid max-w-5xl grid-cols-2 overflow-hidden rounded-[1.75rem] border border-border bg-surface shadow-lg md:grid-cols-4">
        {PLATFORM_STATS.map((stat, i) => (
          <div
            key={stat.label}
            className={`flex flex-col-reverse items-center gap-1 px-4 py-6 text-center md:py-8 ${
              i % 2 === 1 ? "border-l border-border" : ""
            } ${i >= 2 ? "border-t border-border md:border-t-0" : ""} ${i === 2 ? "md:border-l" : ""}`}
          >
            <dt className="text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">{stat.label}</dt>
            <dd className="font-display text-3xl font-semibold text-text md:text-4xl">
              <CountUp value={stat.value} decimals={stat.decimals} />
              <span className="text-gold">{stat.suffix}</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
