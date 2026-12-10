// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import PassportLanding from "./PassportLanding";
import GlobeHero from "./GlobeHero";
import FluencyJourney, { MILESTONES } from "./FluencyJourney";
import Bento from "./Bento";
import BoardingPasses from "./BoardingPasses";
import { GREETINGS } from "./greetings";
import { buildLevelTracks } from "../level-tracks";
import { DEMO_CLASS } from "../facts";

beforeAll(() => {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal("IntersectionObserver", Observer);
  vi.stubGlobal("ResizeObserver", Observer);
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
  // jsdom has no canvas; the globe draws nothing there but must not fail.
  HTMLCanvasElement.prototype.getContext = () => null;
});

afterEach(cleanup);

const { tracks, languageCount } = buildLevelTracks();

describe("PassportLanding", () => {
  it("keeps every Navbar anchor, one h1 and unique ids", () => {
    const { container } = render(<PassportLanding tracks={tracks} languageCount={languageCount} />);
    for (const id of ["how-it-works", "students", "teachers", "pricing", "faq"]) {
      expect(container.querySelector(`#${id}`), `#${id}`).not.toBeNull();
    }
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    const ids = Array.from(container.querySelectorAll("[id]")).map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
    const hrefs = Array.from(container.querySelectorAll("a")).map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/register/student");
    expect(hrefs).toContain("/register/teacher");
  });
});

describe("GlobeHero", () => {
  it("changes the greeting with the language buttons, wrapping around", () => {
    render(<GlobeHero />);
    expect(screen.getByText(GREETINGS[0].language)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next language" }));
    expect(screen.getByText(GREETINGS[1].language)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous language" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous language" }));
    expect(screen.getByText(GREETINGS[GREETINGS.length - 1].language)).toBeTruthy();
  });

  it("offers no speech button where the browser cannot speak", () => {
    render(<GlobeHero />);
    expect(screen.queryByRole("button", { name: /Hear it/ })).toBeNull();
  });

  it("speaks the greeting in its own language", () => {
    const speak = vi.fn();
    vi.stubGlobal("speechSynthesis", { speak, cancel: vi.fn() });
    vi.stubGlobal("SpeechSynthesisUtterance", class {
      lang = "";
      rate = 1;
      constructor(public text: string) {}
    });
    render(<GlobeHero />);
    fireEvent.click(screen.getByRole("button", { name: /Hear it/ }));
    expect(speak.mock.calls[0][0]).toMatchObject({ text: GREETINGS[0].word, lang: GREETINGS[0].speech });
    delete (window as { speechSynthesis?: unknown }).speechSynthesis;
  });

  it("keeps the globe out of the tab order", () => {
    const { container } = render(<GlobeHero />);
    const globeButtons = container.querySelectorAll('[aria-hidden="true"] button');
    expect(globeButtons).toHaveLength(GREETINGS.length);
    for (const button of Array.from(globeButtons)) expect(button.getAttribute("tabindex")).toBe("-1");
  });
});

describe("FluencyJourney", () => {
  it("covers the six CEFR levels and lets a visitor jump to one", async () => {
    render(<FluencyJourney tracks={tracks} />);
    expect(MILESTONES.map((m) => m.code)).toEqual(["A1", "A2", "B1", "B2", "C1", "C2"]);
    const b2 = screen.getByRole("button", { name: /Level B2/ });
    fireEvent.click(b2);
    expect(b2.getAttribute("aria-current")).toBe("step");
    // All levels are stacked for a smooth cross-fade; only the current one is exposed.
    expect(screen.getByText(MILESTONES[3].say).closest("[aria-hidden]")).toBeNull();
    expect(screen.getByText(MILESTONES[0].say).closest("[aria-hidden]")).not.toBeNull();
  });
});

describe("Bento whiteboard", () => {
  it("draws a stroke and clears it", () => {
    render(<Bento />);
    const board = screen.getByRole("img", { name: "Practice whiteboard" });
    fireEvent.pointerDown(board, { clientX: 10, clientY: 10 });
    fireEvent.pointerUp(board);
    expect(board.querySelectorAll("path")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(board.querySelectorAll("path")).toHaveLength(0);
  });
});

describe("BoardingPasses", () => {
  it("takes hourly classes from beginner all the way to proficient", () => {
    render(<BoardingPasses />);
    const hourly = screen.getByRole("heading", { name: "Hourly classes" }).closest("article")!;
    expect(within(hourly).getByRole("img", { name: "From Beginner to Proficient" }).textContent).toContain("C2");
  });

  it("prices the demo as the booking code charges it", () => {
    render(<BoardingPasses />);
    const demo = screen.getByRole("heading", { name: "Demo class" }).closest("article")!;
    expect(within(demo).getByText(`₹${DEMO_CLASS.coins}`)).toBeTruthy();
    expect(within(demo).getByText(`${DEMO_CLASS.minutes} minutes, live and 1-on-1`)).toBeTruthy();
  });
});
