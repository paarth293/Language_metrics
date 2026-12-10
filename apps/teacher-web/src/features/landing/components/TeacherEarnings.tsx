"use client";

import { useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowRight, CalendarRange, Coins, FileDown, LineChart, Presentation, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import {
  OUTREACH_COST_COINS,
  TEACHER_REGISTRATION_FEE_INR,
  TEACHER_SHARE_PCT,
  TYPICAL_HOURLY_RATE_INR,
  inr,
} from "../facts";
import { Eyebrow, Reveal, SectionHeading } from "./primitives";
import { RangeField } from "./RangeField";

const WEEKS_PER_MONTH = 52 / 12;

const TOOLS = [
  { icon: CalendarRange, title: "Availability your way", body: "Weekly hours, days off, buffers between classes and minimum notice, all in your time zone." },
  { icon: LineChart, title: "Earnings, live", body: "Every class, its split and your running balance on one dashboard." },
  { icon: FileDown, title: "Payout receipts", body: "A downloadable receipt for every payout, ready for your records." },
  { icon: Coins, title: "Reach new students", body: `Spend ${OUTREACH_COST_COINS} coins to message a student who has not booked yet.` },
];

export default function TeacherEarnings() {
  const [rate, setRate] = useState(600);
  const [hours, setHours] = useState(10);
  const gross = rate * hours * WEEKS_PER_MONTH;
  const yours = (gross * TEACHER_SHARE_PCT) / 100;

  return (
    <section id="teachers" className="relative scroll-mt-20 overflow-hidden border-t border-border bg-surface-2 py-24 md:py-32">
      <div aria-hidden="true" className="absolute -left-40 bottom-0 h-[30rem] w-[30rem] rounded-full bg-accent/10 blur-3xl" />
      <div className="relative mx-auto grid max-w-7xl items-center gap-14 px-4 sm:px-6 lg:grid-cols-2 lg:gap-20 lg:px-8">
        <div>
          <SectionHeading
            align="left"
            eyebrow={<Eyebrow icon={<Presentation className="h-3.5 w-3.5" />}>For teachers</Eyebrow>}
            title={
              <>
                Teach on your terms. <span className="font-script text-[1.15em] font-normal text-gold">Keep {TEACHER_SHARE_PCT}%.</span>
              </>
            }
            lead="Set your own rate and hours. We bring the students, run the classroom, collect the payments and send you a receipt for every payout."
          />
          <div className="-mt-4 grid gap-6 sm:grid-cols-2">
            {TOOLS.map((tool, i) => (
              <Reveal key={tool.title} delay={i * 0.06}>
                <span className="mb-3 grid h-10 w-10 place-items-center rounded-xl bg-brand-subtle text-brand">
                  <tool.icon className="h-5 w-5" />
                </span>
                <h3 className="font-semibold text-text">{tool.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-text-muted">{tool.body}</p>
              </Reveal>
            ))}
          </div>
        </div>

        <Reveal delay={0.1}>
          <div className="rounded-[2rem] border border-border bg-surface p-6 shadow-lg sm:p-8">
            <p className="mb-6 font-display text-xl font-semibold text-text">What could you earn?</p>
            <div className="space-y-6">
              <RangeField
                label="Your hourly rate"
                value={rate}
                min={TYPICAL_HOURLY_RATE_INR.min}
                max={TYPICAL_HOURLY_RATE_INR.max}
                step={50}
                onChange={setRate}
                display={inr(rate)}
              />
              <RangeField label="Hours a week" value={hours} min={1} max={40} step={1} onChange={setHours} display={`${hours} h`} />
            </div>

            <div className="mt-8 rounded-[1.5rem] bg-surface-inset p-6" aria-live="polite">
              <p className="text-xs font-bold uppercase tracking-[0.14em] text-text-muted">You take home about</p>
              <p className="mt-2 font-display text-[clamp(2.2rem,5vw,3rem)] font-semibold leading-none text-text">
                {inr(yours)}
                <span className="ml-2 text-base font-medium text-text-muted">/ month</span>
              </p>
              <div className="mt-5 flex h-3 overflow-hidden rounded-full" aria-hidden="true">
                <motion.div className="bg-gold" initial={{ width: 0 }} whileInView={{ width: `${TEACHER_SHARE_PCT}%` }} viewport={{ once: true }} transition={{ duration: 0.9 }} />
                <div className="flex-1 bg-brand-muted/50" />
              </div>
              <div className="mt-2 flex justify-between text-xs text-text-muted">
                <span><span className="font-semibold text-text">{TEACHER_SHARE_PCT}%</span> to you</span>
                <span>{100 - TEACHER_SHARE_PCT}% platform · of {inr(gross)} billed</span>
              </div>
            </div>

            <p className="mt-5 flex items-start gap-2 text-xs text-text-muted">
              <ShieldCheck className="mt-px h-4 w-4 shrink-0 text-trust" />
              A one-time {inr(TEACHER_REGISTRATION_FEE_INR)} activation fee, charged only after you are approved. Rejected applications pay nothing.
            </p>
            <Button asChild variant="gold" size="lg" className="group mt-6 w-full">
              <Link href="/register/teacher">
                Apply to teach
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
            </Button>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
