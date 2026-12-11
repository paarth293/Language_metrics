import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireAuth: vi.fn(), findMany: vi.fn() }));

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/db", () => ({ db: { booking: { findMany: mocks.findMany }, $queryRaw: vi.fn() } }));
vi.mock("@repo/live-classes", () => ({
  getJoinWindow: (s: { scheduledStart: Date; scheduledEnd: Date }) => ({
    opensAt: new Date(s.scheduledStart.getTime() - 10 * 60_000),
    closesAt: new Date(s.scheduledEnd.getTime() + 15 * 60_000),
  }),
  currentOrNextSession: (
    sessions: { status: string; scheduledStart: Date; scheduledEnd: Date }[],
    now: Date
  ) =>
    sessions
      .filter((s) => (s.status === "SCHEDULED" || s.status === "ONGOING") && s.scheduledEnd.getTime() + 15 * 60_000 > now.getTime())
      .sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime())[0],
}));

import { GET } from "./route";

const TEACHER = "11111111-1111-4111-8111-111111111111";
const HOUR = 3_600_000;
const student = { userId: "s1", name: "Asha", avatarUrl: null, proficiencyLevel: "B1" };
const session = (id: string, status: string, startOffsetH: number) => ({
  id,
  status,
  scheduledStart: new Date(Date.now() + startOffsetH * HOUR),
  scheduledEnd: new Date(Date.now() + (startOffsetH + 0.5) * HOUR),
});

const get = () => GET(new Request("https://www.languagemetrics.in/api/teachers/schedule"));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: TEACHER, role: "TEACHER" } });
});

describe("GET /api/teachers/schedule (list mode)", () => {
  it("selects only the booking and session columns the response uses", async () => {
    mocks.findMany.mockResolvedValue([]);

    await get();

    const args = mocks.findMany.mock.calls[0][0];
    expect(args.include).toBeUndefined();
    expect(args.where).toEqual({ teacherId: TEACHER });
    expect(args.select).toEqual({
      id: true,
      status: true,
      type: true,
      student: { select: { userId: true, name: true, avatarUrl: true, proficiencyLevel: true, timeZone: true } },
      sessions: {
        // billing.status is the payment state the Sessions page shows.
        select: { id: true, status: true, scheduledStart: true, scheduledEnd: true, billing: { select: { status: true } } },
        orderBy: { scheduledStart: "asc" },
      },
    });
  });

  it("splits classes into upcoming and past and keeps each booking's fields", async () => {
    mocks.findMany.mockResolvedValue([
      {
        id: "b-upcoming",
        status: "CONFIRMED",
        type: "COURSE",
        student,
        sessions: [session("s-done", "COMPLETED", -48), session("s-next", "SCHEDULED", 24)],
      },
      { id: "b-done", status: "COMPLETED", type: "HOURLY", student, sessions: [session("s-old", "COMPLETED", -72)] },
    ]);

    const body = await (await get()).json();

    expect(body.upcoming).toHaveLength(1);
    expect(body.upcoming[0]).toMatchObject({
      id: "b-upcoming",
      status: "CONFIRMED",
      type: "COURSE",
      student,
      totalSessions: 2,
      completedSessions: 1,
      nextSession: { id: "s-next", status: "SCHEDULED" },
    });
    expect(body.upcoming[0].nextSession.joinOpensAt).toBeTruthy();
    expect(body.upcoming[0].nextSession.joinClosesAt).toBeTruthy();
    expect(body.past.map((b: { id: string }) => b.id)).toEqual(["b-done"]);
    expect(body.past[0].nextSession).toBeNull();
  });
});
