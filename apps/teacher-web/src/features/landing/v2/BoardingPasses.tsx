"use client";

import Link from "next/link";
import { ArrowRight, Check, Plane } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { CANCEL_WINDOW_HOURS, COURSE_PRICE_INR, DEMO_CLASS, TYPICAL_HOURLY_RATE_INR, inr } from "../facts";
import { Eyebrow, Reveal, SectionHeading } from "../components/primitives";

const PASSES = [
  {
    name: "Demo class",
    from: "HI",
    fromLabel: "Curious",
    to: "A1",
    toLabel: "First lesson",
    price: inr(DEMO_CLASS.coins),
    unit: "once per teacher",
    perks: [`${DEMO_CLASS.minutes} minutes, live and 1-on-1`, `Cancel free up to ${CANCEL_WINDOW_HOURS} hours before`, "No obligation to continue"],
    cta: "Book a demo",
    featured: false,
  },
  {
    name: "Hourly classes",
    from: "A1",
    fromLabel: "Beginner",
    to: "B1",
    toLabel: "At your pace",
    price: `${inr(TYPICAL_HOURLY_RATE_INR.min)}–${inr(TYPICAL_HOURLY_RATE_INR.max)}`,
    unit: "per hour, set by your teacher",
    perks: ["Pay class by class, no subscription", "Whiteboard, screen share, recording", "Full refund if your teacher cancels"],
    cta: "Find a teacher",
    featured: true,
  },
  {
    name: "Full course",
    from: "A2",
    fromLabel: "One level",
    to: "B1",
    toLabel: "The next",
    price: `${inr(COURSE_PRICE_INR.min)}–${inr(COURSE_PRICE_INR.max)}`,
    unit: "per level",
    perks: ["A complete level with one teacher", "Pay in 2 or 3 instalments", "Every class recorded"],
    cta: "Explore courses",
    featured: false,
  },
];

const BARS = [2, 1, 3, 1, 1, 2, 4, 1, 2, 1, 3, 2, 1, 1, 4, 2, 1, 3, 1, 2, 2, 1, 3, 1];

export default function BoardingPasses() {
  return (
    <section id="pricing" className="scroll-mt-20 bg-bg py-24 md:py-32">
      <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow={<Eyebrow tone="gold">Pricing</Eyebrow>}
          title={<>Pick your <span className="font-script text-[1.2em] font-normal text-gold">boarding pass.</span></>}
          lead="Start with a demo. Fly hourly, or book a whole level. No subscriptions either way."
        />

        <div className="space-y-7">
          {PASSES.map((p, i) => (
            <Reveal key={p.name} delay={i * 0.08}>
              <article
                className={cn(
                  "group relative grid overflow-hidden rounded-[2rem] border shadow-md transition-all duration-500 hover:-translate-y-1 hover:shadow-lg md:grid-cols-[1fr_18rem]",
                  p.featured ? "border-gold bg-[var(--primitive-indigo-950)] text-cream shadow-glow-gold md:scale-[1.03]" : "border-border bg-surface text-text",
                )}
              >
                <div className="p-6 sm:p-8">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-2xl font-semibold">{p.name}</h3>
                    {p.featured && <span className="rounded-full bg-gold px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-[var(--primitive-indigo-950)]">Most chosen</span>}
                  </div>

                  <div className="mt-5 flex items-center gap-4" aria-label={`From ${p.fromLabel} to ${p.toLabel}`} role="img">
                    <div>
                      <p className="font-display text-4xl font-bold sm:text-5xl">{p.from}</p>
                      <p className={cn("text-xs font-bold uppercase tracking-wider", p.featured ? "text-cream/60" : "text-text-muted")}>{p.fromLabel}</p>
                    </div>
                    <div className="relative flex-1">
                      <div className={cn("border-t-2 border-dashed", p.featured ? "border-cream/30" : "border-border-strong")} />
                      <Plane className="absolute left-0 top-1/2 h-6 w-6 -translate-y-1/2 rotate-45 fill-gold text-gold transition-all duration-1000 ease-in-out group-hover:left-[calc(100%-1.5rem)]" />
                    </div>
                    <div className="text-right">
                      <p className="font-display text-4xl font-bold sm:text-5xl">{p.to}</p>
                      <p className={cn("text-xs font-bold uppercase tracking-wider", p.featured ? "text-cream/60" : "text-text-muted")}>{p.toLabel}</p>
                    </div>
                  </div>

                  <ul className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm">
                    {p.perks.map((perk) => (
                      <li key={perk} className={cn("flex items-center gap-2", p.featured ? "text-cream/80" : "text-text-muted")}>
                        <Check className="h-4 w-4 shrink-0 text-gold" strokeWidth={3} /> {perk}
                      </li>
                    ))}
                  </ul>
                </div>

                {/* Tear-off stub */}
                <div className={cn("relative flex flex-col justify-center border-t-2 border-dashed p-6 sm:p-8 md:border-l-2 md:border-t-0", p.featured ? "border-cream/25" : "border-border-strong bg-surface-2")}>
                  <span aria-hidden="true" className="absolute -left-3.5 -top-3.5 h-7 w-7 rounded-full bg-bg" />
                  <span aria-hidden="true" className="absolute -right-3.5 -top-3.5 h-7 w-7 rounded-full bg-bg md:-bottom-3.5 md:-left-3.5 md:right-auto md:top-auto" />
                  <p className="whitespace-nowrap font-display text-[1.5rem] font-semibold leading-tight">{p.price}</p>
                  <p className={cn("text-sm", p.featured ? "text-cream/65" : "text-text-muted")}>{p.unit}</p>
                  <Button asChild variant={p.featured ? "gold" : "primary"} size="lg" className="mt-4 w-full">
                    <Link href="/register/student">
                      {p.cta} <ArrowRight className="h-4 w-4" />
                    </Link>
                  </Button>
                  <div aria-hidden="true" className="mt-4 flex h-8 items-stretch justify-center gap-[3px] opacity-50">
                    {BARS.map((w, j) => (
                      <span key={j} className="bg-current" style={{ width: w }} />
                    ))}
                  </div>
                </div>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}
