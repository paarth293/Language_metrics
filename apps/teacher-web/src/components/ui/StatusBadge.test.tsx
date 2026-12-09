// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import React from "react";
import StatusBadge from "./StatusBadge";

afterEach(cleanup);

describe("StatusBadge", () => {
  it.each([
    ["PENDING", "Pending review", "pending"],
    ["INTERVIEW_SCHEDULED", "Interview scheduled", "info"],
    ["APPROVED", "Approved", "success"],
    ["REJECTED", "Rejected", "danger"],
  ] as const)("%s renders %s using the shared %s status tone", (status, label, tone) => {
    render(<StatusBadge status={status} />);
    const el = screen.getByText(label);
    expect(el.className).toContain("lm-status");
    expect(el.getAttribute("data-tone")).toBe(tone);
  });

  it("uses no raw palette colours (those bypass the AA-checked status tokens)", () => {
    render(<StatusBadge status="APPROVED" />);
    expect(screen.getByText("Approved").className).not.toMatch(/emerald|sky-|red-|gold-dark/);
  });
});
