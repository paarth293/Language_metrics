"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Gauge, Target, TrendingUp } from "lucide-react";
import { cn } from "@/lib/cn";
import type { LevelTrack } from "../level-tracks";
import { Flag } from "./Flag";
import { Eyebrow, Reveal, SectionHeading } from "./primitives";

export default function LevelExplorer({ tracks, languageCount }: { tracks: LevelTrack[]; languageCount: number }) {
  const [trackIndex, setTrackIndex] = useState(0);
  const [stepIndex, setStepIndex] = useState(2);
  const track = tracks[trackIndex];
  if (!track) return null;
  const steps = track.steps;
  const step = steps[Math.min(stepIndex, steps.length - 1)];
  const position = Math.min(stepIndex, steps.length - 1);

  return (
    <section id="students" className="relative scroll-mt-20 overflow-hidden border-y border-border bg-surface-2 py-24 md:py-32">
      <div aria-hidden="true" className="absolute -right-40 top-10 h-[28rem] w-[28rem] rounded-full bg-gold/10 blur-3xl" />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow={<Eyebrow tone="gold" icon={<Gauge className="h-3.5 w-3.5" />}>Progress you can measure</Eyebrow>}
          title={
            <>
              Every lesson moves a level <span className="font-script text-[1.15em] font-normal text-gold">you can name.</span>
            </>
          }
          lead={`We track your level on the official scale for each of our ${languageCount} languages — CEFR for most, JLPT for Japanese, HSK for Mandarin, TOPIK for Korean — so progress is a fact, not a feeling.`}
        />

        <Reveal>
          <div role="group" aria-label="Pick a language" className="mx-auto mb-10 flex max-w-4xl flex-wrap justify-center gap-2">
            {tracks.map((t, i) => (
              <button
                key={t.language}
                type="button"
                aria-pressed={i === trackIndex}
                onClick={() => {
                  setTrackIndex(i);
                  setStepIndex(Math.min(2, t.steps.length - 1));
                }}
                className={cn(
                  "flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold transition-all focus-ring",
                  i === trackIndex
                    ? "border-navy bg-navy text-cream shadow-md dark:border-gold dark:bg-gold dark:text-navy"
                    : "border-border bg-surface text-text-muted hover:-translate-y-0.5 hover:border-border-strong hover:text-text",
                )}
              >
                <Flag emoji={t.flag} size={18} />
                {t.language}
              </button>
            ))}
          </div>
        </Reveal>

        <Reveal delay={0.1}>
          <div className="mx-auto grid max-w-6xl gap-6 rounded-[2rem] border border-border bg-surface p-5 shadow-lg sm:p-8 lg:grid-cols-[1.35fr_1fr] lg:gap-10 lg:p-10">
            {/* Staircase */}
            <div>
              <div className="mb-6 flex items-center justify-between">
                <p className="flex items-center gap-2 text-sm font-semibold text-text-muted">
                  <Flag emoji={track.flag} size={20} />
                  {track.language} · <span className="text-text">{track.system}</span> scale
                </p>
                <p className="hidden text-xs text-text-subtle sm:block">Select a level</p>
              </div>
              <div role="radiogroup" aria-label={`${track.language} levels`} className="flex h-56 items-end gap-1.5 sm:h-64 sm:gap-3">
                {steps.map((s, i) => {
                  const selected = i === position;
                  const passed = i < position;
                  return (
                    <button
                      key={`${track.language}-${s.code}`}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      aria-label={`${s.code} — ${s.name}`}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => setStepIndex(i)}
                      onKeyDown={(e) => {
                        const delta = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowDown" ? -1 : 0;
                        if (!delta) return;
                        e.preventDefault();
                        const next = Math.max(0, Math.min(steps.length - 1, position + delta));
                        setStepIndex(next);
                        (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
                      }}
                      className="group flex h-full flex-1 flex-col items-stretch justify-end gap-2 rounded-xl focus-ring"
                    >
                      <motion.span
                        layout
                        initial={false}
                        animate={{ height: `${22 + (i / Math.max(1, steps.length - 1)) * 70}%` }}
                        transition={{ type: "spring", stiffness: 160, damping: 22 }}
                        className={cn(
                          "relative block w-full rounded-t-xl transition-colors",
                          selected
                            ? "bg-gold shadow-glow-gold"
                            : passed
                              ? "bg-brand"
                              : "bg-surface-inset ring-1 ring-inset ring-border group-hover:bg-brand-subtle",
                        )}
                      >
                        {selected && (
                          <motion.span
                            layoutId="level-marker"
                            className="absolute -top-9 left-1/2 grid h-7 w-7 -translate-x-1/2 place-items-center rounded-full bg-navy text-cream shadow-md dark:bg-gold dark:text-navy"
                          >
                            <Target className="h-3.5 w-3.5" />
                          </motion.span>
                        )}
                      </motion.span>
                      <span
                        className={cn(
                          "truncate text-center text-[10px] font-bold sm:text-xs",
                          selected ? "text-gold-strong" : passed ? "text-text" : "text-text-subtle",
                        )}
                      >
                        {s.code}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Level detail */}
            <div className="flex flex-col justify-between rounded-[1.5rem] bg-surface-inset p-6 sm:p-8">
              <AnimatePresence mode="wait">
                <motion.div
                  key={`${track.language}-${step.code}`}
                  initial={{ opacity: 0, x: 12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -12 }}
                  transition={{ duration: 0.25 }}
                  aria-live="polite"
                >
                  <p className="text-xs font-bold uppercase tracking-[0.16em] text-text-muted">
                    Level {position + 1} of {steps.length}
                  </p>
                  <p className="mt-3 font-display text-5xl font-semibold text-text">{step.code}</p>
                  <p className="mt-1 font-script text-2xl text-gold">{step.name}</p>
                  <p className="mt-4 text-base leading-relaxed text-text-muted">{step.description}</p>
                </motion.div>
              </AnimatePresence>
              <div className="mt-8 space-y-2 border-t border-border pt-6 text-sm text-text-muted">
                <p className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 shrink-0 text-trust" /> Your teacher sees your level on their student list.
                </p>
                <p className="flex items-center gap-2">
                  <Target className="h-4 w-4 shrink-0 text-gold" /> Your dashboard shows where you stand and what&apos;s next.
                </p>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
