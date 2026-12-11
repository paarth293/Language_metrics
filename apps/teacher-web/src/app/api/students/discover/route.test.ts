import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  studentFindUnique: vi.fn(),
  teacherFindMany: vi.fn(),
  reviewGroupBy: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/db", () => ({
  db: {
    studentProfile: { findUnique: mocks.studentFindUnique },
    teacherProfile: { findMany: mocks.teacherFindMany },
    review: { groupBy: mocks.reviewGroupBy },
  },
}));
// No Redis: the in-memory cache answers, which is what the hit path needs.
vi.mock("@/lib/redis-client", () => ({ getRedisClient: () => null }));
vi.mock("@repo/live-classes", () => ({
  DEMO_CLASS_COINS: 5,
  filterCurrency: (currency?: string | null) => currency || "INR",
  // Covered in teacher-listing.test.ts; here only that the route passes it on.
  teacherListingExtras: async () => ({ timeZone: "Asia/Kolkata", hourlyRateInrPaise: 50_000, nextAvailableAt: null }),
}));
vi.mock("@repo/currency", () => ({
  convertBudgetRangeToAllCurrencies: vi.fn(async () => []),
  convertMinorUnitsSafe: vi.fn(async (amount: number, from: string) => ({ amount, currency: from })),
  getCurrencyInfo: () => ({ decimals: 2 }),
}));

import { invalidateStudentCurrency } from "@/lib/student-currency";
import { GET } from "./route";

const teacher = (userId: string, name: string) => ({
  userId,
  name,
  avatarUrl: null,
  bio: " Patient teacher ",
  language: "en",
  languages: [],
  experienceLevel: "EXPERIENCED",
  rates: [{ type: "HOURLY", amount: 50_000, currency: "INR" }],
  availability: [],
});

// Each test uses its own student and query string: the response cache is
// per-process, so sharing either would let one test answer another.
let n = 0;
function request() {
  n += 1;
  const student = `student-${n}`;
  mocks.requireAuth.mockResolvedValue({ user: { sub: student, role: "STUDENT" } });
  const call = () => GET(new Request(`https://www.languagemetrics.in/api/students/discover?search=case${n}`));
  return { student, call };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.studentFindUnique.mockResolvedValue({ preferredCurrency: "INR" });
  mocks.teacherFindMany.mockResolvedValue([]);
  mocks.reviewGroupBy.mockResolvedValue([]);
});

describe("GET /api/students/discover", () => {
  it("answers a repeat request without touching the database at all", async () => {
    const { call } = request();
    mocks.teacherFindMany.mockResolvedValue([teacher("t1", "Asha")]);

    const first = await call();
    const second = await call();

    expect(first.headers.get("X-Cache")).toBe("MISS");
    expect(second.headers.get("X-Cache")).toBe("HIT");
    // Currency lookup, teacher query and review aggregate each ran exactly once.
    expect(mocks.studentFindUnique).toHaveBeenCalledTimes(1);
    expect(mocks.teacherFindMany).toHaveBeenCalledTimes(1);
    expect(mocks.reviewGroupBy).toHaveBeenCalledTimes(1);
  });

  it("looks the currency up again after the student changes it", async () => {
    const { student, call } = request();

    await call();
    await invalidateStudentCurrency(student);
    mocks.studentFindUnique.mockResolvedValue({ preferredCurrency: "USD" });
    const res = await call();

    expect(mocks.studentFindUnique).toHaveBeenCalledTimes(2);
    expect((await res.json()).currency).toBe("USD");
  });

  it("no longer loads review rows or the teacher's email", async () => {
    const { call } = request();

    await call();

    const args = mocks.teacherFindMany.mock.calls[0][0];
    expect(args.select.rates).toEqual({ select: { type: true, amount: true, currency: true } });
    expect(args.select.availability).toEqual({ select: { dayOfWeek: true, startTime: true, endTime: true } });
    expect(args.select).not.toHaveProperty("reviews");
    expect(args.select).not.toHaveProperty("user");
  });

  // Regression: `include` selects every TeacherProfile column, so a column the
  // Prisma client has but the database lacks made discover answer 500 and the
  // screen show "We couldn't load teachers". Only the columns it renders may be
  // requested, and never via `include`.
  it("names the TeacherProfile columns it reads instead of including the whole row", async () => {
    const { call } = request();

    await call();

    const args = mocks.teacherFindMany.mock.calls[0][0];
    expect(args).not.toHaveProperty("include");
    expect(Object.keys(args.select).sort()).toEqual(
      ["availability", "avatarUrl", "bio", "experienceLevel", "language", "languages", "name", "rates", "timeZone", "userId"].sort()
    );
  });

  it("gets ratings from one grouped query for the teachers on the page", async () => {
    const { call } = request();
    mocks.teacherFindMany.mockResolvedValue([teacher("t1", "Asha"), teacher("t2", "Ben"), teacher("t3", "Chen")]);
    mocks.reviewGroupBy.mockResolvedValue([
      { teacherId: "t1", _avg: { rating: 4.25 }, _count: { rating: 4 } },
      { teacherId: "t2", _avg: { rating: 5 }, _count: { rating: 1 } },
    ]);

    const body = await (await call()).json();

    expect(mocks.reviewGroupBy).toHaveBeenCalledTimes(1);
    expect(mocks.reviewGroupBy).toHaveBeenCalledWith({
      by: ["teacherId"],
      where: { teacherId: { in: ["t1", "t2", "t3"] } },
      _avg: { rating: true },
      _count: { rating: true },
    });
    const byId = Object.fromEntries(body.teachers.map((t: { id: string }) => [t.id, t]));
    expect(byId.t1).toMatchObject({ rating: 4.3, reviews: 4 }); // one decimal, as before
    expect(byId.t2).toMatchObject({ rating: 5, reviews: 1 });
    // No review row for t3: shown as 0 and 0, exactly as an empty list was.
    expect(byId.t3).toMatchObject({ rating: 0, reviews: 0 });
  });

  it("skips the ratings query when no teacher matches", async () => {
    const { call } = request();

    const body = await (await call()).json();

    expect(body.teachers).toEqual([]);
    expect(mocks.reviewGroupBy).not.toHaveBeenCalled();
  });

  it("keeps the fields students see for each teacher", async () => {
    const { call } = request();
    mocks.teacherFindMany.mockResolvedValue([teacher("t1", "Asha")]);

    const body = await (await call()).json();

    expect(body.currency).toBe("INR");
    expect(body.teachers[0]).toEqual({
      id: "t1",
      name: "Asha",
      avatar: null,
      languages: expect.any(Array),
      rating: 0,
      reviews: 0,
      hourlyRate: 500,
      currency: "INR",
      demoRate: 5,
      headline: "Patient teacher",
      nextAvailable: "Available",
      experienceLevel: "EXPERIENCED",
      availability: false,
      timeZone: "Asia/Kolkata",
      hourlyRateInrPaise: 50_000,
      nextAvailableAt: null,
    });
  });
});
