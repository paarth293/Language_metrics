"use client";

import { MotionConfig } from "framer-motion";
import LanguageMarquee from "@/features/home/components/LanguageMarquee";
import VisionSection from "@/features/home/components/VisionSection";
import type { LevelTrack } from "./level-tracks";
import LandingHero from "./components/LandingHero";
import ProofStrip from "./components/ProofStrip";
import JourneySwitcher from "./components/JourneySwitcher";
import LevelExplorer from "./components/LevelExplorer";
import ClassroomShowcase from "./components/ClassroomShowcase";
import TimezoneBooking from "./components/TimezoneBooking";
import VerificationPath from "./components/VerificationPath";
import PricingPlans from "./components/PricingPlans";
import TeacherEarnings from "./components/TeacherEarnings";
import LandingFAQ from "./components/LandingFAQ";
import FinalCTA from "./components/FinalCTA";

/**
 * The public landing page, told in the order a visitor decides:
 * promise → proof → how it works → why it's different → price → who we are → doubts → act.
 * Section ids (how-it-works, students, teachers, pricing, faq) are the Navbar's anchors.
 */
export default function LandingPage({ tracks, languageCount }: { tracks: LevelTrack[]; languageCount: number }) {
  return (
    // "user": honour the OS reduce-motion setting for every animation on the page.
    <MotionConfig reducedMotion="user">
      <main>
        <LandingHero />
        <ProofStrip />
        <div className="pt-10">
          <LanguageMarquee />
        </div>
        <JourneySwitcher />
        <LevelExplorer tracks={tracks} languageCount={languageCount} />
        <ClassroomShowcase />
        <TimezoneBooking />
        <VerificationPath />
        <PricingPlans />
        <TeacherEarnings />
        <VisionSection />
        <LandingFAQ languageCount={languageCount} />
        <FinalCTA />
      </main>
    </MotionConfig>
  );
}
