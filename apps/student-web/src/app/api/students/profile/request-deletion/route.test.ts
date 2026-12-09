import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { requireAuth, count, update, revoke, rateLimitRedis } = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  count: vi.fn(),
  update: vi.fn(),
  revoke: vi.fn(),
  rateLimitRedis: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuth }));
vi.mock("@/lib/db", () => ({ prisma: { booking: { count }, studentProfile: { update } } }));
vi.mock("@/lib/redis-session", () => ({ revokeAllRefreshSessions: revoke }));
vi.mock("@/lib/rate-limit", () => ({ rateLimitRedis }));
vi.mock("@repo/live-classes", () => ({ ERASURE_GRACE_DAYS: 30 }));

import { POST } from "./route";

const USER = "11111111-1111-4111-8111-111111111111";
const call = () => POST(new NextRequest("http://localhost/api/students/profile/request-deletion", { method: "POST" }));

beforeEach(() => {
  vi.resetAllMocks();
  requireAuth.mockResolvedValue({ user: { sub: USER } });
  rateLimitRedis.mockResolvedValue(false);
  count.mockResolvedValue(0);
  update.mockResolvedValue({});
  revoke.mockResolvedValue(undefined);
});

describe("POST /api/students/profile/request-deletion", () => {
  it("blocks the account, records when deletion was asked for, and signs the student out", async () => {
    const before = Date.now();

    const res = await call();

    expect(res.status).toBe(200);
    const { data } = update.mock.calls[0]![0];
    expect(update.mock.calls[0]![0].where).toEqual({ userId: USER });
    expect(data.status).toBe("SUSPENDED");
    expect(data.deletionRequestedAt).toBeInstanceOf(Date);
    expect(data.deletionRequestedAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(revoke).toHaveBeenCalledWith(USER);
  });

  it("tells the student when their data goes and what is kept", async () => {
    const body = await (await call()).json();

    expect(body.message).toContain("erased in 30 days");
    expect(body.message).toContain("invoice records are kept");
  });

  it("refuses while the student has active bookings, changing nothing", async () => {
    count.mockResolvedValue(1);

    const res = await call();

    expect(res.status).toBe(400);
    expect(update).not.toHaveBeenCalled();
  });

  it("is rate limited", async () => {
    rateLimitRedis.mockResolvedValue(true);

    expect((await call()).status).toBe(429);
    expect(update).not.toHaveBeenCalled();
  });
});
