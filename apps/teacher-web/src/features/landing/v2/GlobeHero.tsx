"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useInView, useReducedMotion } from "framer-motion";
import { ArrowRight, ChevronLeft, ChevronRight, Hand, ShieldCheck, Star, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { CANCEL_WINDOW_HOURS, DEMO_CLASS, PLATFORM_STATS } from "../facts";
import Globe from "./Globe";
import { GREETINGS } from "./greetings";

const noSubscribe = () => () => {};
const canSpeak = () => "speechSynthesis" in window;

export default function GlobeHero() {
  const reduce = useReducedMotion();
  const speechSupported = useSyncExternalStore(noSubscribe, canSpeak, () => false);
  const [index, setIndex] = useState(0);
  const [touched, setTouched] = useState(false);
  const greeting = GREETINGS[index];
  const section = useRef<HTMLElement>(null);
  const onScreen = useInView(section, { initial: true });

  // The globe tours the world until the visitor takes over, and rests while off screen.
  useEffect(() => {
    if (reduce || touched || !onScreen) return;
    const id = window.setInterval(() => setIndex((i) => (i + 1) % GREETINGS.length), 2800);
    return () => window.clearInterval(id);
  }, [reduce, touched, onScreen]);

  const choose = useCallback((next: number) => {
    setTouched(true);
    setIndex((next + GREETINGS.length) % GREETINGS.length);
  }, []);

  const speak = () => {
    setTouched(true);
    window.speechSynthesis.cancel();
    const line = new SpeechSynthesisUtterance(greeting.word);
    line.lang = greeting.speech;
    line.rate = 0.85;
    window.speechSynthesis.speak(line);
  };

  return (
    <section ref={section} className="relative isolate overflow-hidden bg-bg pb-16 pt-24 lg:min-h-[100dvh] lg:pb-10 lg:pt-20">
      <div aria-hidden="true" className="absolute inset-0 -z-10">
        <div className="absolute -left-[15%] -top-[20%] h-[70%] w-[60%] rounded-full bg-gold/20 blur-[110px]" />
        <div className="absolute -right-[10%] top-[10%] h-[70%] w-[55%] rounded-full bg-accent/15 blur-[110px]" />
      </div>

      <div className="mx-auto grid max-w-7xl items-center gap-6 px-4 sm:px-6 lg:min-h-[calc(100dvh-7.5rem)] lg:grid-cols-[1.02fr_0.98fr] lg:px-8">
        <div className="relative z-10 text-center lg:text-left">
          <motion.p
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-6 inline-flex items-center gap-2 rounded-full border border-border bg-surface/70 px-4 py-1.5 text-xs font-bold text-text-muted shadow-sm backdrop-blur"
          >
            <Star className="h-3.5 w-3.5 fill-gold text-gold" />
            {PLATFORM_STATS[3].value}/5 from our learners
            <span className="h-3 w-px bg-border-strong" />
            <ShieldCheck className="h-3.5 w-3.5 text-trust" />
            Verified teachers only
          </motion.p>

          <h1 className="font-display font-semibold tracking-tight text-text">
            <span className="sr-only">Say hello to your next language.</span>
            <span aria-hidden="true" className="block">
              <span className="block text-[clamp(3rem,7vw,5.5rem)] leading-[0.9]">Say</span>
              <span className="relative block h-[1.18em] text-[clamp(3.4rem,9vw,7rem)] leading-[1.15]">
                <AnimatePresence mode="popLayout" initial={false}>
                  <motion.span
                    key={greeting.language}
                    dir="auto"
                    initial={{ y: "55%", opacity: 0, rotate: 4, filter: "blur(10px)" }}
                    // "0%", not 0: mixing units makes framer-motion measure the page and
                    // reset the scroll position, which cut menu-link scrolls short.
                    animate={{ y: "0%", opacity: 1, rotate: -2, filter: "blur(0px)" }}
                    exit={{ y: "-55%", opacity: 0, rotate: -6, filter: "blur(10px)" }}
                    transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}
                    className="absolute inset-x-0 whitespace-nowrap font-script font-bold text-gold lg:right-auto"
                  >
                    {greeting.word}
                  </motion.span>
                </AnimatePresence>
              </span>
              <span className="block text-[clamp(2rem,4.4vw,3.5rem)] leading-[1.05]">to your next language.</span>
            </span>
          </h1>

          <p className="mx-auto mt-6 max-w-lg text-lg leading-relaxed text-text-muted text-balance lg:mx-0">
            Live 1-on-1 classes with teachers we interview ourselves, and a level you can watch climb from your first hello to fluency.
          </p>

          <div className="mt-8 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center lg:justify-start">
            <Button asChild variant="gold" size="lg" className="group h-14 px-8 text-base shadow-glow-gold">
              <Link href="/register/student">
                Start for ₹{DEMO_CLASS.coins}
                <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-1" />
              </Link>
            </Button>
            <Button asChild variant="outline" size="lg" className="h-14 bg-surface/60 px-8 text-base backdrop-blur">
              <Link href="/register/teacher">I want to teach</Link>
            </Button>
          </div>
          <p className="mt-4 text-sm text-text-muted">
            A {DEMO_CLASS.minutes}-minute demo class · cancel free up to {CANCEL_WINDOW_HOURS} hours before
          </p>
        </div>

        <div className="relative mx-auto w-full max-w-[40rem] lg:max-w-[min(40rem,calc(100dvh-13rem))]">
          <Globe selected={index} onSelect={choose} />

          <div className="relative z-[300] mx-auto -mt-4 flex w-fit items-center gap-1 rounded-full border border-border bg-surface p-1.5 shadow-lg sm:gap-2">
            <button type="button" onClick={() => choose(index - 1)} aria-label="Previous language" className="grid h-10 w-10 place-items-center rounded-full text-text-muted hover:bg-surface-inset hover:text-text focus-ring">
              <ChevronLeft className="h-5 w-5" />
            </button>
            <p className="min-w-[8.5rem] text-center leading-tight" aria-live={touched ? "polite" : "off"}>
              <span className="block text-sm font-bold text-text">{greeting.language}</span>
              <span className="block text-xs text-text-muted">“{greeting.sounds}”</span>
            </p>
            <button type="button" onClick={() => choose(index + 1)} aria-label="Next language" className="grid h-10 w-10 place-items-center rounded-full text-text-muted hover:bg-surface-inset hover:text-text focus-ring">
              <ChevronRight className="h-5 w-5" />
            </button>
            {speechSupported && (
              <button type="button" onClick={speak} className="flex h-10 items-center gap-2 rounded-full bg-navy px-4 text-sm font-bold text-cream hover:bg-navy-2 focus-ring dark:bg-gold dark:text-[var(--primitive-indigo-950)]">
                <Volume2 className="h-4 w-4" /> Hear it
              </button>
            )}
          </div>
          <p aria-hidden="true" className="mt-3 flex items-center justify-center gap-1.5 font-script text-lg text-text-muted">
            <Hand className="h-4 w-4" /> spin the globe, tap a hello
          </p>
        </div>
      </div>
    </section>
  );
}
