// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import React from "react";
import { Users } from "lucide-react";
import { MetricCard } from "./MetricCard";

afterEach(cleanup);

describe("MetricCard", () => {
  it("prints a zero value as 0", () => {
    render(<MetricCard icon={Users} label="Students" value={0} />);
    expect(screen.getByText("0")).toBeTruthy();
  });

  it("renders figures in the sans face with tabular digits, not the slashed-zero monospace", () => {
    render(<MetricCard icon={Users} label="Earned" value="₹10" />);
    const value = screen.getByText("₹10");
    expect(value.className).toContain("lm-figure");
    expect(value.className).not.toContain("font-mono");
  });

  it("wraps a long figure instead of truncating digits away", () => {
    render(<MetricCard icon={Users} label="Earned" value="₹12,34,567" />);
    const value = screen.getByText("₹12,34,567");
    expect(value.className).not.toContain("truncate");
    expect(value.className).toContain("overflow-wrap:anywhere");
  });

  it("shows the trend chip and helper together", () => {
    render(
      <MetricCard icon={Users} label="Earned" value="₹5" helper="this month" trend={{ direction: "up", label: "12%" }} />
    );
    expect(screen.getByText("12%")).toBeTruthy();
    expect(screen.getByText("this month")).toBeTruthy();
  });
});
