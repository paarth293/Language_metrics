"use client";

import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowRight, Plane } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DEMO_CLASS } from "../facts";
import { Reveal } from "../components/primitives";
import { GREETINGS } from "./greetings";

/** Greetings placed on two rings around the closing line. */
const ORBIT = GREETINGS.slice(0, 14).map((g, i) => {
  const angle = (i / 14) * Math.PI * 2;
  const ring = i % 2 ? 0.86 : 1;
  return { word: g.word, x: 50 + Math.cos(angle) * 43 * ring, y: 50 + Math.sin(angle) * 42 * ring };
});

export default function Finale() {
  return (
    <section className="relative overflow-hidden bg-[var(--primitive-indigo-950)] text-cream">
      <div aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(circle_at_50%_60%,rgba(199,152,47,.35),transparent_55%)]" />
      <div aria-hidden="true" className="absolute inset-0 hidden md:block">
        {ORBIT.map((o, i) => (
          <motion.span
            key={o.word}
            initial={{ opacity: 0, left: "50%", top: "50%" }}
            whileInView={{ opacity: 0.32, left: `${o.x}%`, top: `${o.y}%` }}
            viewport={{ once: true, margin: "-160px" }}
            transition={{ delay: i * 0.05, duration: 1.1, ease: [0.2, 0.8, 0.2, 1] }}
            className="absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-script text-3xl"
          >
            {o.word}
          </motion.span>
        ))}
      </div>

      <Reveal className="relative mx-auto flex min-h-[34rem] max-w-3xl flex-col items-center justify-center px-4 py-28 text-center">
        <Plane aria-hidden="true" className="mb-5 h-10 w-10 text-gold" />
        <h2 className="font-display text-[clamp(2.6rem,6.5vw,5rem)] font-semibold leading-[1] tracking-tight text-balance">
          Your first hello is <span className="mx-[0.12em] font-script text-[1.15em] text-gold">₹{DEMO_CLASS.coins}</span> away.
        </h2>
        <p className="mt-6 max-w-lg text-lg text-cream/75 text-balance">
          {DEMO_CLASS.minutes} minutes with a verified teacher. If it doesn&apos;t click, you&apos;ve lost less than a coffee.
        </p>
        <div className="mt-10 flex w-full flex-col justify-center gap-3 sm:w-auto sm:flex-row">
          <Button asChild variant="gold" size="lg" className="group h-14 px-9 text-base shadow-glow-gold">
            <Link href="/register/student">
              Find your teacher <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-1" />
            </Link>
          </Button>
          <Button asChild variant="outline-cream" size="lg" className="h-14 px-9 text-base">
            <Link href="/register/teacher">Apply to teach</Link>
          </Button>
        </div>
      </Reveal>
    </section>
  );
}
