import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "./rbac";

const { requireAdmin, notFound } = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error("NEXT_HTTP_ERROR_FALLBACK;404");
  }),
}));

vi.mock("./guards", () => ({ requireAdmin }));
vi.mock("next/navigation", () => ({ notFound }));

import { requirePagePermission } from "./page-guards";

function admin(over: Partial<SessionUser>): SessionUser {
  return { id: "a1", email: "a@x.test", name: "A", roleKey: "SUPPORT_ADMIN", isSuperAdmin: false, permissions: [], ...over };
}

describe("requirePagePermission", () => {
  beforeEach(() => {
    requireAdmin.mockReset();
    notFound.mockClear();
  });

  it("returns the admin when they hold the permission", async () => {
    const a = admin({ permissions: ["students:view"] });
    requireAdmin.mockResolvedValue(a);
    await expect(requirePagePermission("students:view")).resolves.toBe(a);
    expect(notFound).not.toHaveBeenCalled();
  });

  it("returns a super admin without them holding the permission explicitly", async () => {
    const a = admin({ isSuperAdmin: true, permissions: [] });
    requireAdmin.mockResolvedValue(a);
    await expect(requirePagePermission("audit:view")).resolves.toBe(a);
    expect(notFound).not.toHaveBeenCalled();
  });

  it("404s a signed-in admin who lacks the permission (Content Admin opening /payments)", async () => {
    requireAdmin.mockResolvedValue(admin({ roleKey: "CONTENT_ADMIN", permissions: ["courses:manage", "languages:manage"] }));
    await expect(requirePagePermission("payments:view")).rejects.toThrow("404");
    expect(notFound).toHaveBeenCalledTimes(1);
  });

  it("does not treat a different permission as sufficient", async () => {
    requireAdmin.mockResolvedValue(admin({ permissions: ["teachers:manage"] }));
    await expect(requirePagePermission("teachers:view")).rejects.toThrow("404");
  });

  it("lets requireAdmin's own redirect/throw through untouched (unauthenticated visitor)", async () => {
    requireAdmin.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(requirePagePermission("students:view")).rejects.toThrow("NEXT_REDIRECT");
    expect(notFound).not.toHaveBeenCalled();
  });
});
