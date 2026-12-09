// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";

const replace = vi.fn();
let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/students",
  // A fresh object on every call, like Next hands back after each navigation.
  useSearchParams: () => new URLSearchParams(search),
}));

import { SearchInput } from "./SearchInput";

beforeEach(() => {
  vi.useFakeTimers();
  replace.mockClear();
  search = "";
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("SearchInput", () => {
  it("does not navigate on mount, which would refetch the page forever", () => {
    const { rerender } = render(<SearchInput />);
    act(() => { vi.advanceTimersByTime(1000); });
    rerender(<SearchInput />);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(replace).not.toHaveBeenCalled();
  });

  it("leaves ?page= alone when the search text already matches the URL", () => {
    search = "q=maria&page=3";
    render(<SearchInput />);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(replace).not.toHaveBeenCalled();
  });

  it("navigates once when the text changes, resetting the page", () => {
    search = "page=3";
    render(<SearchInput />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "maria" } });
    act(() => { vi.advanceTimersByTime(400); });
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith("/students?q=maria");
  });
});
