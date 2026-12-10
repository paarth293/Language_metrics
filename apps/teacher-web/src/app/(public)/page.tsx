import PassportLanding from "@/features/landing/v2/PassportLanding";
import { buildLevelTracks } from "@/features/landing/level-tracks";

export default function HomePage() {
  // Built on the server so only the featured level ladders reach the browser.
  const { tracks, languageCount } = buildLevelTracks();
  // The previous design is still available: render `LandingPage` from "@/features/landing/LandingPage".
  return <PassportLanding tracks={tracks} languageCount={languageCount} />;
}
