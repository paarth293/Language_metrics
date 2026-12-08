import { fireEvent, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// Real React (no mock of useActionState).
vi.mock("./actions", () => ({ loginAction: vi.fn() }));

import LoginForm from "./login-form";

/**
 * React resets a form when its action finishes, which emptied the email and
 * password fields after the password step; the two-factor step was then sent
 * with an empty email and password and always failed (observed in Chromium:
 * 22 and 18 characters before, 0 and 0 after). The `reset` event is
 * cancelable, so the form cancels it. jsdom does not run React's own
 * post-action reset, so the whole two-step sign-in is covered by the browser
 * spec (tests/e2e/isolated/admin-journey.spec.ts); this pins the mechanism.
 */
describe("LoginForm: the form is never reset behind the user's back", () => {
  it("cancels a reset event, so typed credentials survive into the two-factor step", () => {
    const { container } = render(<LoginForm csrfToken="token" />);
    const form = container.querySelector("form");
    expect(form).not.toBeNull();

    const notCancelled = fireEvent(form!, new Event("reset", { bubbles: true, cancelable: true }));

    expect(notCancelled).toBe(false);
  });

  it("still posts through the server action, so a submit before the page has hydrated is a POST and never a GET with the password in the URL", () => {
    const { container } = render(<LoginForm csrfToken="token" />);
    const form = container.querySelector("form")!;
    expect(form.getAttribute("method")?.toLowerCase() ?? "post").not.toBe("get");
    expect(form.hasAttribute("onsubmit")).toBe(false);
  });
});
