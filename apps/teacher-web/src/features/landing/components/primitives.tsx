"use client";

import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/cn";

type Tone = "brand" | "gold" | "trust";

const EYEBROW_TONE: Record<Tone, string> = {
  brand: "border-brand-muted/40 bg-brand-subtle text-brand",
  gold: "border-gold/35 bg-gold-pale text-gold-strong",
  trust: "border-trust-muted/40 bg-trust-subtle text-trust-hover dark:text-trust",
};

export function Eyebrow({ children, tone = "brand", icon }: { children: ReactNode; tone?: Tone; icon?: ReactNode }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 rounded-full border px-3.5 py-1 text-[11px] font-bold uppercase tracking-[0.16em]",
        EYEBROW_TONE[tone],
      )}
    >
      {icon}
      {children}
    </span>
  );
}

/** Fades content up once as it scrolls into view. MotionConfig on the page turns this off for reduced motion. */
export function Reveal({ children, delay = 0, className }: { children: ReactNode; delay?: number; className?: string }) {
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-80px" }}
      transition={{ duration: 0.6, delay, ease: [0.2, 0.8, 0.2, 1] }}
    >
      {children}
    </motion.div>
  );
}

export function SectionHeading({
  eyebrow,
  title,
  lead,
  align = "center",
  invert = false,
}: {
  eyebrow: ReactNode;
  title: ReactNode;
  lead?: ReactNode;
  align?: "center" | "left";
  invert?: boolean;
}) {
  return (
    <Reveal className={cn("mb-12 md:mb-16", align === "center" ? "mx-auto max-w-3xl text-center" : "max-w-2xl")}>
      <div className="mb-5">{eyebrow}</div>
      <h2
        className={cn(
          "font-display text-[clamp(1.9rem,4.2vw,3.25rem)] font-semibold leading-[1.08] tracking-tight text-balance",
          invert ? "text-cream" : "text-text",
        )}
      >
        {title}
      </h2>
      {lead && (
        <p className={cn("mt-5 text-base md:text-lg text-balance", invert ? "text-cream/75" : "text-text-muted")}>{lead}</p>
      )}
    </Reveal>
  );
}

/** Marks a mock of the product so nobody mistakes sample data for real people or numbers. */
export function PreviewTag({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border border-border bg-surface-inset px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-text-muted",
        className,
      )}
    >
      Preview
    </span>
  );
}

/** A gold, hand-drawn underline in the brand's script spirit. */
export function Scribble({ children }: { children: ReactNode }) {
  return (
    <span className="relative inline-block whitespace-nowrap">
      <span className="relative z-10">{children}</span>
      <svg
        aria-hidden="true"
        viewBox="0 0 200 14"
        preserveAspectRatio="none"
        className="absolute -bottom-1.5 left-0 z-0 h-3 w-full text-gold"
      >
        <motion.path
          d="M2 9 C 40 3, 80 3, 118 7 S 178 12, 198 5"
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinecap="round"
          initial={{ pathLength: 0 }}
          whileInView={{ pathLength: 1 }}
          viewport={{ once: true }}
          transition={{ duration: 0.9, delay: 0.4, ease: "easeInOut" }}
        />
      </svg>
    </span>
  );
}
