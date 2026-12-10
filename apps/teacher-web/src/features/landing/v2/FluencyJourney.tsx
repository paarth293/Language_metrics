"use client";

import { useRef, useState } from "react";
import { AnimatePresence, motion, useMotionValueEvent, useReducedMotion, useScroll, useSpring } from "framer-motion";
import { Flag as FlagIcon, MapPin } from "lucide-react";
import { cn } from "@/lib/cn";
import type { LevelTrack } from "../level-tracks";

/** One thing you can say at each CEFR level, in Spanish. */
export const MILESTONES = [
  { code: "A1", title: "First words", say: "Hola, me llamo Ana.", means: "Hi, my name is Ana." },
  { code: "A2", title: "Getting by", say: "¿Me pone un café con leche, por favor?", means: "Could I have a coffee with milk, please?" },
  { code: "B1", title: "Telling stories", say: "El año pasado viajé a Sevilla y me encantó.", means: "Last year I travelled to Seville and loved it." },
  { code: "B2", title: "Holding your own", say: "Si tuviera más tiempo, aprendería a hacer paella.", means: "If I had more time, I'd learn to make paella." },
  { code: "C1", title: "Thinking in it", say: "Por mucho que insista, no me va a convencer.", means: "However much you insist, you won't convince me." },
  { code: "C2", title: "Sounding local", say: "A buen entendedor, pocas palabras bastan.", means: "A word to the wise is enough." },
];

// Waypoints of the trail inside a 600×400 viewBox, one per level.
const POINTS = [[40, 360], [150, 316], [236, 256], [340, 214], [438, 128], [552, 52]] as const;
const TRAIL = "M40 360 C 85 360, 105 322, 150 316 S 200 262, 236 256 S 300 226, 340 214 S 390 136, 438 128 S 505 56, 552 52";

/**
 * Scrolling is the climb: the section pins to the screen and each stretch of
 * scroll moves the learner up one level, with a sentence they could now say.
 */
export default function FluencyJourney({ tracks }: { tracks: LevelTrack[] }) {
  const reduce = useReducedMotion();
  const ref = useRef<HTMLElement>(null);
  const [level, setLevel] = useState(0);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end end"] });
  const drawn = useSpring(scrollYProgress, { stiffness: 90, damping: 24 });

  useMotionValueEvent(scrollYProgress, "change", (p) => {
    setLevel(Math.max(0, Math.min(MILESTONES.length - 1, Math.floor(p * MILESTONES.length))));
  });

  const jump = (i: number) => {
    setLevel(i);
    const el = ref.current;
    if (!el) return;
    const distance = el.offsetHeight - window.innerHeight;
    const top = el.getBoundingClientRect().top + window.scrollY + distance * ((i + 0.5) / MILESTONES.length);
    window.scrollTo?.({ top, behavior: reduce ? "auto" : "smooth" });
  };

  const stop = MILESTONES[level];
  const description = tracks.find((t) => t.language === "English")?.steps[level]?.description;
  const [x, y] = POINTS[level];

  return (
    <section ref={ref} id="students" className="relative h-[420vh] bg-[var(--primitive-indigo-950)] text-cream">
      <div className="sticky top-0 flex h-[100dvh] flex-col overflow-hidden pt-20">
        <div aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(ellipse_at_80%_10%,rgba(199,152,47,.25),transparent_50%),radial-gradient(ellipse_at_10%_90%,rgba(80,70,200,.4),transparent_55%)]" />
        {/* The current level, enormous, behind everything. */}
        <AnimatePresence mode="popLayout">
          <motion.span
            key={stop.code}
            aria-hidden="true"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 1.15 }}
            transition={{ duration: 0.5 }}
            className="pointer-events-none absolute -bottom-[6vw] -right-[2vw] select-none font-display text-[42vw] font-bold leading-none text-cream/[0.045]"
          >
            {stop.code}
          </motion.span>
        </AnimatePresence>

        <div className="relative mx-auto flex w-full max-w-7xl flex-1 flex-col justify-center gap-5 px-4 pb-6 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="font-script text-2xl text-gold">Keep scrolling — you&apos;re learning</p>
            <h2 className="mt-1 font-display text-[clamp(1.8rem,4.4vw,3.4rem)] font-semibold leading-[1.05] tracking-tight">
              From “hola” to sounding local.
            </h2>
          </div>

          <div className="grid items-center gap-6 lg:grid-cols-[0.9fr_1.1fr] lg:gap-14">
            {/* What you can say now */}
            <div className="order-2 lg:order-1">
              <div className="min-h-[15rem] sm:min-h-[17rem]">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={stop.code}
                    initial={{ opacity: 0, y: 24 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -18 }}
                    transition={{ duration: 0.25 }}
                  >
                    <p className="flex items-baseline gap-3">
                      <span className="rounded-lg bg-gold px-3 py-1 font-display text-2xl font-bold text-[var(--primitive-indigo-950)]">{stop.code}</span>
                      <span className="text-xl font-bold">{stop.title}</span>
                    </p>
                    {description && <p className="mt-2 text-sm text-cream/65">{description}</p>}
                    <figure className="relative mt-5 rounded-3xl rounded-bl-md bg-cream p-5 text-[var(--primitive-indigo-900)] shadow-2xl sm:p-7">
                      <figcaption className="text-xs font-bold uppercase tracking-[0.16em] text-[#8a5c14]">You can now say</figcaption>
                      <blockquote lang="es" className="mt-2 font-display text-[clamp(1.35rem,2.8vw,2.1rem)] font-semibold leading-snug">
                        {stop.say}
                      </blockquote>
                      <p className="mt-2 text-sm text-[#4e5674]">{stop.means}</p>
                    </figure>
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>

            {/* The trail */}
            <div className="order-1 lg:order-2">
              <div className="relative mx-auto aspect-[3/2] max-h-[26dvh] w-auto max-w-full lg:max-h-[52dvh]">
                <svg viewBox="0 0 600 400" className="h-full w-full overflow-visible" aria-hidden="true">
                  <path d={TRAIL} fill="none" stroke="rgba(245,240,228,.18)" strokeWidth="5" strokeDasharray="2 14" strokeLinecap="round" />
                  <motion.path d={TRAIL} fill="none" stroke="#d8b45e" strokeWidth="6" strokeLinecap="round" style={{ pathLength: drawn }} />
                  <motion.circle
                    r="26"
                    fill="rgba(216,180,94,.22)"
                    initial={false}
                    animate={{ cx: x, cy: y }}
                    transition={{ type: "spring", stiffness: 110, damping: 18 }}
                  />
                </svg>
                {MILESTONES.map((m, i) => (
                  <button
                    key={m.code}
                    type="button"
                    onClick={() => jump(i)}
                    aria-label={`Level ${m.code}: ${m.title}`}
                    aria-current={i === level ? "step" : undefined}
                    style={{ left: `${(POINTS[i][0] / 600) * 100}%`, top: `${(POINTS[i][1] / 400) * 100}%` }}
                    className={cn(
                      "absolute grid h-9 w-9 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-2 text-xs font-bold transition-all focus-ring sm:h-11 sm:w-11",
                      i === level
                        ? "scale-125 border-cream bg-gold text-[var(--primitive-indigo-950)] shadow-glow-gold"
                        : i < level
                          ? "border-gold bg-gold text-[var(--primitive-indigo-950)]"
                          : "border-cream/30 bg-[var(--primitive-indigo-900)] text-cream/70 hover:border-gold",
                    )}
                  >
                    {m.code}
                  </button>
                ))}
                <motion.span
                  aria-hidden="true"
                  initial={false}
                  animate={{ left: `${(x / 600) * 100}%`, top: `${(y / 400) * 100}%` }}
                  transition={{ type: "spring", stiffness: 110, damping: 18 }}
                  className="pointer-events-none absolute -ml-4 -mt-16 text-gold"
                >
                  <MapPin className="h-8 w-8 fill-gold/30" />
                </motion.span>
                <FlagIcon aria-hidden="true" className="absolute -top-3 right-0 h-6 w-6 translate-x-1/2 text-cream/60" />
              </div>
            </div>
          </div>
          <p className="text-center text-xs text-cream/55 lg:text-left">
            Shown in Spanish on the CEFR scale. Japanese follows JLPT, Mandarin HSK and Korean TOPIK.
          </p>
        </div>
      </div>
    </section>
  );
}
