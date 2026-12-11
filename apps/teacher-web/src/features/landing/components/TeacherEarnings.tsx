"use client";

import Link from "next/link";
import { ArrowRight, CalendarRange, Coins, FileDown, LineChart, Presentation, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { OUTREACH_COST_COINS, TEACHER_REGISTRATION_FEE_INR, inr } from "../facts";
import { Eyebrow, Reveal, SectionHeading } from "./primitives";

const TOOLS = [
  { icon: CalendarRange, title: "Availability your way", body: "Weekly hours, days off, buffers between classes and minimum notice, all in your time zone." },
  { icon: LineChart, title: "Earnings, live", body: "Every class and your running balance on one dashboard." },
  { icon: FileDown, title: "Payout receipts", body: "A downloadable receipt for every payout, ready for your records." },
  { icon: Coins, title: "Reach new students", body: `Spend ${OUTREACH_COST_COINS} coins to message a student who has not booked yet.` },
];

const STEPS = [
  { title: "Apply for free", body: "Tell us what you teach and upload your documents." },
  { title: "Get verified", body: "Our team reviews every application before a profile goes live." },
  { title: "Set your rate and hours", body: "You decide what a class costs and when students can book you." },
  { title: "Teach and get paid", body: "Meet students in our live classroom and receive a receipt for every payout." },
];

export default function TeacherEarnings() {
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
                Teach on your terms. <span className="font-script text-[1.15em] font-normal text-gold">Your way.</span>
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
            <p className="mb-6 font-display text-xl font-semibold text-text">How you start teaching</p>
            <ol className="space-y-6">
              {STEPS.map((step, i) => (
                <li key={step.title} className="flex gap-4">
                  <span aria-hidden="true" className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gold font-display font-bold text-[var(--primitive-indigo-950)]">
                    {i + 1}
                  </span>
                  <div>
                    <h3 className="font-semibold text-text">{step.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-text-muted">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>

            <p className="mt-7 flex items-start gap-2 rounded-2xl bg-surface-inset p-4 text-xs text-text-muted">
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
