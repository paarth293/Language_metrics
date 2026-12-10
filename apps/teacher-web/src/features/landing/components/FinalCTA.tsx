"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { DEMO_CLASS } from "../facts";
import { Reveal } from "./primitives";

const WORDS = ["Bonjour", "Hola", "नमस्ते", "こんにちは", "Ciao", "안녕하세요", "Hallo", "مرحبا", "Olá", "你好"];

export default function FinalCTA() {
  return (
    <section className="bg-bg px-4 pb-24 sm:px-6 md:pb-32 lg:px-8">
      <Reveal>
        <div className="relative mx-auto max-w-6xl overflow-hidden rounded-[2.5rem] bg-[var(--primitive-indigo-950)] px-6 py-16 text-center text-cream shadow-2xl sm:px-12 md:py-24">
          <div aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(199,152,47,0.28),transparent_60%)]" />
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex select-none flex-wrap content-center justify-center gap-x-10 gap-y-6 font-script text-4xl text-cream/[0.06] md:text-6xl">
            {[...WORDS, ...WORDS].map((w, i) => (
              <span key={`${w}-${i}`}>{w}</span>
            ))}
          </div>

          <div className="relative">
            <p className="font-script text-2xl text-gold md:text-3xl">Your first class is {DEMO_CLASS.minutes} minutes away.</p>
            <h2 className="mx-auto mt-4 max-w-3xl font-display text-[clamp(2.1rem,5vw,4rem)] font-semibold leading-[1.04] tracking-tight text-balance">
              Start speaking. We&apos;ll keep count.
            </h2>
            <p className="mx-auto mt-6 max-w-xl text-cream/75 text-balance">
              Find a verified teacher, book a ₹{DEMO_CLASS.coins} demo and watch your level move — or bring your language to students who are ready to learn.
            </p>
            <div className="mt-10 flex flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center">
              <Button asChild variant="gold" size="lg" className="group h-12 px-8 text-base shadow-glow-gold">
                <Link href="/register/student">
                  Find your teacher
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </Button>
              <Button asChild variant="outline-cream" size="lg" className="h-12 px-8 text-base">
                <Link href="/register/teacher">Apply to teach</Link>
              </Button>
            </div>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
