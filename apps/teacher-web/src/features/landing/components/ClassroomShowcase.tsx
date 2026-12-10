"use client";

import { motion } from "framer-motion";
import { Layers, Lock, Mic, MonitorUp, PenLine, ShieldOff, Video, VideoIcon } from "lucide-react";
import { Reveal, SectionHeading } from "./primitives";

const FEATURES = [
  { icon: PenLine, title: "Shared whiteboard", body: "Draw, annotate and write together, right on the class screen." },
  { icon: MonitorUp, title: "Screen sharing", body: "Slides, documents or a browser tab, without leaving the class." },
  { icon: VideoIcon, title: "Automatic recording", body: "Every class records from the first minute. Nobody has to press a button." },
  { icon: Lock, title: "Private by design", body: "No data shared with Google, Meta, Zoom or Jio. Recordings stay on our own servers." },
  { icon: ShieldOff, title: "No outside links", body: "No Meet links, Zoom installs or meeting codes. Class opens inside the app." },
  { icon: Layers, title: "Built to scale", body: "Many classes run side by side without ever touching each other." },
];

/** A stylised, non-interactive picture of a class in progress. */
function ClassroomMock() {
  return (
    <div aria-hidden="true" className="relative">
      <div className="absolute -inset-8 rounded-[3rem] bg-gold/20 blur-3xl" />
      <div className="relative overflow-hidden rounded-[1.75rem] border border-white/10 bg-[#141036] shadow-2xl">
        {/* Top bar */}
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3 text-xs text-cream/70">
          <span className="font-semibold text-cream">Japanese · Lesson 12</span>
          <span className="flex items-center gap-1.5 rounded-full bg-alert/15 px-2.5 py-1 font-bold text-[#ff9b93]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#ff6b5e] motion-reduce:animate-none" /> REC 24:13
          </span>
        </div>

        <div className="grid gap-3 p-3 sm:grid-cols-[1fr_9.5rem]">
          {/* Whiteboard */}
          <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-[#fbf8f1] p-5 sm:aspect-auto sm:min-h-[17rem]">
            <div className="absolute inset-0 bg-[linear-gradient(#e9e2d0_1px,transparent_1px)] [background-size:100%_28px] opacity-60" />
            <div className="relative">
              <motion.p
                initial={{ opacity: 0 }}
                whileInView={{ opacity: 1 }}
                viewport={{ once: true }}
                transition={{ delay: 0.3 }}
                className="font-script text-3xl text-[#231d5e] sm:text-4xl"
              >
                猫 <span className="text-[#a36e1a]">neko</span> = cat
              </motion.p>
              <svg viewBox="0 0 260 40" className="-mt-1 h-8 w-56 text-[#c7982f]">
                <motion.path
                  d="M4 26 C 60 8, 120 34, 170 18 S 240 12, 256 22"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="4"
                  strokeLinecap="round"
                  initial={{ pathLength: 0 }}
                  whileInView={{ pathLength: 1 }}
                  viewport={{ once: true }}
                  transition={{ delay: 0.8, duration: 1.1 }}
                />
              </svg>
              <motion.p
                initial={{ opacity: 0 }}
                whileInView={{ opacity: 1 }}
                viewport={{ once: true }}
                transition={{ delay: 1.6 }}
                className="mt-3 font-script text-2xl text-[#4e5674] sm:text-3xl"
              >
                猫が好きです。 <span className="text-[#5046c8]">I like cats.</span>
              </motion.p>
              <motion.svg
                viewBox="0 0 120 60"
                className="absolute right-0 top-16 hidden h-16 w-28 text-[#5046c8] sm:block"
                initial={{ opacity: 0 }}
                whileInView={{ opacity: 1 }}
                viewport={{ once: true }}
                transition={{ delay: 2.2 }}
              >
                <ellipse cx="60" cy="30" rx="54" ry="24" fill="none" stroke="currentColor" strokeWidth="3" strokeDasharray="6 6" />
              </motion.svg>
            </div>
            <span className="absolute bottom-3 left-3 flex items-center gap-1.5 rounded-full bg-[#231d5e] px-2.5 py-1 text-[10px] font-bold text-cream">
              <PenLine className="h-3 w-3" /> Whiteboard
            </span>
          </div>

          {/* Video tiles */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-1">
            {[
              { who: "Teacher", initials: "AK", from: "from-[#5046c8]", to: "to-[#231d5e]" },
              { who: "You", initials: "You", from: "from-[#c7982f]", to: "to-[#6b4c10]" },
            ].map((tile) => (
              <div key={tile.who} className={`relative grid aspect-video place-items-center rounded-2xl bg-gradient-to-br sm:aspect-[4/3.4] ${tile.from} ${tile.to}`}>
                <span className="grid h-11 w-11 place-items-center rounded-full bg-white/15 text-sm font-bold text-white ring-2 ring-white/25">{tile.initials}</span>
                <span className="absolute bottom-2 left-2 flex items-center gap-1 rounded-full bg-black/35 px-2 py-0.5 text-[10px] font-semibold text-white">
                  <Mic className="h-2.5 w-2.5" /> {tile.who}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Controls */}
        <div className="flex items-center justify-center gap-2 border-t border-white/10 px-4 py-3">
          {[Mic, Video, MonitorUp, PenLine].map((Icon, i) => (
            <span key={i} className={`grid h-9 w-9 place-items-center rounded-full ${i === 3 ? "bg-gold text-navy" : "bg-white/10 text-cream"}`}>
              <Icon className="h-4 w-4" />
            </span>
          ))}
          <span className="ml-2 rounded-full bg-[#dc4c3e] px-4 py-2 text-xs font-bold text-white">Leave</span>
        </div>
      </div>
    </div>
  );
}

export default function ClassroomShowcase() {
  return (
    <section className="relative overflow-hidden bg-[var(--primitive-indigo-950)] py-24 text-cream md:py-32">
      <div aria-hidden="true" className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(199,152,47,0.18),transparent_55%),radial-gradient(ellipse_at_bottom_left,rgba(80,70,200,0.25),transparent_55%)]" />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHeading
          invert
          eyebrow={
            <span className="inline-flex items-center gap-2 rounded-full border border-gold/40 bg-gold/10 px-3.5 py-1 text-[11px] font-bold uppercase tracking-[0.16em] text-gold">
              <Video className="h-3.5 w-3.5" /> The live classroom
            </span>
          }
          title={
            <>
              A classroom we built ourselves, <span className="font-script text-[1.15em] font-normal text-gold">for languages.</span>
            </>
          }
          lead="Not borrowed from a video-call app. Every class runs on our own self-hosted system, with the tools a language lesson actually needs."
        />

        <div className="grid items-center gap-14 lg:grid-cols-[1.15fr_1fr] lg:gap-16">
          <Reveal>
            <ClassroomMock />
          </Reveal>

          <div className="grid gap-x-8 gap-y-7 sm:grid-cols-2">
            {FEATURES.map((f, i) => (
              <Reveal key={f.title} delay={0.05 * i}>
                <span className="mb-3 grid h-10 w-10 place-items-center rounded-xl border border-white/10 bg-white/5 text-gold">
                  <f.icon className="h-5 w-5" />
                </span>
                <h3 className="font-semibold text-cream">{f.title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-cream/70">{f.body}</p>
              </Reveal>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
