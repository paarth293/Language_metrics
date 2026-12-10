// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { ignoreExtensionErrors, isExtensionError } from "./ignore-extension-errors";

const withStack = (stack: string) => Object.assign(new Error("boom"), { stack });

const METAMASK = withStack(
  "i: Failed to connect to MetaMask\n    at Object.connect (chrome-extension://nkbihfbeogaeaoehlefnkodbefgpgknn/scripts/inpage.js:9:5362)",
);
const OURS = withStack("Error: boom\n    at Hero (http://localhost:3100/_next/static/chunks/app.js:1:1)");
const MIXED = withStack(`${OURS.stack}\n    at wrap (chrome-extension://abc/inject.js:1:1)`);

describe("isExtensionError", () => {
  it("recognises the MetaMask failure", () => {
    expect(isExtensionError(METAMASK)).toBe(true);
  });

  it("never hides an error with any frame in our own code", () => {
    expect(isExtensionError(OURS)).toBe(false);
    expect(isExtensionError(MIXED)).toBe(false);
  });

  it("leaves errors it cannot attribute alone", () => {
    expect(isExtensionError(undefined)).toBe(false);
    expect(isExtensionError("nope")).toBe(false);
  });

  it("falls back to the script's file name when there is no stack", () => {
    expect(isExtensionError(null, "moz-extension://abc/content.js")).toBe(true);
  });
});

describe("ignoreExtensionErrors", () => {
  it("stops extension rejections before later listeners, and lets ours through", () => {
    ignoreExtensionErrors(window);
    const later = vi.fn();
    window.addEventListener("unhandledrejection", later);
    const reject = (reason: unknown) =>
      window.dispatchEvent(Object.assign(new Event("unhandledrejection", { cancelable: true }), { reason }));

    reject(METAMASK);
    expect(later).not.toHaveBeenCalled();
    reject(OURS);
    expect(later).toHaveBeenCalledTimes(1);
  });
});
