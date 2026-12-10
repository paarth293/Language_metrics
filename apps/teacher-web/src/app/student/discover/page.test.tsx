// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PortalProvider } from "@repo/student-portal";
import { clearCache } from "@repo/ui/resource-cache";
import DiscoverPage from "./page";

describe("DiscoverPage language dropdown", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    clearCache();
    sessionStorage.clear();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        teachers: [
          {
            id: "teacher-1",
            name: "Priyanshu",
            avatar: null,
            languages: ["Hindi", "English"],
            rating: 0,
            reviews: 0,
            hourlyRate: 500,
            currency: "INR",
            demoRate: 29,
            headline: null,
            nextAvailable: "Sun, 09:00",
            experienceLevel: "FRESHER",
            availability: true,
          },
        ],
        currency: "INR",
        pagination: { nextCursor: null, hasMore: false },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    cleanup();
    clearCache();
    sessionStorage.clear();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("renders languages inside the filter dropdown and filters teachers cleanly", async () => {
    render(
      <PortalProvider basePath="/student">
        <DiscoverPage />
      </PortalProvider>
    );

    await waitFor(() => expect(screen.getByText("Priyanshu")).toBeTruthy());

    // Language filter is now a dropdown menu rather than a clipped pill bar
    const langTrigger = screen.getByRole("button", { name: "Language" });
    expect(langTrigger.getAttribute("aria-haspopup")).toBe("listbox");
    expect(langTrigger.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(langTrigger);
    expect(langTrigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("option", { name: "All languages" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Italian" })).toBeTruthy();

    fireEvent.click(screen.getByRole("option", { name: "Spanish" }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some((call) => String(call[0]).includes("language=Spanish"))
      ).toBe(true)
    );

    const activeTrigger = screen.getByRole("button", { name: "Spanish" });
    fireEvent.click(activeTrigger);
    fireEvent.click(screen.getByRole("option", { name: "All languages" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Language" })).toBeTruthy());
  });
});
