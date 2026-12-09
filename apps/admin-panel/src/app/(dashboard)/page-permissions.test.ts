/// <reference types="vite/client" />
/**
 * Regression guard for page-level authorization.
 *
 * Hiding a sidebar link is not access control: before this check existed, 27 of 29
 * dashboard pages called only requireAdmin(), so any active admin could open
 * /payments, /students/<id> or /audit-logs by URL whatever their role. This test
 * fails the build if any page under (dashboard) is not gated by the SAME permission
 * the sidebar requires for it (navigation.ts is the single source of truth).
 *
 * Page sources are read as raw text through Vite's glob import (no filesystem access,
 * nothing is executed).
 */
import { describe, expect, it } from "vitest";
import { adminModules } from "@/components/layout/navigation";

const sources = import.meta.glob<string>("./**/page.tsx", { query: "?raw", import: "default", eager: true });

/** Self-service pages every admin must reach (forced password change, mandatory 2FA setup). */
const SELF_SERVICE = new Set(["settings/change-password", "settings/two-factor"]);

/** Routes that exist but have no sidebar link, so navigation.ts cannot supply the permission. */
const NOT_IN_NAV = new Map<string, string>([
  ["live", "classes:manage"], // page header: "Add to the dashboard nav with permission `classes:manage`"
  ["coupons", "coupons:manage"], // permission already listed on the Operations module
]);

const navPermission = new Map<string, string>();
for (const m of adminModules) for (const l of m.contextLinks) if (l.permission) navPermission.set(l.href, l.permission);

const pages = Object.entries(sources).map(([file, src]) => ({
  src,
  rel: file.replace(/^\.\//, "").replace(/\/?page\.tsx$/, ""),
}));

describe("every dashboard page is gated by the permission the sidebar requires", () => {
  it("finds the pages", () => {
    expect(pages.length).toBeGreaterThanOrEqual(29);
  });

  for (const { src, rel } of pages) {
    const label = rel === "" ? "/" : `/${rel}`;

    if (SELF_SERVICE.has(rel)) {
      it(`${label} is self-service (requireAdmin only, by design)`, () => {
        expect(src).not.toMatch(/requirePagePermission\(|requirePermission\(/);
      });
      continue;
    }

    const segment = rel.split("/")[0] ?? "";
    const expected = NOT_IN_NAV.get(segment) ?? navPermission.get(`/${segment}`);

    it(`${label} requires ${expected ?? "<unmapped>"}`, () => {
      expect(expected, `no permission known for ${label}: add it to navigation.ts or NOT_IN_NAV`).toBeTruthy();
      expect(src, `${label} must not rely on requireAdmin() alone`).not.toMatch(/requireAdmin\(\)/);
      const gate = new RegExp(`(requirePagePermission|requirePermission)\\("${expected}"\\)`);
      expect(src, `${label} must call requirePagePermission("${expected}")`).toMatch(gate);
    });
  }
});
