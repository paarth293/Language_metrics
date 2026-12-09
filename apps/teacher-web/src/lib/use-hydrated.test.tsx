// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import React from "react";

import { useHydrated } from "./use-hydrated";

function Probe() {
  return <span data-testid="state">{useHydrated() ? "hydrated" : "pending"}</span>;
}

afterEach(cleanup);

describe("useHydrated", () => {
  it("is false in server-rendered HTML, so the submit button ships disabled", () => {
    expect(renderToString(<Probe />)).toContain("pending");
  });

  it("is true once the component runs in the browser", () => {
    render(<Probe />);
    expect(screen.getByTestId("state").textContent).toBe("hydrated");
  });
});
