/**
 * F-2.5 regression: revoking ANOTHER user's sessions must not touch the acting
 * admin's cookies. Evidence class: MOCKED (cookies and Redis are fakes).
 */
import { describe, it, expect, vi } from "vitest";

const calls = vi.hoisted(() => ({ cookieWrites: [] as string[], revoked: [] as string[] }));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => ({ value: "admin-refresh-token" }),
    set: (name: string) => { calls.cookieWrites.push(name); },
  }),
}));
vi.mock("./redis-session", () => ({
  storeRefreshSession: async () => {},
  revokeRefreshSession: async () => { calls.revoked.push("single"); },
  revokeAllRefreshSessions: async (id: string) => { calls.revoked.push(id); },
}));

import { invalidateAllUserSessions } from "./session";

describe("invalidateAllUserSessions", () => {
  it("revokes the target's sessions and leaves the admin's cookies alone", async () => {
    await invalidateAllUserSessions("teacher-1");
    expect(calls.revoked).toEqual(["teacher-1"]);
    expect(calls.cookieWrites).toEqual([]);
  });
});
