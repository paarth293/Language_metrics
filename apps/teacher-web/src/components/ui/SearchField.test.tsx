// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { SearchField } from "./SearchField";
import { FilterChips } from "./FilterChips";

afterEach(cleanup);

describe("SearchField", () => {
  it("has an accessible name from its label even though the label is visually hidden", () => {
    render(<SearchField label="Search students by name" value="" onChange={() => {}} />);
    expect(screen.getByRole("searchbox", { name: "Search students by name" })).toBeTruthy();
  });

  it("reports typing and offers a clear button only when there is text", () => {
    const onChange = vi.fn();
    const { rerender } = render(<SearchField label="Search" value="" onChange={onChange} />);
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ana" } });
    expect(onChange).toHaveBeenCalledWith("ana");
    rerender(<SearchField label="Search" value="ana" onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(onChange).toHaveBeenLastCalledWith("");
  });
});

describe("FilterChips", () => {
  it("is a named group of toggle buttons that reports which one is pressed", () => {
    const onChange = vi.fn();
    render(
      <FilterChips
        label="Filter by level"
        value="ALL"
        onChange={onChange}
        items={[
          { value: "ALL", label: "All levels" },
          { value: "A1", label: "A1" },
        ]}
      />
    );
    expect(screen.getByRole("group", { name: "Filter by level" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "All levels" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "A1" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "A1" }));
    expect(onChange).toHaveBeenCalledWith("A1");
  });
});
