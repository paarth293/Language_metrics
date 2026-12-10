"use client";

import { useId, useRef, useState, type KeyboardEvent } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  BadgeCheck,
  CalendarRange,
  FileCheck2,
  Globe2,
  GraduationCap,
  LineChart,
  MessagesSquare,
  Presentation,
  SlidersHorizontal,
  Ticket,
  UserRoundCheck,
  Video,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import {
  CANCEL_WINDOW_HOURS,
  DEMO_CLASS,
  INTERVIEW_WITHIN_DAYS,
  TEACHER_REGISTRATION_FEE_INR,
  TEACHER_SHARE_PCT,
} from "../facts";
import { Eyebrow, PreviewTag, SectionHeading } from "./primitives";

type RowTone = "default" | "good" | "gold";

interface Step {
  icon: LucideIcon;
  title: string;
  body: string;
  screen: { title: string; rows: { label: string; value: string; tone?: RowTone }[] };
}

const LEARNER: Step[] = [
  {
    icon: Globe2,
    title: "Choose a language and your level",
    body: "Pick what you want to speak and where you are today, on the official scale for that language.",
    screen: {
      title: "Your goal",
      rows: [
        { label: "Language", value: "Japanese" },
        { label: "Today", value: "JLPT N4" },
        { label: "Aiming for", value: "JLPT N3", tone: "gold" },
      ],
    },
  },
  {
    icon: SlidersHorizontal,
    title: "Filter verified teachers",
    body: "Narrow by budget, availability, experience and teacher gender. Only approved teachers ever appear.",
    screen: {
      title: "Discover",
      rows: [
        { label: "Budget", value: "₹400–₹700 / hr" },
        { label: "When", value: "Weekday evenings" },
        { label: "Every result", value: "Verified", tone: "good" },
      ],
    },
  },
  {
    icon: Ticket,
    title: `Book a ₹${DEMO_CLASS.coins} demo`,
    body: `A ${DEMO_CLASS.minutes}-minute first class to see if the fit is right. Times are shown in your own time zone.`,
    screen: {
      title: "Booking",
      rows: [
        { label: "Demo class", value: `${DEMO_CLASS.minutes} min` },
        { label: "Price", value: `${DEMO_CLASS.coins} coins`, tone: "gold" },
        { label: "Free cancellation", value: `Up to ${CANCEL_WINDOW_HOURS} h before`, tone: "good" },
      ],
    },
  },
  {
    icon: Video,
    title: "Learn in our live classroom",
    body: "Video, whiteboard and screen sharing in the browser. Every class is recorded automatically.",
    screen: {
      title: "Classroom",
      rows: [
        { label: "Whiteboard", value: "On" },
        { label: "Screen share", value: "Ready" },
        { label: "Recording", value: "● Live", tone: "gold" },
      ],
    },
  },
  {
    icon: LineChart,
    title: "Track progress and keep talking",
    body: "See your level climb, chat with your teacher between classes and share notes and files.",
    screen: {
      title: "Dashboard",
      rows: [
        { label: "Current level", value: "JLPT N4 → next N3", tone: "gold" },
        { label: "Messages", value: "2 new" },
        { label: "Recordings", value: "12 saved", tone: "good" },
      ],
    },
  },
];

const TEACHER: Step[] = [
  {
    icon: FileCheck2,
    title: "Apply as Fresher or Experienced",
    body: "Upload your qualifications and language certificate. Experienced teachers add proof of experience.",
    screen: {
      title: "Application",
      rows: [
        { label: "Qualifications", value: "Uploaded", tone: "good" },
        { label: "Language certificate", value: "Uploaded", tone: "good" },
        { label: "Track", value: "Experienced" },
      ],
    },
  },
  {
    icon: UserRoundCheck,
    title: "Meet us in a human interview",
    body: `Your interview is scheduled within ${INTERVIEW_WITHIN_DAYS} days and run by a person, not a test bot.`,
    screen: {
      title: "Interview",
      rows: [
        { label: "Scheduled", value: `Within ${INTERVIEW_WITHIN_DAYS} days` },
        { label: "Format", value: "Live, with our team" },
        { label: "Status", value: "Confirmed", tone: "good" },
      ],
    },
  },
  {
    icon: CalendarRange,
    title: "Get approved and set your hours",
    body: `Activate with a one-time ₹${TEACHER_REGISTRATION_FEE_INR} fee, then set weekly hours, time off, buffers and notice.`,
    screen: {
      title: "Availability",
      rows: [
        { label: "Weekly hours", value: "Mon–Fri · 17:00–21:00" },
        { label: "Buffer", value: "15 min between classes" },
        { label: "Profile", value: "Verified", tone: "good" },
      ],
    },
  },
  {
    icon: Wallet,
    title: "Teach, earn, get paid",
    body: `Keep ${TEACHER_SHARE_PCT}% of every class. Track earnings live and download a receipt for every payout.`,
    screen: {
      title: "Earnings",
      rows: [
        { label: "Your share", value: `${TEACHER_SHARE_PCT}%`, tone: "gold" },
        { label: "Next payout", value: "Scheduled" },
        { label: "Receipts", value: "PDF, every payout", tone: "good" },
      ],
    },
  },
];

const TRACKS = {
  learn: { label: "I want to learn", icon: GraduationCap, steps: LEARNER, cta: { href: "/register/student", text: "Start learning" } },
  teach: { label: "I want to teach", icon: Presentation, steps: TEACHER, cta: { href: "/register/teacher", text: "Apply to teach" } },
} as const;
type TrackKey = keyof typeof TRACKS;

const TONE: Record<RowTone, string> = {
  default: "text-text",
  good: "text-trust-hover dark:text-trust",
  gold: "text-gold-strong",
};

export default function JourneySwitcher() {
  const [track, setTrack] = useState<TrackKey>("learn");
  const [active, setActive] = useState(0);
  const baseId = useId();
  const tabRefs = useRef<Record<TrackKey, HTMLButtonElement | null>>({ learn: null, teach: null });
  const { steps, cta } = TRACKS[track];
  const step = steps[Math.min(active, steps.length - 1)];

  const selectTrack = (key: TrackKey) => {
    setTrack(key);
    setActive(0);
  };

  // WAI-ARIA tabs: arrow keys move between the two tabs.
  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const next: TrackKey = track === "learn" ? "teach" : "learn";
    selectTrack(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <section id="how-it-works" className="scroll-mt-20 bg-bg py-24 md:py-32">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow={<Eyebrow>How it works</Eyebrow>}
          title="Two sides of one classroom"
          lead="Whether you are here to learn or to teach, every step happens on Language Metrics: no outside links, no shared phone numbers."
        />

        <div role="tablist" aria-label="Choose your path" className="mx-auto mb-12 flex w-fit rounded-full border border-border bg-surface p-1.5 shadow-sm">
          {(Object.keys(TRACKS) as TrackKey[]).map((key) => {
            const t = TRACKS[key];
            const selected = key === track;
            return (
              <button
                key={key}
                ref={(el) => {
                  tabRefs.current[key] = el;
                }}
                role="tab"
                id={`${baseId}-tab-${key}`}
                aria-selected={selected}
                aria-controls={`${baseId}-panel`}
                tabIndex={selected ? 0 : -1}
                onClick={() => selectTrack(key)}
                onKeyDown={onTabKey}
                className={cn(
                  "relative flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold transition-colors focus-ring sm:px-6",
                  selected ? "text-cream dark:text-navy" : "text-text-muted hover:text-text",
                )}
              >
                {selected && (
                  <motion.span layoutId={`${baseId}-pill`} className="absolute inset-0 rounded-full bg-navy dark:bg-gold" transition={{ type: "spring", stiffness: 380, damping: 32 }} />
                )}
                <t.icon className="relative h-4 w-4" />
                <span className="relative">{t.label}</span>
              </button>
            );
          })}
        </div>

        <div
          role="tabpanel"
          id={`${baseId}-panel`}
          aria-labelledby={`${baseId}-tab-${track}`}
          className="grid items-start gap-10 lg:grid-cols-[1fr_1.05fr] lg:gap-16"
        >
          <ol className="relative space-y-2">
            <span aria-hidden="true" className="absolute bottom-6 left-[1.6rem] top-6 w-px bg-border" />
            {steps.map((s, i) => {
              const on = i === active;
              return (
                <li key={s.title}>
                  <button
                    type="button"
                    onClick={() => setActive(i)}
                    onMouseEnter={() => setActive(i)}
                    aria-current={on ? "step" : undefined}
                    className={cn(
                      "group relative flex w-full items-start gap-4 rounded-2xl p-3 text-left transition-colors focus-ring",
                      on ? "bg-surface shadow-md" : "hover:bg-surface/60",
                    )}
                  >
                    <span
                      className={cn(
                        "relative z-10 grid h-10 w-10 shrink-0 place-items-center rounded-xl border transition-colors",
                        on ? "border-gold bg-gold text-navy" : "border-border bg-surface text-text-muted",
                      )}
                    >
                      <s.icon className="h-5 w-5" />
                    </span>
                    <span className="pt-0.5">
                      <span className="flex items-baseline gap-2">
                        <span className="text-xs font-bold text-text-subtle">{String(i + 1).padStart(2, "0")}</span>
                        <span className="font-semibold text-text">{s.title}</span>
                      </span>
                      <span className={cn("mt-1 block text-sm leading-relaxed text-text-muted", on ? "" : "lg:hidden")}>{s.body}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className="lg:sticky lg:top-28">
            <div className="relative rounded-[1.75rem] border border-border bg-surface-2 p-3 shadow-lg">
              <div className="flex items-center gap-1.5 px-3 pb-3 pt-1" aria-hidden="true">
                <span className="h-2.5 w-2.5 rounded-full bg-alert/60" />
                <span className="h-2.5 w-2.5 rounded-full bg-gold/70" />
                <span className="h-2.5 w-2.5 rounded-full bg-trust/60" />
                <span className="ml-3 truncate rounded-full bg-surface-inset px-3 py-0.5 text-[11px] text-text-subtle">languagemetrics.in</span>
              </div>
              <div className="relative min-h-[19rem] overflow-hidden rounded-[1.25rem] border border-border bg-surface p-6 sm:p-8">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={`${track}-${active}`}
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.28 }}
                  >
                    <div className="mb-6 flex items-center justify-between">
                      <div className="flex items-center gap-3">
                        <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-subtle text-brand">
                          <step.icon className="h-5 w-5" />
                        </span>
                        <p className="font-display text-xl font-semibold text-text">{step.screen.title}</p>
                      </div>
                      <PreviewTag />
                    </div>
                    <dl className="divide-y divide-border rounded-2xl border border-border">
                      {step.screen.rows.map((row) => (
                        <div key={row.label} className="flex items-center justify-between gap-4 px-4 py-3.5 text-sm">
                          <dt className="text-text-muted">{row.label}</dt>
                          <dd className={cn("text-right font-semibold", TONE[row.tone ?? "default"])}>
                            {row.tone === "good" && <BadgeCheck className="mr-1 inline h-4 w-4 -translate-y-px" />}
                            {row.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <p className="mt-5 flex items-center gap-2 text-xs text-text-subtle">
                      <MessagesSquare className="h-3.5 w-3.5" /> Step {active + 1} of {steps.length}
                    </p>
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
            <div className="mt-6 flex justify-center lg:justify-start">
              <Button asChild variant="gold" size="lg" className="group">
                <Link href={cta.href}>
                  {cta.text}
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
