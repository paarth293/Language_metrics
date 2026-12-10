/**
 * Level ladders for the landing page's "progress you can measure" section,
 * read from the same language config the product uses for every level
 * dropdown and filter. Called from the (server) page so the full language
 * table never ships to the browser; only the few featured ladders do.
 */
import { LANGUAGES } from "@repo/languages";

export interface LevelStep {
  code: string;
  /** The level's own name in that language's config, e.g. "Débutant". */
  name: string;
  description: string;
}

export interface LevelTrack {
  language: string;
  flag: string;
  system: string;
  steps: LevelStep[];
}

const FEATURED = [
  "English",
  "Spanish",
  "French",
  "German",
  "Hindi",
  "Japanese",
  "Mandarin Chinese",
  "Korean",
  "Arabic",
  "Russian",
];

/** "A1 — Débutant" → "Débutant"; labels without a dash keep their full text. */
function levelName(label: string): string {
  const parts = label.split("—");
  return (parts[1] ?? parts[0]).trim();
}

export function buildLevelTracks(): { tracks: LevelTrack[]; languageCount: number } {
  const english = LANGUAGES.find((l) => l.name === "English");
  // CEFR descriptions are written in each language; show the English ones so
  // every visitor can read them, and keep the native level name as a flourish.
  const cefrInEnglish = new Map(english?.levels.map((l) => [l.shortLabel, l.description]));

  const tracks = FEATURED.flatMap((name) => {
    const config = LANGUAGES.find((l) => l.name === name);
    if (!config) return [];
    const isCefr = config.levelSystem.startsWith("CEFR");
    return [{
      language: config.name,
      flag: config.flag,
      system: config.levelSystem,
      steps: config.levels.map((level) => ({
        code: level.shortLabel,
        name: levelName(level.label),
        description: (isCefr && cefrInEnglish.get(level.shortLabel)) || level.description,
      })),
    }];
  });

  return { tracks, languageCount: LANGUAGES.length };
}
