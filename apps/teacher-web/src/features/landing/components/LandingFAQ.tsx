"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import { Plus } from "lucide-react";
import { cn } from "@/lib/cn";
import {
  CANCEL_WINDOW_HOURS,
  COIN_VALUE_INR,
  DEMO_CLASS,
  INTERVIEW_WITHIN_DAYS,
  TEACHER_REGISTRATION_FEE_INR,
  TEACHER_SHARE_PCT,
  inr,
} from "../facts";
import { Eyebrow, Reveal } from "./primitives";

export function buildFaqs(languageCount: number) {
  return [
    {
      q: `What happens in the ${inr(DEMO_CLASS.coins)} demo class?`,
      a: `A ${DEMO_CLASS.minutes}-minute live 1-on-1 class with the teacher you picked, in our own classroom. You can book one demo with each teacher, and it's required before hourly classes or a course. The demo fee goes to the platform, not the teacher, which keeps no-shows rare on both sides.`,
    },
    {
      q: "How do coins work?",
      a: `Coins are how you pay for classes. 1 coin = ${inr(COIN_VALUE_INR)}, always. Top up with a pack or any amount you like through UPI, card or net banking, and you never pay a teacher outside the platform.`,
    },
    {
      q: "Can I cancel a class?",
      a: `Yes, up to ${CANCEL_WINDOW_HOURS} hours before the class starts. If your teacher cancels, you are refunded in full.`,
    },
    {
      q: "Which languages can I learn?",
      a: `${languageCount} languages, each tracked on its official level scale: CEFR (A1–C2) for most, JLPT for Japanese, HSK for Mandarin and TOPIK for Korean.`,
    },
    {
      q: "Are classes recorded?",
      a: "Every class is recorded automatically and stored on our own servers. Students can add access to their own recordings as an optional subscription.",
    },
    {
      q: "How are teachers verified?",
      a: `Each teacher submits qualifications and a language certificate, then has a live interview with our team within ${INTERVIEW_WITHIN_DAYS} days. Only approved teachers appear in search.`,
    },
    {
      q: "I want to teach. What does it cost and what do I earn?",
      a: `Applying is free. Once approved, there's a one-time ${inr(TEACHER_REGISTRATION_FEE_INR)} activation fee. You set your own rate and keep ${TEACHER_SHARE_PCT}% of every class, with a receipt for every payout.`,
    },
  ];
}

export default function LandingFAQ({ languageCount }: { languageCount: number }) {
  const faqs = buildFaqs(languageCount);
  const [open, setOpen] = useState<number | null>(0);
  const baseId = useId();

  return (
    <section id="faq" className="scroll-mt-20 bg-bg py-24 md:py-32">
      <div className="mx-auto grid max-w-7xl gap-12 px-4 sm:px-6 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20 lg:px-8">
        <Reveal>
          <div className="lg:sticky lg:top-28">
            <div className="mb-5"><Eyebrow>Questions</Eyebrow></div>
            <h2 className="font-display text-[clamp(1.9rem,4vw,3rem)] font-semibold leading-[1.08] tracking-tight text-text">
              Straight answers, <span className="font-script text-[1.15em] font-normal text-gold">before you ask.</span>
            </h2>
            <p className="mt-5 text-text-muted">
              Still unsure? <Link href="/faq" className="font-semibold text-text underline-offset-4 hover:underline">Read the full FAQ</Link> or{" "}
              <Link href="/contact" className="font-semibold text-text underline-offset-4 hover:underline">talk to us</Link>.
            </p>
          </div>
        </Reveal>

        <div className="divide-y divide-border border-y border-border">
          {faqs.map((faq, i) => {
            const isOpen = open === i;
            const buttonId = `${baseId}-q-${i}`;
            const panelId = `${baseId}-a-${i}`;
            return (
              <div key={faq.q}>
                <h3>
                  <button
                    id={buttonId}
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panelId}
                    onClick={() => setOpen(isOpen ? null : i)}
                    className="group flex w-full items-center justify-between gap-6 py-6 text-left focus-ring"
                  >
                    <span className={cn("text-base font-semibold transition-colors sm:text-lg", isOpen ? "text-text" : "text-text-muted group-hover:text-text")}>
                      {faq.q}
                    </span>
                    <span
                      className={cn(
                        "grid h-8 w-8 shrink-0 place-items-center rounded-full border transition-all duration-300",
                        isOpen ? "rotate-45 border-gold bg-gold text-navy" : "border-border text-text-muted group-hover:border-border-strong",
                      )}
                    >
                      <Plus className="h-4 w-4" />
                    </span>
                  </button>
                </h3>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      id={panelId}
                      role="region"
                      aria-labelledby={buttonId}
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.28, ease: "easeInOut" }}
                      className="overflow-hidden"
                    >
                      <p className="max-w-2xl pb-6 pr-12 leading-relaxed text-text-muted">{faq.a}</p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
