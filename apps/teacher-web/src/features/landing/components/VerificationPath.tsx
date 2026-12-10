"use client";

import { motion } from "framer-motion";
import { BadgeCheck, CalendarClock, Check, FileText, ShieldCheck, UserCheck } from "lucide-react";
import { INTERVIEW_WITHIN_DAYS } from "../facts";
import { Eyebrow, Reveal, SectionHeading } from "./primitives";

const STAGES = [
  {
    icon: FileText,
    title: "Documents",
    body: "Qualifications and a language proficiency certificate. Experienced teachers add proof of past teaching.",
  },
  {
    icon: CalendarClock,
    title: "Human interview",
    body: `Scheduled within ${INTERVIEW_WITHIN_DAYS} days and run by a real person. No automated shortcut.`,
  },
  {
    icon: UserCheck,
    title: "Admin approval",
    body: "Our team reviews the whole application before a profile can go live.",
  },
  {
    icon: BadgeCheck,
    title: "Verified",
    body: "Only now does the teacher appear in search and accept bookings.",
  },
];

const BADGE_MEANS = [
  "Qualifications reviewed by a person",
  "Language level proven with a certificate",
  "Interviewed live before approval",
  "Phone number and email never shown to students",
  "Every payment and message stays on the platform",
];

export default function VerificationPath() {
  return (
    <section className="relative overflow-hidden border-y border-border bg-surface-2 py-24 md:py-32">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow={<Eyebrow tone="trust" icon={<ShieldCheck className="h-3.5 w-3.5" />}>Teacher verification</Eyebrow>}
          title={
            <>
              Every teacher is checked by a person. <span className="text-trust-hover dark:text-trust">No exceptions.</span>
            </>
          }
          lead="Anyone can claim to teach. Before a teacher can accept your booking, they clear four stages, and you only ever see teachers who made it through."
        />

        <div className="grid items-start gap-10 lg:grid-cols-[1.4fr_1fr]">
          {/* The path */}
          <div className="relative grid gap-6 sm:grid-cols-2">
            {STAGES.map((stage, i) => (
              <Reveal key={stage.title} delay={i * 0.08} className="h-full">
                <div className="relative h-full rounded-[1.5rem] border border-border bg-surface p-6 shadow-sm transition-shadow hover:shadow-md">
                  <div className="mb-4 flex items-center justify-between">
                    <span className="grid h-11 w-11 place-items-center rounded-xl bg-trust-subtle text-trust-hover dark:text-trust">
                      <stage.icon className="h-5 w-5" />
                    </span>
                    <span className="font-display text-3xl font-semibold text-border-strong">{String(i + 1).padStart(2, "0")}</span>
                  </div>
                  <h3 className="text-lg font-semibold text-text">{stage.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-text-muted">{stage.body}</p>
                </div>
              </Reveal>
            ))}
          </div>

          {/* What the badge means */}
          <Reveal delay={0.2}>
            <div className="relative overflow-hidden rounded-[1.75rem] border border-trust-muted/40 bg-surface p-7 shadow-lg sm:p-8">
              <motion.div
                aria-hidden="true"
                initial={{ rotate: -20, scale: 0.6, opacity: 0 }}
                whileInView={{ rotate: 0, scale: 1, opacity: 1 }}
                viewport={{ once: true }}
                transition={{ type: "spring", stiffness: 140, damping: 14, delay: 0.3 }}
                className="mb-6 grid h-20 w-20 place-items-center rounded-full bg-trust text-white shadow-[0_0_0_8px_var(--color-trust-subtle)]"
              >
                <BadgeCheck className="h-10 w-10" />
              </motion.div>
              <h3 className="font-display text-2xl font-semibold text-text">What “Verified” means</h3>
              <ul className="mt-5 space-y-3">
                {BADGE_MEANS.map((item) => (
                  <li key={item} className="flex items-start gap-3 text-sm text-text-muted">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-trust-subtle text-trust-hover dark:text-trust">
                      <Check className="h-3 w-3" strokeWidth={3} />
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
              <p className="mt-6 rounded-xl bg-trust-subtle px-4 py-3 text-sm font-semibold text-trust-hover dark:text-trust">
                Zero unverified teachers in search results.
              </p>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
