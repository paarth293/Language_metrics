// @vitest-environment node
import { describe, expect, it } from "vitest";
import { DEMO_CLASS_COINS, DEMO_CLASS_MINUTES, STUDENT_CANCEL_WINDOW_HOURS } from "@repo/live-classes";
import { PLATFORM_COMMISSION_PCT } from "@repo/api-contracts";
import { CANCEL_WINDOW_HOURS, DEMO_CLASS, TEACHER_SHARE_PCT, inr } from "./facts";
import { buildLevelTracks } from "./level-tracks";

describe("landing facts match the product", () => {
  it("states the demo class the booking code charges", () => {
    expect(DEMO_CLASS).toEqual({ coins: DEMO_CLASS_COINS, minutes: DEMO_CLASS_MINUTES });
  });

  it("states the teacher share the commission split pays", () => {
    expect(TEACHER_SHARE_PCT).toBe(100 - PLATFORM_COMMISSION_PCT);
  });

  it("states the cancellation window the cancel route enforces", () => {
    expect(CANCEL_WINDOW_HOURS).toBe(STUDENT_CANCEL_WINDOW_HOURS);
  });

  it("formats rupees the Indian way", () => {
    expect(inr(45000)).toBe("₹45,000");
    expect(inr(123456.4)).toBe("₹1,23,456");
  });
});

describe("level tracks", () => {
  const { tracks, languageCount } = buildLevelTracks();

  it("reads ladders from the product's language config", () => {
    expect(languageCount).toBeGreaterThanOrEqual(45);
    expect(tracks.length).toBeGreaterThanOrEqual(8);
    for (const track of tracks) expect(track.steps.length).toBeGreaterThan(1);
  });

  it("uses each language's official scale", () => {
    const system = (language: string) => tracks.find((t) => t.language === language)?.system;
    expect(system("Japanese")).toBe("JLPT");
    expect(system("Mandarin Chinese")).toBe("HSK");
    expect(system("Korean")).toBe("TOPIK");
    expect(system("Spanish")).toBe("CEFR");
  });

  it("describes CEFR levels in English and keeps the native level name", () => {
    const french = tracks.find((t) => t.language === "French")!;
    expect(french.steps[0]).toEqual({
      code: "A1",
      name: "Débutant",
      description: "Can understand and use basic phrases",
    });
  });
});
