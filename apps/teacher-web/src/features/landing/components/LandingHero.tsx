"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion, useScroll, useTransform } from "framer-motion";
import { ArrowRight, BadgeCheck, CalendarClock, CircleDot, Lock, PenLine, ShieldCheck, Star, Video } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { CANCEL_WINDOW_HOURS, DEMO_CLASS, PLATFORM_STATS } from "../facts";
import { Flag } from "./Flag";
import { PreviewTag, Scribble } from "./primitives";

const RATING = PLATFORM_STATS[3];

const GREETINGS = [
  { word: "Bonjour", className: "top-[14%] left-[6%] text-4xl text-gold" },
  { word: "你好", className: "top-[8%] left-[44%] text-3xl text-accent" },
  { word: "Hola", className: "bottom-[24%] left-[4%] text-4xl text-text-subtle" },
  { word: "नमस्ते", className: "bottom-[10%] left-[38%] text-4xl text-gold" },
  { word: "こんにちは", className: "top-[30%] left-[30%] text-2xl text-text-subtle" },
  { word: "Ciao", className: "bottom-[6%] right-[8%] text-3xl text-accent" },
  { word: "안녕하세요", className: "top-[6%] right-[6%] text-3xl text-text-subtle" },
  { word: "مرحبا", className: "bottom-[38%] left-[46%] text-3xl text-accent" },
];

const TICKER = ["Japanese", "Spanish", "French", "Korean", "German", "Mandarin", "Arabic", "Hindi"];

const fadeUp = {
  hidden: { opacity: 0, y: 18 },
  visible: (i: number) => ({ opacity: 1, y: 0, transition: { delay: 0.08 * i, duration: 0.55, ease: [0.2, 0.8, 0.2, 1] as const } }),
};

function LanguageTicker() {
  const reduce = useReducedMotion();
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (reduce) return;
    const id = window.setInterval(() => setIndex((i) => (i + 1) % TICKER.length), 2200);
    return () => window.clearInterval(id);
  }, [reduce]);

  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface/70 py-1 pl-1.5 pr-3.5 text-xs font-semibold text-text-muted shadow-sm backdrop-blur">
      <span className="inline-flex items-center gap-1.5 rounded-full bg-trust-subtle px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-trust-hover dark:text-trust">
        <span className="relative flex h-1.5 w-1.5">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-trust opacity-60 motion-reduce:hidden" />
          <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-trust" />
        </span>
        Live
      </span>
      <span>1-on-1 classes in</span>
      <span className="relative inline-flex h-4 min-w-[5.5rem] overflow-hidden text-text" aria-live="off">
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={TICKER[index]}
            initial={{ y: 14, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -14, opacity: 0 }}
            transition={{ duration: 0.35 }}
            className="absolute left-0"
          >
            {TICKER[index]}
          </motion.span>
        </AnimatePresence>
      </span>
    </span>
  );
}

/** A composed picture of the product: progress, the next class, and a recorded lesson. */
function ProductCollage() {
  const reduce = useReducedMotion();
  const [tilt, setTilt] = useState({ x: 0, y: 0 });
  const ladder = ["N5", "N4", "N3", "N2", "N1"];
  const current = 1;

  return (
    <div
      className="relative mx-auto w-full max-w-[30rem]"
      onMouseMove={(e) => {
        if (reduce) return;
        const r = e.currentTarget.getBoundingClientRect();
        setTilt({ x: (e.clientX - r.left) / r.width - 0.5, y: (e.clientY - r.top) / r.height - 0.5 });
      }}
      onMouseLeave={() => setTilt({ x: 0, y: 0 })}
      aria-hidden="true"
    >
      <div className="absolute -inset-6 rounded-[2.5rem] bg-gradient-to-tr from-gold/25 via-transparent to-accent/20 blur-2xl" />

      {/* Main card: level progress */}
      <motion.div
        initial={{ opacity: 0, y: 30, rotate: -2 }}
        animate={{ opacity: 1, y: 0, rotate: 0, rotateX: tilt.y * -6, rotateY: tilt.x * 8 }}
        transition={{ type: "spring", stiffness: 120, damping: 20, delay: 0.2 }}
        style={{ transformPerspective: 1200 }}
        className="relative rounded-[1.75rem] border border-border-strong bg-surface/90 p-6 shadow-lg backdrop-blur-md"
      >
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-brand-subtle">
              <Flag emoji="🇯🇵" size={24} />
            </span>
            <div>
              <p className="text-sm font-bold text-text">Japanese</p>
              <p className="text-xs text-text-muted">JLPT track · goal N3</p>
            </div>
          </div>
          <PreviewTag />
        </div>

        <div className="flex h-28 items-end gap-2">
          {ladder.map((level, i) => {
            const done = i < current;
            const active = i === current;
            return (
              <div key={level} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
                <motion.div
                  initial={{ height: 0 }}
                  animate={{ height: `${28 + i * 16}%` }}
                  transition={{ delay: 0.5 + i * 0.08, duration: 0.6, ease: "easeOut" }}
                  className={`w-full rounded-t-xl ${done ? "bg-brand" : active ? "bg-gold shadow-glow-gold" : "bg-surface-inset ring-1 ring-inset ring-border"}`}
                />
                <span className={`text-[11px] font-bold ${active ? "text-gold-strong" : done ? "text-text" : "text-text-subtle"}`}>{level}</span>
              </div>
            );
          })}
        </div>

        <div className="mt-5 flex items-center justify-between rounded-2xl bg-surface-inset px-4 py-3 text-sm">
          <span className="text-text-muted">You are here</span>
          <span className="font-display text-lg font-semibold text-text">N4 <span className="text-text-subtle">→</span> N3</span>
        </div>
      </motion.div>

      {/* Floating: next class */}
      <motion.div
        initial={{ opacity: 0, x: -30 }}
        animate={{ opacity: 1, x: tilt.x * -14, y: tilt.y * -10 }}
        transition={{ type: "spring", stiffness: 90, damping: 18, delay: 0.55 }}
        className="absolute -left-4 -top-16 w-60 rounded-2xl border border-border bg-surface p-4 shadow-md sm:-left-14"
      >
        <div className="flex items-center gap-3">
          <span className="relative grid h-10 w-10 place-items-center rounded-full bg-gradient-to-br from-accent to-brand text-sm font-bold text-white">
            AK
            <BadgeCheck className="absolute -bottom-1 -right-1 h-4 w-4 rounded-full bg-surface text-trust" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-text">Next class · 18:30</p>
            <p className="flex items-center gap-1 text-xs text-text-muted">
              <CalendarClock className="h-3 w-3" /> Shown in your time zone
            </p>
          </div>
        </div>
      </motion.div>

      {/* Floating: recorded lesson */}
      <motion.div
        initial={{ opacity: 0, x: 30 }}
        animate={{ opacity: 1, x: tilt.x * 16, y: tilt.y * 12 }}
        transition={{ type: "spring", stiffness: 90, damping: 18, delay: 0.75 }}
        className="absolute -bottom-10 -right-3 w-64 rounded-2xl border border-border bg-surface p-4 shadow-md sm:-right-10"
      >
        <div className="mb-2 flex items-center justify-between text-xs font-bold">
          <span className="flex items-center gap-1.5 text-alert"><CircleDot className="h-3.5 w-3.5" /> Recorded</span>
          <span className="text-text-subtle">Lesson 12 · 58 min</span>
        </div>
        <p className="flex items-center gap-2 text-sm text-text">
          <PenLine className="h-4 w-4 text-accent" /> Whiteboard notes saved
        </p>
      </motion.div>
    </div>
  );
}

export default function LandingHero() {
  const reduce = useReducedMotion();
  const { scrollY } = useScroll();
  const drift = useTransform(scrollY, [0, 800], [0, reduce ? 0 : -120]);

  return (
    <section className="relative isolate flex min-h-[100dvh] flex-col overflow-hidden bg-bg pb-24 pt-28 text-text lg:pt-20">
      {/* Aurora wash, as on the rest of the brand */}
      <div aria-hidden="true" className="absolute inset-0 -z-10 transform-gpu overflow-hidden">
        <div className="absolute left-[-10%] top-[-12%] h-[55%] w-[55%] rounded-full bg-gold/15 blur-3xl" />
        <div className="absolute right-[-12%] top-[18%] h-[45%] w-[45%] rounded-full bg-accent/15 blur-3xl" />
        <div className="absolute bottom-[-25%] left-[25%] h-[60%] w-[60%] rounded-full bg-navy/10 blur-3xl" />
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_1px_1px,var(--border)_1px,transparent_0)] [background-size:28px_28px] [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)]" />
      </div>

      <motion.div aria-hidden="true" style={{ y: drift }} className="pointer-events-none absolute inset-0 -z-10 hidden select-none opacity-[0.18] sm:block">
        {GREETINGS.map((g, i) => (
          <span key={g.word} className={`absolute font-script animate-float-drift motion-reduce:animate-none ${g.className}`} style={{ animationDelay: `${i * 0.6}s` }}>
            {g.word}
          </span>
        ))}
      </motion.div>

      <div className="mx-auto my-auto grid w-full max-w-7xl items-center gap-20 px-4 sm:px-6 lg:grid-cols-[1.15fr_0.85fr] lg:gap-12 lg:px-8">
        <div className="text-center lg:text-left">
          <motion.div custom={0} initial="hidden" animate="visible" variants={fadeUp} className="mb-5">
            <LanguageTicker />
          </motion.div>

          <motion.p custom={1} initial="hidden" animate="visible" variants={fadeUp} className="mb-2 font-script text-2xl text-gold">
            Language learning, reimagined.
          </motion.p>

          <motion.h1
            custom={2}
            initial="hidden"
            animate="visible"
            variants={fadeUp}
            className="font-display text-[clamp(2.35rem,5vw,4.1rem)] font-semibold leading-[1.04] tracking-tight text-balance"
          >
            Speak a new language.{" "}
            <span className="text-brand dark:text-gold">
              <Scribble>Measure</Scribble> every step.
            </span>
          </motion.h1>

          <motion.p
            custom={3}
            initial="hidden"
            animate="visible"
            variants={fadeUp}
            className="mx-auto mt-6 max-w-xl text-base text-text-muted text-balance sm:text-lg lg:mx-0"
          >
            Live 1-on-1 classes with teachers we interview ourselves, held in our own private classroom, with your level tracked on the
            official scale for your language — from your first word to fluency.
          </motion.p>

          <motion.div
            custom={4}
            initial="hidden"
            animate="visible"
            variants={fadeUp}
            className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center lg:justify-start"
          >
            <Button asChild variant="gold" size="lg" className="group h-12 px-7 text-base shadow-glow-gold">
              <Link href="/register/student">
                Find your teacher
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
            </Button>
            <Button asChild variant="outline" size="lg" className="h-12 bg-surface/60 px-7 text-base backdrop-blur-md">
              <Link href="/register/teacher">Teach with us</Link>
            </Button>
          </motion.div>

          <motion.p custom={5} initial="hidden" animate="visible" variants={fadeUp} className="mt-4 text-sm text-text-muted">
            First class: a {DEMO_CLASS.minutes}-minute demo for ₹{DEMO_CLASS.coins} · cancel free up to {CANCEL_WINDOW_HOURS} hours before
          </motion.p>

          <motion.ul
            custom={6}
            initial="hidden"
            animate="visible"
            variants={fadeUp}
            className="mt-8 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs font-semibold text-text-muted lg:justify-start"
          >
            <li className="flex items-center gap-1.5"><ShieldCheck className="h-4 w-4 text-trust" /> Every teacher verified</li>
            <li className="flex items-center gap-1.5"><Video className="h-4 w-4 text-accent" /> Our own live classroom</li>
            <li className="flex items-center gap-1.5"><Lock className="h-4 w-4 text-gold" /> Contact details never shared</li>
            <li className="flex items-center gap-1.5"><Star className="h-4 w-4 fill-gold text-gold" /> Rated {RATING.value}{RATING.suffix}</li>
          </motion.ul>
        </div>

        <div className="hidden px-6 sm:block sm:px-14 lg:px-0">
          <ProductCollage />
        </div>
      </div>
    </section>
  );
}
