// @vitest-environment jsdom
import React from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  default: (props: React.ImgHTMLAttributes<HTMLImageElement>) => <img {...props} />,
}));

import LandingPage from "./LandingPage";
import JourneySwitcher from "./components/JourneySwitcher";
import LevelExplorer from "./components/LevelExplorer";
import LandingFAQ from "./components/LandingFAQ";
import TimezoneBooking from "./components/TimezoneBooking";
import TeacherEarnings from "./components/TeacherEarnings";
import { buildLevelTracks } from "./level-tracks";
import { countryOfFlag } from "./components/Flag";
import { CANCEL_WINDOW_HOURS, DEMO_CLASS, TEACHER_SHARE_PCT } from "./facts";

beforeAll(() => {
  // jsdom has neither; framer-motion's in-view and reduced-motion hooks need them.
  class IO {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal("IntersectionObserver", IO);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  }));
});

afterEach(cleanup);

const { tracks, languageCount } = buildLevelTracks();

describe("LandingPage", () => {
  it("keeps every Navbar anchor and the core calls to action", () => {
    const { container } = render(<LandingPage tracks={tracks} languageCount={languageCount} />);
    for (const id of ["how-it-works", "students", "teachers", "pricing", "faq"]) {
      expect(container.querySelector(`#${id}`), `#${id}`).not.toBeNull();
    }
    expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/Measure every step/);
    const hrefs = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/register/student");
    expect(hrefs).toContain("/register/teacher");
  });

  it("states the demo the booking code actually sells", () => {
    render(<LandingPage tracks={tracks} languageCount={languageCount} />);
    expect(screen.getAllByText(new RegExp(`${DEMO_CLASS.minutes}-minute`)).length).toBeGreaterThan(0);
    expect(screen.queryByText(/30-minute/)).toBeNull();
  });

  it("has one h1 and ids that are unique", () => {
    const { container } = render(<LandingPage tracks={tracks} languageCount={languageCount} />);
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    const ids = Array.from(container.querySelectorAll("[id]")).map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("countryOfFlag", () => {
  it("reads the country code out of a flag emoji", () => {
    expect(countryOfFlag("🇯🇵")).toBe("jp");
    expect(countryOfFlag("🇬🇧")).toBe("gb");
    expect(countryOfFlag("not a flag")).toBeNull();
  });

  it("finds a country for every featured language", () => {
    for (const track of tracks) expect(countryOfFlag(track.flag), track.language).toMatch(/^[a-z]{2}$/);
  });
});

describe("JourneySwitcher", () => {
  it("switches between the learner and teacher paths with arrow keys", () => {
    render(<JourneySwitcher />);
    const learn = screen.getByRole("tab", { name: /I want to learn/ });
    const teach = screen.getByRole("tab", { name: /I want to teach/ });
    expect(learn.getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(learn, { key: "ArrowRight" });
    expect(teach.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(teach);
    expect(screen.getByRole("tabpanel").textContent).toMatch(/Apply as Fresher or Experienced/);
  });

  it("shows the selected step in the preview screen", async () => {
    render(<JourneySwitcher />);
    fireEvent.click(screen.getByRole("button", { name: /Book a ₹29 demo/ }));
    // The preview cross-fades, so the new screen arrives after the old one leaves.
    expect(await screen.findByText("Booking", undefined, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText(`Up to ${CANCEL_WINDOW_HOURS} h before`)).toBeTruthy();
  });
});

describe("LevelExplorer", () => {
  it("shows the official scale of the chosen language", () => {
    render(<LevelExplorer tracks={tracks} languageCount={languageCount} />);
    fireEvent.click(screen.getByRole("button", { name: /Japanese/ }));
    const ladder = screen.getByRole("radiogroup", { name: /Japanese levels/ });
    expect(within(ladder).getAllByRole("radio").map((r) => r.textContent)).toEqual(["N5", "N4", "N3", "N2", "N1"]);

    fireEvent.click(within(ladder).getByRole("radio", { name: /^N1/ }));
    expect(within(ladder).getByRole("radio", { name: /^N1/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("moves along the ladder with arrow keys", () => {
    render(<LevelExplorer tracks={tracks} languageCount={languageCount} />);
    const ladder = screen.getByRole("radiogroup");
    const checked = () => within(ladder).getAllByRole("radio").findIndex((r) => r.getAttribute("aria-checked") === "true");
    const start = checked();
    fireEvent.keyDown(within(ladder).getAllByRole("radio")[start], { key: "ArrowRight" });
    expect(checked()).toBe(start + 1);
  });
});

describe("LandingFAQ", () => {
  it("is a disclosure list with the answer linked to its question", () => {
    render(<LandingFAQ languageCount={languageCount} />);
    const question = screen.getByRole("button", { name: /Can I cancel a class/ });
    expect(question.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(question);
    expect(question.getAttribute("aria-expanded")).toBe("true");
    const answer = document.getElementById(question.getAttribute("aria-controls")!);
    expect(answer?.textContent).toContain(`${CANCEL_WINDOW_HOURS} hours`);
  });
});

describe("TimezoneBooking", () => {
  it("converts the teacher's slots and the cancel-by time into the chosen zone", () => {
    render(<TimezoneBooking />);
    fireEvent.change(screen.getByLabelText("Show times for"), { target: { value: "Asia/Kolkata" } });
    // The default slot is 18:00 in India; free cancellation ends 4 hours earlier.
    expect(screen.getByText(/Class at/).textContent).toContain("18:00");
    expect(screen.getByText(/Cancel free until/).textContent).toContain("14:00");

    fireEvent.change(screen.getByLabelText("Show times for"), { target: { value: "Europe/London" } });
    expect(screen.getByText(/Class at/).textContent).toContain("12:30");
  });
});

describe("TeacherEarnings", () => {
  it("applies the platform split to the estimate", () => {
    render(<TeacherEarnings />);
    fireEvent.change(screen.getByLabelText("Your hourly rate"), { target: { value: "1000" } });
    fireEvent.change(screen.getByLabelText("Hours a week"), { target: { value: "12" } });
    const expected = Math.round((1000 * 12 * (52 / 12) * TEACHER_SHARE_PCT) / 100).toLocaleString("en-IN");
    expect(screen.getByText(/You take home about/).parentElement?.textContent).toContain(`₹${expected}`);
  });
});
