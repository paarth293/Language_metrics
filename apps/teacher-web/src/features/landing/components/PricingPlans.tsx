"use client";

import { useState } from "react";
import Link from "next/link";
import { BookOpen, Calculator, Check, Coins, Sparkles, Ticket } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import {
  CANCEL_WINDOW_HOURS,
  COIN_PACKAGES,
  COIN_VALUE_INR,
  COURSE_PRICE_INR,
  DEMO_CLASS,
  MIN_CUSTOM_TOPUP_INR,
  TYPICAL_HOURLY_RATE_INR,
  inr,
} from "../facts";
import { Eyebrow, Reveal, SectionHeading } from "./primitives";
import { RangeField } from "./RangeField";

const WEEKS_PER_MONTH = 52 / 12;

const PLANS = [
  {
    name: "Demo class",
    icon: Ticket,
    price: inr(DEMO_CLASS.coins),
    unit: "once per teacher",
    blurb: "Meet a teacher before you commit. Required before hourly classes or a course.",
    features: [
      `${DEMO_CLASS.minutes}-minute live 1-on-1 class`,
      "In our own classroom, recorded automatically",
      "No obligation to continue",
      `Free cancellation up to ${CANCEL_WINDOW_HOURS} hours before`,
    ],
    cta: "Book a demo",
    featured: false,
  },
  {
    name: "Hourly classes",
    icon: Sparkles,
    price: `${inr(TYPICAL_HOURLY_RATE_INR.min)}–${inr(TYPICAL_HOURLY_RATE_INR.max)}`,
    unit: "per hour",
    blurb: "Pay class by class at your teacher's rate. No subscription, stop any time.",
    features: [
      "Rate set by each teacher, shown upfront",
      "Whiteboard, screen share and recording included",
      "Book slots in your own time zone",
      "Full refund if your teacher cancels",
    ],
    cta: "Find a teacher",
    featured: true,
  },
  {
    name: "Full course",
    icon: BookOpen,
    price: `${inr(COURSE_PRICE_INR.min)}–${inr(COURSE_PRICE_INR.max)}`,
    unit: "per level",
    blurb: "Take a whole level, say A2 to B1, with one teacher. Pay upfront or in instalments.",
    features: [
      "A complete proficiency level, start to finish",
      "Split the fee into 2 or 3 instalments",
      "Every class recorded automatically",
      "Schedule managed from your dashboard",
    ],
    cta: "Explore courses",
    featured: false,
  },
];

function MonthlyEstimator() {
  const [rate, setRate] = useState(500);
  const [perWeek, setPerWeek] = useState(2);
  const monthly = rate * perWeek * WEEKS_PER_MONTH;

  return (
    <div className="grid gap-8 rounded-[1.75rem] border border-border bg-surface p-6 shadow-sm sm:p-8 md:grid-cols-[1.3fr_1fr] md:items-center">
      <div className="space-y-6">
        <p className="flex items-center gap-2 font-semibold text-text">
          <Calculator className="h-5 w-5 text-gold" /> Estimate your month
        </p>
        <RangeField
          label="Teacher's hourly rate"
          value={rate}
          min={TYPICAL_HOURLY_RATE_INR.min}
          max={TYPICAL_HOURLY_RATE_INR.max}
          step={50}
          onChange={setRate}
          display={inr(rate)}
        />
        <RangeField
          label="Hours a week"
          value={perWeek}
          min={1}
          max={7}
          step={1}
          onChange={setPerWeek}
          display={`${perWeek} ${perWeek === 1 ? "hour" : "hours"}`}
        />
      </div>
      <div className="rounded-[1.5rem] bg-surface-inset p-6 text-center" aria-live="polite">
        <p className="text-xs font-bold uppercase tracking-[0.14em] text-text-muted">About</p>
        <p className="mt-2 font-display text-4xl font-semibold text-text">{inr(monthly)}</p>
        <p className="mt-1 text-sm text-text-muted">a month · {Math.round(monthly / COIN_VALUE_INR).toLocaleString("en-IN")} coins</p>
      </div>
    </div>
  );
}

export default function PricingPlans() {
  return (
    <section id="pricing" className="scroll-mt-20 bg-bg py-24 md:py-32">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow={<Eyebrow tone="gold" icon={<Coins className="h-3.5 w-3.5" />}>Transparent pricing</Eyebrow>}
          title="Pay for classes, not subscriptions."
          lead={`Top up your wallet with coins and spend them on classes. 1 coin = ${inr(COIN_VALUE_INR)}, always — no conversion games, no hidden fees.`}
        />

        <Reveal className="mb-12 flex flex-wrap items-center justify-center gap-2 text-sm">
          <span className="font-semibold text-text-muted">Coin packs:</span>
          {COIN_PACKAGES.map((p) => (
            <span key={p.id} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 font-semibold text-text">
              <Coins className="h-3.5 w-3.5 text-gold" /> {p.coins.toLocaleString("en-IN")}
            </span>
          ))}
          <span className="text-text-muted">or any amount from {inr(MIN_CUSTOM_TOPUP_INR)} · UPI, cards, net banking</span>
        </Reveal>

        <div className="mb-10 grid gap-6 md:grid-cols-3">
          {PLANS.map((plan, i) => (
            <Reveal key={plan.name} delay={i * 0.08} className="h-full">
              <div
                className={cn(
                  "relative flex h-full flex-col rounded-[1.75rem] border bg-surface p-7 transition-all duration-300 hover:-translate-y-1 hover:shadow-lg sm:p-8",
                  plan.featured ? "border-gold shadow-glow-gold ring-1 ring-gold/30" : "border-border shadow-sm",
                )}
              >
                {plan.featured && (
                  <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-gold px-4 py-1 text-[11px] font-bold uppercase tracking-wider text-navy shadow-sm">
                    Most chosen
                  </span>
                )}
                <span className={cn("mb-5 grid h-11 w-11 place-items-center rounded-xl", plan.featured ? "bg-gold-pale text-gold-strong" : "bg-surface-inset text-text-muted")}>
                  <plan.icon className="h-5 w-5" />
                </span>
                <h3 className="text-lg font-semibold text-text">{plan.name}</h3>
                <p className="mt-1.5 text-sm text-text-muted">{plan.blurb}</p>
                <p className="mt-6 flex flex-wrap items-baseline gap-x-2">
                  <span className="font-display text-[clamp(1.6rem,2.6vw,2.1rem)] font-semibold text-text">{plan.price}</span>
                  <span className="text-sm text-text-muted">{plan.unit}</span>
                </p>
                <ul className="my-7 flex-1 space-y-3">
                  {plan.features.map((f) => (
                    <li key={f} className="flex items-start gap-3 text-sm text-text-muted">
                      <Check className={cn("mt-0.5 h-4 w-4 shrink-0", plan.featured ? "text-gold-strong" : "text-trust")} strokeWidth={2.5} />
                      {f}
                    </li>
                  ))}
                </ul>
                <Button asChild variant={plan.featured ? "gold" : "outline"} size="lg" className="w-full">
                  <Link href="/register/student">{plan.cta}</Link>
                </Button>
              </div>
            </Reveal>
          ))}
        </div>

        <Reveal>
          <MonthlyEstimator />
        </Reveal>
      </div>
    </section>
  );
}
