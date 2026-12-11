"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { MotionConfig } from "framer-motion";
import VisionSection from "@/features/home/components/VisionSection";
import TeacherEarnings from "../components/TeacherEarnings";
import LandingFAQ from "../components/LandingFAQ";
import type { LevelTrack } from "../level-tracks";
import GlobeHero from "./GlobeHero";
import ScriptBand from "./ScriptBand";
import FluencyJourney from "./FluencyJourney";
import Bento from "./Bento";
import Passport from "./Passport";
import BoardingPasses from "./BoardingPasses";
import Finale from "./Finale";

/**
 * Lets the browser skip a section while it is off screen. Without this the
 * globe, blurs and cards elsewhere on the page cost frames while the visitor
 * scrolls the animated journey.
 *
 * Each section is drawn once on load before skipping starts, so it does not
 * stall being drawn for the first time mid-scroll, and its real height is
 * measured to stand in for it while skipped (otherwise menu links land in the
 * wrong place).
 */
function Offscreen({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setHeight(ref.current?.offsetHeight ?? null), 1200);
    return () => window.clearTimeout(id);
  }, []);
  return (
    <div ref={ref} style={height ? { contentVisibility: "auto", containIntrinsicBlockSize: `auto ${height}px` } : undefined}>
      {children}
    </div>
  );
}

/**
 * "Your passport to a new language": arrive (globe) → travel (the climb) →
 * what's on board → who flies you (passport) → tickets → crew → depart.
 * Section ids (how-it-works, students, teachers, pricing, faq) are the Navbar's anchors.
 */
export default function PassportLanding({ tracks, languageCount }: { tracks: LevelTrack[]; languageCount: number }) {
  return (
    <MotionConfig reducedMotion="user">
      {/* overflow-x-clip, not hidden: `hidden` would stop the journey section from pinning. */}
      <main className="overflow-x-clip">
        <Offscreen><GlobeHero /></Offscreen>
        <ScriptBand languageCount={languageCount} />
        <div className="h-16 bg-bg" />
        <FluencyJourney tracks={tracks} />
        <Offscreen><Bento /></Offscreen>
        <Offscreen><Passport /></Offscreen>
        <Offscreen><BoardingPasses /></Offscreen>
        <Offscreen><TeacherEarnings /></Offscreen>
        <Offscreen><VisionSection /></Offscreen>
        <Offscreen><LandingFAQ languageCount={languageCount} /></Offscreen>
        <Offscreen><Finale /></Offscreen>
      </main>
    </MotionConfig>
  );
}
