"use client";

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
 * "Your passport to a new language": arrive (globe) → travel (the climb) →
 * what's on board → who flies you (passport) → tickets → crew → depart.
 * Section ids (how-it-works, students, teachers, pricing, faq) are the Navbar's anchors.
 */
export default function PassportLanding({ tracks, languageCount }: { tracks: LevelTrack[]; languageCount: number }) {
  return (
    <MotionConfig reducedMotion="user">
      {/* overflow-x-clip, not hidden: `hidden` would stop the journey section from pinning. */}
      <main className="overflow-x-clip">
        <GlobeHero />
        <ScriptBand languageCount={languageCount} />
        <div className="h-16 bg-bg" />
        <FluencyJourney tracks={tracks} />
        <Bento />
        <Passport />
        <BoardingPasses />
        <TeacherEarnings />
        <VisionSection />
        <LandingFAQ languageCount={languageCount} />
        <Finale />
      </main>
    </MotionConfig>
  );
}
