// @vitest-environment jsdom
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/image", () => ({
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  default: (props: React.ImgHTMLAttributes<HTMLImageElement>) => <img {...props} />,
}));
vi.mock("framer-motion", () => ({
  motion: {
    div: ({ children, className }: { children: React.ReactNode; className?: string }) => <div className={className}>{children}</div>,
  },
}));

import LanguageMarquee from "./LanguageMarquee";

afterEach(cleanup);

describe("LanguageMarquee", () => {
  it("keeps the moving rows out of the accessibility tree and the tab order", () => {
    const { container } = render(<LanguageMarquee />);
    const rows = container.querySelectorAll('[aria-hidden="true"]');
    expect(rows).toHaveLength(2);
    for (const row of Array.from(rows)) {
      const links = Array.from(row.querySelectorAll("a"));
      expect(links.length).toBeGreaterThan(0);
      for (const link of links) expect(link.getAttribute("tabindex")).toBe("-1");
    }
  });

  it("offers exactly one real link to keyboard and screen-reader users", () => {
    render(<LanguageMarquee />);
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0].textContent).toMatch(/Browse all languages/i);
    expect(links[0].getAttribute("href")).toBe("/student/discover");
  });

  it("does not read each language twice (flag alt text is empty)", () => {
    const { container } = render(<LanguageMarquee />);
    for (const img of Array.from(container.querySelectorAll("img"))) expect(img.getAttribute("alt")).toBe("");
  });

  it("stops moving for people who ask for reduced motion", () => {
    const { container } = render(<LanguageMarquee />);
    const tracks = container.querySelectorAll(".animate-marquee");
    expect(tracks).toHaveLength(2);
    for (const track of Array.from(tracks)) expect(track.className).toContain("motion-reduce:animate-none");
  });
});
