// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@repo/ui/useCookieConsent", () => ({
  useCookieConsent: () => ({ visible: true, choose: vi.fn() }),
}));

import { CookieConsent } from "./CookieConsent";

describe("CookieConsent", () => {
  it("lets clicks pass through the full-width wrapper so it cannot cover the button under it", () => {
    render(<CookieConsent />);
    const card = screen.getByText("We use cookies").closest("div.pointer-events-auto");
    expect(card).not.toBeNull();
    expect(card?.parentElement?.className).toContain("pointer-events-none");
  });

  it("keeps the Accept and Decline buttons clickable", () => {
    render(<CookieConsent />);
    for (const name of ["Accept", "Decline"]) {
      expect(screen.getByRole("button", { name }).closest(".pointer-events-auto")).not.toBeNull();
    }
  });
});
