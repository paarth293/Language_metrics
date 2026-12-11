"use client";

import { useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import { Coins, EyeOff, Globe2, MessageCircle, Mic, PenLine, Play, ShieldCheck } from "lucide-react";
import { cn } from "@/lib/cn";
import { CANCEL_WINDOW_HOURS, COIN_VALUE_INR, inr } from "../facts";
import { Eyebrow, PreviewTag, Reveal, SectionHeading } from "../components/primitives";

function Tile({ children, className, title, body, delay = 0 }: { children: ReactNode; className?: string; title: string; body: string; delay?: number }) {
  return (
    <Reveal delay={delay} className={className}>
      <article className="group flex h-full flex-col overflow-hidden rounded-[2rem] border border-border bg-surface shadow-sm transition-all duration-500 hover:-translate-y-1.5 hover:shadow-lg">
        <div className="relative flex-1">{children}</div>
        <div className="p-6 pt-4">
          <h3 className="font-display text-xl font-semibold text-text">{title}</h3>
          <p className="mt-1.5 text-sm leading-relaxed text-text-muted">{body}</p>
        </div>
      </article>
    </Reveal>
  );
}

const INKS = ["#231d5e", "#c7982f", "#dc4c3e"];

/** A whiteboard the visitor can really draw on. */
function Whiteboard() {
  const [strokes, setStrokes] = useState<{ d: string; color: string }[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [color, setColor] = useState(INKS[2]);

  const point = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return `${(((e.clientX - box.left) / box.width) * 600).toFixed(1)} ${(((e.clientY - box.top) / box.height) * 340).toFixed(1)}`;
  };

  return (
    <div className="m-4 mb-0 flex h-[calc(100%-1rem)] min-h-[19rem] flex-col overflow-hidden rounded-3xl bg-[var(--primitive-indigo-950)] p-3">
      <div className="flex items-center justify-between px-2 pb-3 pt-1 text-xs font-bold text-cream">
        <span className="flex items-center gap-2">
          <span className="h-2 w-2 animate-pulse rounded-full bg-[#ff6b5e] motion-reduce:animate-none" /> Japanese · Lesson 12
        </span>
        <span className="flex items-center gap-1.5">
          {INKS.map((ink, i) => (
            <button
              key={ink}
              type="button"
              aria-label={`Draw in ${["indigo", "gold", "red"][i]}`}
              aria-pressed={color === ink}
              onClick={() => setColor(ink)}
              style={{ background: ink }}
              className={cn("h-5 w-5 rounded-full border-2 focus-ring", color === ink ? "border-cream" : "border-cream/25")}
            />
          ))}
          {strokes.length > 0 && (
            <button type="button" onClick={() => setStrokes([])} className="ml-1 rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] focus-ring">
              Clear
            </button>
          )}
        </span>
      </div>
      <div className="relative flex-1 overflow-hidden rounded-2xl bg-[#fbf8f1] bg-[radial-gradient(#d9d0b8_1px,transparent_1px)] [background-size:18px_18px]">
        <div className="pointer-events-none absolute left-5 top-4">
          <p className="font-script text-4xl text-[#231d5e] sm:text-5xl">猫 <span className="text-[#a36e1a]">neko</span> = cat</p>
          <p className="mt-2 font-script text-2xl text-[#4e5674] sm:text-3xl">猫が好きです。 I like cats.</p>
        </div>
        <span className="pointer-events-none absolute bottom-3 right-4 flex items-center gap-1.5 font-script text-lg text-[#a36e1a]">
          <PenLine className="h-4 w-4" /> go on, draw here
        </span>
        <svg
          viewBox="0 0 600 340"
          preserveAspectRatio="none"
          role="img"
          aria-label="Practice whiteboard"
          className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture?.(e.pointerId);
            const p = point(e);
            setDrawing(true);
            setStrokes((s) => [...s.slice(-30), { d: `M${p} L${p}`, color }]);
          }}
          onPointerMove={(e) => {
            if (!drawing) return;
            const p = point(e);
            setStrokes((s) => s.map((stroke, i) => (i === s.length - 1 ? { ...stroke, d: `${stroke.d} L${p}` } : stroke)));
          }}
          onPointerUp={() => setDrawing(false)}
          onPointerCancel={() => setDrawing(false)}
        >
          {strokes.map((s, i) => (
            <path key={i} d={s.d} fill="none" stroke={s.color} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
          ))}
        </svg>
      </div>
    </div>
  );
}

function Clock({ hour, minute, label, city }: { hour: number; minute: number; label: string; city: string }) {
  return (
    <div className="text-center">
      <div className="relative mx-auto h-24 w-24 rounded-full border-4 border-surface bg-surface-inset shadow-md" aria-hidden="true">
        {[0, 90, 180, 270].map((deg) => (
          <span key={deg} className="absolute inset-1 flex justify-center" style={{ transform: `rotate(${deg}deg)` }}>
            <span className="h-1.5 w-0.5 rounded bg-text-subtle" />
          </span>
        ))}
        {[
          { turn: (hour % 12) * 30 + minute / 2, length: "h-6", tone: "bg-text w-1" },
          { turn: minute * 6, length: "h-9", tone: "bg-gold w-0.5" },
        ].map((hand, i) => (
          <motion.span
            key={i}
            initial={{ rotate: 0 }}
            whileInView={{ rotate: hand.turn }}
            viewport={{ once: true }}
            transition={{ duration: 1.4, ease: [0.2, 0.8, 0.2, 1] }}
            className="absolute inset-0 flex items-start justify-center"
          >
            <span className={cn("absolute bottom-1/2 rounded-full", hand.length, hand.tone)} />
          </motion.span>
        ))}
        <span className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-gold" />
      </div>
      <p className="mt-3 font-display text-lg font-semibold text-text">{label}</p>
      <p className="text-xs text-text-muted">{city}</p>
    </div>
  );
}

const WAVE = [30, 55, 40, 80, 62, 95, 48, 70, 35, 88, 58, 42, 76, 50, 90, 38, 66, 52, 82, 44, 60, 33, 72, 47];

export default function Bento() {
  return (
    <section id="how-it-works" className="scroll-mt-20 bg-bg py-24 md:py-32">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow={<Eyebrow>Inside Language Metrics</Eyebrow>}
          title={<>Everything a lesson needs. <span className="font-script text-[1.15em] font-normal text-gold">Nothing it doesn&apos;t.</span></>}
          lead="Our own classroom, built for languages. No meeting links, no installs, no phone numbers changing hands."
        />

        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-6">
          <Tile className="md:col-span-2 lg:col-span-4" title="A live classroom we built ourselves" body="Video, a shared whiteboard and screen sharing, right in your browser. Try the board — it works.">
            <Whiteboard />
          </Tile>

          <Tile className="lg:col-span-2" delay={0.08} title="Time zones, handled" body={`Book in your own time. Cancel free up to ${CANCEL_WINDOW_HOURS} hours before class.`}>
            <div className="flex h-full min-h-[15rem] items-center justify-center gap-5 bg-gradient-to-b from-brand-subtle to-transparent px-4">
              <Clock hour={18} minute={0} label="18:00" city="Teacher · Delhi" />
              <Globe2 aria-hidden="true" className="h-7 w-7 shrink-0 text-gold" />
              <Clock hour={12} minute={30} label="12:30" city="You · London" />
            </div>
          </Tile>

          <Tile className="lg:col-span-2" title="Every class, recorded" body="Rewind the exact moment it clicked. Recordings stay on our own servers.">
            <div className="flex h-full min-h-[12rem] flex-col justify-center gap-4 px-6 pt-6">
              <div className="flex h-20 items-center gap-1" aria-hidden="true">
                {WAVE.map((h, i) => (
                  <motion.span
                    key={i}
                    initial={{ height: "8%" }}
                    whileInView={{ height: `${h}%` }}
                    viewport={{ once: true }}
                    transition={{ delay: i * 0.025, type: "spring" }}
                    className={cn("flex-1 rounded-full", i < 14 ? "bg-gold" : "bg-brand-muted/60")}
                  />
                ))}
              </div>
              <p className="flex items-center gap-3 text-sm font-bold text-text">
                <span className="grid h-9 w-9 place-items-center rounded-full bg-navy text-cream dark:bg-gold dark:text-[var(--primitive-indigo-950)]"><Play className="h-4 w-4 fill-current" /></span>
                Lesson 12 · 34:10 <PreviewTag className="ml-auto" />
              </p>
            </div>
          </Tile>

          <Tile className="lg:col-span-2" delay={0.08} title="Your details stay yours" body="Teachers and students never see each other's phone number or email.">
            <div className="flex h-full min-h-[12rem] flex-col justify-center gap-3 px-6 pt-6">
              {["+91 98765 43210", "you@email.com"].map((secret) => (
                <div key={secret} className="flex items-center justify-between rounded-2xl bg-surface-inset px-4 py-3">
                  <span aria-hidden="true" className="select-none font-bold text-text blur-[6px] transition-all duration-500 group-hover:blur-[7px]">{secret}</span>
                  <span className="sr-only">Hidden contact detail</span>
                  <EyeOff className="h-4 w-4 text-trust" />
                </div>
              ))}
              <p className="flex items-center gap-2 text-xs font-bold text-trust-hover dark:text-trust">
                <ShieldCheck className="h-4 w-4" /> Private by design
              </p>
            </div>
          </Tile>

          <Tile className="lg:col-span-2" delay={0.16} title="Keep talking between classes" body="Message your teacher, share notes and files, all in one thread.">
            <div className="flex h-full min-h-[12rem] flex-col justify-center gap-2.5 px-6 pt-6 text-sm">
              {[
                { text: "¿Cómo se dice “deadline”?", mine: true },
                { text: "Fecha límite. We'll practise it Friday!", mine: false },
                { text: "¡Gracias, profe!", mine: true },
              ].map((m, i) => (
                <motion.p
                  key={m.text}
                  initial={{ opacity: 0, y: 14, scale: 0.9 }}
                  whileInView={{ opacity: 1, y: 0, scale: 1 }}
                  viewport={{ once: true }}
                  transition={{ delay: 0.3 + i * 0.45, type: "spring" }}
                  className={cn(
                    "max-w-[85%] rounded-2xl px-4 py-2",
                    m.mine ? "self-end rounded-br-sm bg-navy text-cream dark:bg-gold dark:text-[var(--primitive-indigo-950)]" : "self-start rounded-bl-sm bg-surface-inset text-text",
                  )}
                >
                  {m.text}
                </motion.p>
              ))}
              <span className="flex items-center gap-3 text-text-subtle" aria-hidden="true"><MessageCircle className="h-4 w-4" /><Mic className="h-4 w-4" /></span>
            </div>
          </Tile>

          <Reveal className="md:col-span-2 lg:col-span-6">
            <div className="flex flex-col items-center justify-between gap-5 rounded-[2rem] bg-gradient-to-r from-[#d8b45e] via-[#c7982f] to-[#d8b45e] p-7 text-center text-[var(--primitive-indigo-950)] shadow-glow-gold md:flex-row md:text-left">
              <p className="flex items-center gap-4 font-display text-3xl font-semibold">
                <motion.span
                  aria-hidden="true"
                  whileInView={{ rotateY: 720 }}
                  viewport={{ once: true }}
                  transition={{ duration: 1.6, ease: "easeOut" }}
                  className="grid h-16 w-16 shrink-0 place-items-center rounded-full border-4 border-[var(--primitive-indigo-950)]/25 bg-[#faf1d5]"
                >
                  <Coins className="h-8 w-8" />
                </motion.span>
                1 coin = {inr(COIN_VALUE_INR)}. Always.
              </p>
              <p className="max-w-md font-semibold">Top up what you like and spend it class by class. No subscription ticking in the background.</p>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
