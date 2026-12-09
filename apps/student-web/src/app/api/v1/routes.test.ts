import type { Mock } from "vitest";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { GET as getClassesHandler } from "./classes/route";
import { POST as createBookingHandler } from "./bookings/route";
import { POST as getLiveKitTokenHandler } from "./classes/[id]/token/route";
import { GET as getMeHandler } from "./me/route";
import { GET as getTeachersHandler } from "./teachers/route";
import { GET as getWalletBalanceHandler } from "./wallet/balance/route";
import { db } from "@/lib/db";
import { verifyAccessToken } from "@/lib/tokens";

const { mockDb } = vi.hoisted(() => {
  const mockDb = {
    user: {
      findUnique: vi.fn(),
    },
    studentProfile: {
      findUnique: vi.fn(),
    },
    teacherProfile: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
    },
    booking: {
      findMany: vi.fn(),
      create: vi.fn(),
      count: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
    },
    classSession: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      create: vi.fn(),
    },
    coinTransaction: {
      findMany: vi.fn(),
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn(),
    },
    liveKitUsageDaily: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    liveKitBudget: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
    $executeRaw: vi.fn().mockResolvedValue(1),
    $queryRaw: vi.fn().mockResolvedValue([{ balance: 1500, heldBalance: 0 }]),
    $transaction: vi.fn(),
  };
  return { mockDb };
});

vi.mock("@/lib/db", () => ({
  db: mockDb,
  prisma: mockDb,
  default: mockDb,
}));

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/database")>();
  return {
    ...actual,
    db: mockDb,
    prisma: mockDb,
    default: mockDb,
  };
});

vi.mock("@repo/livekit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/livekit")>();
  return {
    ...actual,
    ensureClassRoom: vi.fn().mockImplementation(async (params: { classSessionId: string; userId: string; displayName: string }) => ({ name: `class-${params.classSessionId}`, sid: "RM_123" })),
  };
});

vi.mock("@repo/livekit/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/livekit/server")>();
  return {
    ...actual,
    ensureClassRoom: vi.fn().mockImplementation(async (params: { classSessionId: string; userId: string; displayName: string }) => ({ name: `class-${params.classSessionId}`, sid: "RM_123" })),
    mintClassToken: vi.fn().mockImplementation(async (params: { classSessionId: string; userId: string; displayName: string }) => ({
      token: "mock_livekit_token",
      wsUrl: "wss://livekit.test.com",
      serverUrl: "wss://livekit.test.com",
      roomName: `class-${params.classSessionId}`,
      participantIdentity: params.userId ?? "11111111-2222-3333-4444-555555555555",
      participantName: params.displayName ?? "Paarth Gupta",
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      coinsPerMinute: 10,
      heldCoins: 500,
      recordingEnabled: false,
    })),
  };
});

vi.mock("@/lib/tokens", () => ({
  verifyAccessToken: vi.fn(),
}));

vi.mock("@/lib/livekit", () => ({
  generateLiveKitToken: vi.fn().mockResolvedValue({
    token: "mock_livekit_token",
    wsUrl: "wss://livekit.test.com",
  }),
}));

vi.mock("@/lib/coin-service", () => ({
  getCoinBalance: vi.fn().mockResolvedValue(750),
}));

vi.mock("@/lib/rate-limit", () => ({
  rateLimitRedis: vi.fn().mockResolvedValue(false),
  exceedsMaxBodySize: vi.fn().mockReturnValue(false),
}));

describe("Mobile Versioned API Endpoints (/api/v1/*)", () => {
  const studentId = "11111111-2222-3333-4444-555555555555";
  const teacherId = "99999999-8888-7777-6666-555555555555";

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.LIVEKIT_API_KEY = "test_key";
    process.env.LIVEKIT_API_SECRET = "test_secret_32_characters_long_key_abcdef";
    process.env.LIVEKIT_WS_URL = "wss://test.livekit.cloud";
  });

  describe("GET /api/v1/classes", () => {
    it("rejects unauthenticated requests with 401", async () => {
      const req = new NextRequest("http://localhost/api/v1/classes");
      const res = await getClassesHandler(req);
      expect(res.status).toBe(401);
    });

    it("returns formatted bookings for authenticated student", async () => {
      (verifyAccessToken as unknown as Mock).mockResolvedValue({
        sub: studentId,
        role: "STUDENT",
        emailVerified: true,
      });

      const now = new Date();
      (db.booking.findMany as unknown as Mock).mockResolvedValue([
        {
          id: "booking-1",
          teacherId,
          studentId,
          amountPaid: 500,
          status: "CONFIRMED",
          createdAt: now,
          teacher: { name: "Maria Rodriguez", avatarUrl: null },
          student: { name: "Paarth Gupta" },
          sessions: [
            {
              scheduledStart: now,
              scheduledEnd: new Date(now.getTime() + 3600000),
            },
          ],
        },
      ]);
      (db.booking.count as unknown as Mock).mockResolvedValue(1);

      const req = new NextRequest("http://localhost/api/v1/classes?filter=upcoming", {
        headers: { Authorization: "Bearer valid_token" },
      });

      const res = await getClassesHandler(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.total).toBe(1);
      expect(json.bookings[0].teacherName).toBe("Maria Rodriguez");
      expect(json.bookings[0].coinCost).toBe(500);
    });
  });

  describe("POST /api/v1/bookings", () => {
    it("enforces validation on request body", async () => {
      (verifyAccessToken as unknown as Mock).mockResolvedValue({
        sub: studentId,
        role: "STUDENT",
        emailVerified: true,
      });

      const req = new NextRequest("http://localhost/api/v1/bookings", {
        method: "POST",
        headers: {
          Authorization: "Bearer valid_token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ invalid: true }),
      });

      const res = await createBookingHandler(req);
      expect(res.status).toBe(400);
    });

    it("creates booking successfully and deducts coins", async () => {
      (verifyAccessToken as unknown as Mock).mockResolvedValue({
        sub: studentId,
        role: "STUDENT",
        emailVerified: true,
      });

      const futureDate = new Date(Date.now() + 86400000).toISOString();
      const mockResult = {
        newBooking: {
          id: "b-new-1",
          teacherId,
          studentId,
          createdAt: new Date(),
          teacher: { name: "Maria Rodriguez", avatarUrl: null },
          student: { name: "Paarth Gupta" },
        },
        session: {
          scheduledStart: new Date(futureDate),
          scheduledEnd: new Date(new Date(futureDate).getTime() + 3600000),
        },
        totalCost: 500,
      };

      const txExecuteRaw = vi.fn().mockResolvedValue(1);
      const txBillingUpsert = vi.fn().mockResolvedValue({});
      (db.$transaction as unknown as Mock).mockImplementation(async (cb: (client: Record<string, unknown>) => Promise<unknown>) => {
        return cb({
          teacherProfile: {
            findUnique: vi.fn().mockResolvedValue({
              userId: teacherId,
              name: "Maria Rodriguez",
              status: "APPROVED",
              // ₹500/hr, stored in paise like the real column; 1 coin = ₹1.
              rates: [{ amount: 50000, currency: "INR", type: "HOURLY" }],
            }),
          },
          coinAccount: {
            findUnique: vi.fn().mockResolvedValue({ userId: studentId, balance: 1500, heldBalance: 0 }),
          },
          coinTransaction: {
            findMany: vi.fn().mockResolvedValue([{ amount: 1500 }]),
            findUnique: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue({ id: "tx-1" }),
          },
          booking: {
            create: vi.fn().mockResolvedValue(mockResult.newBooking),
          },
          classSession: {
            // No clashing session: the teacher is free.
            findFirst: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue(mockResult.session),
          },
          sessionBilling: {
            upsert: txBillingUpsert,
          },
          classSessionBilling: {
            upsert: vi.fn().mockResolvedValue({}),
          },
          // The slot ledger: nothing held, and the booking is mirrored into it.
          slotReservation: {
            findMany: vi.fn().mockResolvedValue([]),
            findFirst: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue({ id: "res-1" }),
          },
          bookingScheduleEvent: { create: vi.fn().mockResolvedValue({}) },
          $executeRaw: txExecuteRaw,
          // The availability loader reads the whole calendar in one raw
          // statement (teacher open every day, nothing booked); anything else
          // is the coin hold's balance update.
          $queryRaw: vi.fn().mockImplementation(async (strings: TemplateStringsArray) =>
            strings.join("?").includes('"AvailabilitySlot"')
              ? [
                  {
                    teacher: { status: "APPROVED", name: "Maria Rodriguez", timeZone: "UTC" },
                    prefs: null,
                    weekly: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startTime: "00:00", endTime: "24:00" })),
                    exceptions: [],
                    sessions: [],
                    holds: [],
                    rates: [],
                  },
                ]
              : [{ balance: 1500, heldBalance: 0 }]
          ),
        });
      });

      const req = new NextRequest("http://localhost/api/v1/bookings", {
        method: "POST",
        headers: {
          Authorization: "Bearer valid_token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          teacherId,
          slotStart: futureDate,
          durationMinutes: 60,
        }),
      });

      const res = await createBookingHandler(req);
      expect(res.status).toBe(201);
      const json = await res.json();
      expect(json.id).toBe("b-new-1");
      expect(json.coinCost).toBe(500);
      expect(json.teacherName).toBe("Maria Rodriguez");
      // The calendar lock and the coin hold both run in the booking transaction.
      expect(txExecuteRaw).toHaveBeenCalled();
      expect(txBillingUpsert).toHaveBeenCalled();
    });
  });

  // Ids are real-shaped UUIDs: the live handlers answer 404 for anything else before querying
  // (the columns are @db.Uuid), so "session-123"-style stand-ins would never reach the code under test.
  describe("POST /api/v1/classes/[id]/token", () => {
    it("returns scoped LiveKit WebRTC token for valid student", async () => {
      (verifyAccessToken as unknown as Mock).mockResolvedValue({
        sub: studentId,
        role: "STUDENT",
        emailVerified: true,
      });

      const now = new Date();
      (db.classSession.findUnique as unknown as Mock).mockResolvedValue({
        id: "5e551011-0000-4000-8000-000000000123",
        status: "SCHEDULED",
        scheduledStart: new Date(now.getTime() - 5 * 60 * 1000),
        scheduledEnd: new Date(now.getTime() + 55 * 60 * 1000),
        isRecordingPaid: false,
        // Bookings place a coin hold, which creates the billing row; without
        // it the token handler treats the booking as unpaid.
        billing: { id: "billing-123" },
        booking: {
          id: "booking-123",
          createdAt: new Date(now.getTime() - 24 * 60 * 60 * 1000),
          studentId,
          teacherId,
          amountPaid: 600,
          student: { userId: studentId, name: "Paarth Gupta" },
          teacher: { userId: teacherId, name: "Maria Rodriguez", rates: [{ amount: 600, type: "HOURLY" }] },
        },
      });

      (db.classSession.update as unknown as Mock).mockResolvedValue({});

      const req = new NextRequest("http://localhost/api/v1/classes/5e551011-0000-4000-8000-000000000123/token", {
        method: "POST",
        headers: { Authorization: "Bearer valid_token" },
      });

      const res = await getLiveKitTokenHandler(req, {
        params: Promise.resolve({ id: "5e551011-0000-4000-8000-000000000123" }),
      });

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.token).toBe("mock_livekit_token");
      expect(json.roomName).toBe("class-5e551011-0000-4000-8000-000000000123");
      expect(json.participantIdentity).toBe(studentId);
    });

    it("rejects access if student is not owner of session", async () => {
      (verifyAccessToken as unknown as Mock).mockResolvedValue({
        sub: "other-student-id",
        role: "STUDENT",
        emailVerified: true,
      });

      const now = new Date();
      (db.classSession.findUnique as unknown as Mock).mockResolvedValue({
        id: "5e551011-0000-4000-8000-000000000123",
        status: "SCHEDULED",
        scheduledStart: new Date(now.getTime() - 5 * 60 * 1000),
        scheduledEnd: new Date(now.getTime() + 55 * 60 * 1000),
        isRecordingPaid: false,
        // Bookings place a coin hold, which creates the billing row; without
        // it the token handler treats the booking as unpaid.
        billing: { id: "billing-123" },
        booking: {
          id: "booking-123",
          createdAt: new Date(now.getTime() - 24 * 60 * 60 * 1000),
          studentId,
          teacherId,
          amountPaid: 600,
          student: { userId: studentId, name: "Paarth Gupta" },
          teacher: { userId: teacherId, name: "Maria Rodriguez", rates: [{ amount: 600, type: "HOURLY" }] },
        },
      });

      const req = new NextRequest("http://localhost/api/v1/classes/5e551011-0000-4000-8000-000000000123/token", {
        method: "POST",
        headers: { Authorization: "Bearer valid_token" },
      });

      const res = await getLiveKitTokenHandler(req, {
        params: Promise.resolve({ id: "5e551011-0000-4000-8000-000000000123" }),
      });

      expect(res.status).toBe(403);
    });

    it("falls back to the booking's next session when given a booking id", async () => {
      (verifyAccessToken as unknown as Mock).mockResolvedValue({
        sub: studentId,
        role: "STUDENT",
        emailVerified: true,
      });

      const now = new Date();
      (db.classSession.findUnique as unknown as Mock).mockResolvedValue(null);
      (db.classSession.findFirst as unknown as Mock).mockResolvedValue({
        id: "5e551011-0000-4000-8000-000000000456",
        status: "SCHEDULED",
        scheduledStart: new Date(now.getTime() - 5 * 60 * 1000),
        scheduledEnd: new Date(now.getTime() + 55 * 60 * 1000),
        isRecordingPaid: false,
        // Bookings place a coin hold, which creates the billing row; without
        // it the token handler treats the booking as unpaid.
        billing: { id: "billing-123" },
        booking: {
          id: "booking-123",
          createdAt: new Date(now.getTime() - 24 * 60 * 60 * 1000),
          studentId,
          teacherId,
          amountPaid: 600,
          student: { userId: studentId, name: "Paarth Gupta" },
          teacher: { userId: teacherId, name: "Maria Rodriguez", rates: [{ amount: 600, type: "HOURLY" }] },
        },
      });
      (db.classSession.update as unknown as Mock).mockResolvedValue({});

      const req = new NextRequest("http://localhost/api/v1/classes/b0000011-0000-4000-8000-000000000001/token", {
        method: "POST",
        headers: { Authorization: "Bearer valid_token" },
      });

      const res = await getLiveKitTokenHandler(req, {
        params: Promise.resolve({ id: "b0000011-0000-4000-8000-000000000001" }),
      });

      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.roomName).toBe("class-5e551011-0000-4000-8000-000000000456");
    });

    it("refuses to issue a token for a completed class", async () => {
      (verifyAccessToken as unknown as Mock).mockResolvedValue({
        sub: studentId,
        role: "STUDENT",
        emailVerified: true,
      });

      const now = new Date();
      (db.classSession.findUnique as unknown as Mock).mockResolvedValue({
        id: "5e551011-0000-4000-8000-000000000789",
        status: "COMPLETED",
        scheduledStart: new Date(now.getTime() - 5 * 60 * 1000),
        scheduledEnd: new Date(now.getTime() + 55 * 60 * 1000),
        booking: {
          studentId,
          teacherId,
          student: { userId: studentId, name: "Paarth Gupta" },
          teacher: { userId: teacherId, name: "Maria Rodriguez" },
        },
      });

      const req = new NextRequest("http://localhost/api/v1/classes/5e551011-0000-4000-8000-000000000789/token", {
        method: "POST",
        headers: { Authorization: "Bearer valid_token" },
      });

      const res = await getLiveKitTokenHandler(req, {
        params: Promise.resolve({ id: "5e551011-0000-4000-8000-000000000789" }),
      });

      expect([409, 410]).toContain(res.status);
    });
  });

  describe("GET /api/v1/me", () => {
    it("returns student profile and balance", async () => {
      (verifyAccessToken as unknown as Mock).mockResolvedValue({
        sub: studentId,
        role: "STUDENT",
        emailVerified: true,
      });

      (db.user.findUnique as unknown as Mock).mockResolvedValue({
        id: studentId,
        email: "student@languagemetrics.com",
        role: "STUDENT",
        createdAt: new Date("2026-01-01"),
      });

      (db.studentProfile.findUnique as unknown as Mock).mockResolvedValue({
        name: "Paarth Gupta",
        avatarUrl: null,
        languageToLearn: "Spanish",
        proficiencyLevel: "B1",
        status: "ACTIVE",
      });

      (db.coinTransaction.findMany as unknown as Mock).mockResolvedValue([
        { amount: 1000 },
        { amount: -200 },
      ]);

      const req = new NextRequest("http://localhost/api/v1/me", {
        headers: { Authorization: "Bearer valid_token" },
      });

      const res = await getMeHandler(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.name).toBe("Paarth Gupta");
      expect(json.coinBalance).toBe(800);
      expect(json.languageToLearn).toBe("Spanish");
    });
  });

  describe("GET /api/v1/teachers", () => {
    it("returns teacher discovery list matching filters", async () => {
      (db.teacherProfile.findMany as unknown as Mock).mockResolvedValue([
        {
          userId: teacherId,
          name: "Jean Dupont",
          avatarUrl: null,
          bio: "French native teacher with 10 years experience",
          languages: ["French", "English"],
          // ₹600/hr in paise; the mobile list shows coins (1 coin = ₹1).
          rates: [{ amount: 60000, currency: "INR", type: "HOURLY" }],
          reviews: [{ rating: 5 }, { rating: 5 }],
        },
      ]);
      (db.teacherProfile.count as unknown as Mock).mockResolvedValue(1);

      const req = new NextRequest("http://localhost/api/v1/teachers?language=French&limit=10");
      const res = await getTeachersHandler(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.teachers.length).toBe(1);
      expect(json.teachers[0].name).toBe("Jean Dupont");
      expect(json.teachers[0].hourlyRate).toBe(600);
      expect(json.teachers[0].rating).toBe(5);
    });
  });

  describe("GET /api/v1/wallet/balance", () => {
    it("returns calculated coin balance", async () => {
      (verifyAccessToken as unknown as Mock).mockResolvedValue({
        sub: studentId,
        role: "STUDENT",
        emailVerified: true,
      });

      (db.coinTransaction.findMany as unknown as Mock).mockResolvedValue([
        { amount: 500 },
        { amount: 250 },
      ]);

      const req = new NextRequest("http://localhost/api/v1/wallet/balance", {
        headers: { Authorization: "Bearer valid_token" },
      });

      const res = await getWalletBalanceHandler(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.balance).toBe(750);
      expect(json.currency).toBe("INR");
    });
  });
});
