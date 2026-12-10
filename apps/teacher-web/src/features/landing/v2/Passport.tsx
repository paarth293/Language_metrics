"use client";

import { motion } from "framer-motion";
import { BadgeCheck, CalendarClock, FileText, Languages, UserRound } from "lucide-react";
import { cn } from "@/lib/cn";
import { INTERVIEW_WITHIN_DAYS } from "../facts";
import { Eyebrow, PreviewTag, Reveal, SectionHeading } from "../components/primitives";

const STAGES = [
  { icon: FileText, stamp: "Documents", ring: "checked", title: "Their paperwork", body: "Qualifications are uploaded and reviewed. Experienced teachers add proof of past teaching.", tone: "text-[#3d32a0] border-[#3d32a0]", turn: -12 },
  { icon: Languages, stamp: "Language", ring: "certified", title: "Their language", body: "A proficiency certificate shows they really command what they teach.", tone: "text-[#a36e1a] border-[#a36e1a]", turn: 9 },
  { icon: CalendarClock, stamp: "Interview", ring: "passed", title: "A real conversation", body: `Within ${INTERVIEW_WITHIN_DAYS} days, a person on our team interviews them live. No bots.`, tone: "text-[#a0271e] border-[#a0271e]", turn: -6 },
  { icon: BadgeCheck, stamp: "Verified", ring: "approved", title: "Then, and only then", body: "Our team approves them, and their profile appears in your search.", tone: "text-[#0f6b58] border-[#0f6b58]", turn: 14 },
];

/** Verification told as a passport being stamped, one check at a time. */
export default function Passport() {
  return (
    <section className="relative overflow-hidden border-y border-border bg-surface-2 py-24 md:py-32">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          eyebrow={<Eyebrow tone="trust">Teacher verification</Eyebrow>}
          title={<>No stamps, <span className="text-trust-hover dark:text-trust">no students.</span></>}
          lead="Every teacher earns four stamps before you ever see their name. We check each one by hand."
        />

        <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
          <ol className="space-y-7">
            {STAGES.map((s, i) => (
              <li key={s.stamp}>
                <Reveal delay={i * 0.06} className="flex gap-5">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl border border-border bg-surface text-gold-strong shadow-sm">
                    <s.icon className="h-5 w-5" />
                  </span>
                  <div>
                    <h3 className="font-display text-xl font-semibold text-text">{s.title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-text-muted">{s.body}</p>
                  </div>
                </Reveal>
              </li>
            ))}
          </ol>

          {/* The passport. Fixed paper colours: it is an object, not a themed surface. */}
          <div aria-hidden="true" className="mx-auto w-full max-w-xl -rotate-2 rounded-[1.75rem] bg-[#231d5e] p-3 shadow-2xl">
            <div className="grid overflow-hidden rounded-[1.25rem] bg-[#faf6ea] text-[#1a1547] sm:grid-cols-[0.85fr_1.15fr]">
              <div className="border-b-2 border-dashed border-[#d9cfae] p-6 sm:border-b-0 sm:border-r-2">
                <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-[#8a5c14]">Language Metrics</p>
                <p className="font-display text-lg font-bold">Teacher passport</p>
                <div className="mt-5 grid aspect-[4/5] w-28 place-items-center rounded-xl bg-gradient-to-b from-[#d4d2f9] to-[#a9a5f0]">
                  <UserRound className="h-16 w-16 text-[#2e2578]" strokeWidth={1.2} />
                </div>
                <dl className="mt-5 space-y-2 text-sm">
                  <div><dt className="text-[10px] font-bold uppercase tracking-wider text-[#8a93a6]">Name</dt><dd className="font-bold">Your next teacher</dd></div>
                  <div><dt className="text-[10px] font-bold uppercase tracking-wider text-[#8a93a6]">Teaches</dt><dd className="font-bold">日本語 · Japanese</dd></div>
                </dl>
                <PreviewTag className="mt-4 border-[#d9cfae] bg-[#f2ecdd] text-[#4e5674]" />
              </div>

              <div className="relative grid grid-cols-2 place-items-center gap-4 bg-[radial-gradient(circle_at_50%_50%,rgba(199,152,47,.12),transparent_70%)] p-5 sm:p-6">
                {STAGES.map((s, i) => (
                  <motion.div
                    key={s.stamp}
                    initial={{ opacity: 0, scale: 2.4, rotate: s.turn * 3 }}
                    whileInView={{ opacity: 0.92, scale: 1, rotate: s.turn }}
                    viewport={{ once: true, margin: "-120px" }}
                    transition={{ delay: 0.35 + i * 0.5, type: "spring", stiffness: 320, damping: 18 }}
                    className={cn(
                      "grid aspect-square w-full max-w-[8rem] place-items-center rounded-full border-[3px] border-double p-1 text-center mix-blend-multiply",
                      s.tone,
                    )}
                  >
                    <span className="grid h-full w-full place-content-center place-items-center rounded-full border border-dashed border-current">
                      <s.icon className="mb-1 h-6 w-6" />
                      <span className="text-[11px] font-extrabold uppercase tracking-[0.12em]">{s.stamp}</span>
                      <span className="font-script text-base leading-none">{s.ring}</span>
                    </span>
                  </motion.div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
