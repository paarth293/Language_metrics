import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { requireAuth, rateLimitRedis, submitBookingReview } = vi.hoisted(() => ({
  requireAuth: vi.fn(),
  rateLimitRedis: vi.fn(),
  submitBookingReview: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAuth }));
vi.mock("@/lib/rate-limit", () => ({ rateLimitRedis }));
vi.mock("@repo/live-classes", async (importOriginal) => {
  const real = await importOriginal<typeof import("@repo/live-classes")>();
  return { ReviewError: real.ReviewError, parseReviewInput: real.parseReviewInput, isUuid: real.isUuid, submitBookingReview };
});

import { ReviewError } from "@repo/live-classes";
import { POST } from "./route";

const STUDENT = "11111111-1111-4111-8111-111111111111";
const BOOKING = "22222222-2222-4222-8222-222222222222";
const call = (id: string, body: unknown) =>
  POST(
    new NextRequest(`http://localhost/api/students/classes/${id}/review`, {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );

beforeEach(() => {
  vi.resetAllMocks();
  requireAuth.mockResolvedValue({ user: { sub: STUDENT } });
  rateLimitRedis.mockResolvedValue(false);
});

describe("POST /api/students/classes/[id]/review", () => {
  it("saves a valid review for the signed-in student", async () => {
    submitBookingReview.mockResolvedValue({ rating: 5, comment: "Great" });

    const res = await call(BOOKING, { rating: 5, comment: "Great" });

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ review: { rating: 5, comment: "Great" } });
    expect(submitBookingReview).toHaveBeenCalledWith(BOOKING, STUDENT, { rating: 5, comment: "Great" });
  });

  it("answers 400 for an invalid rating without touching the database", async () => {
    const res = await call(BOOKING, { rating: 9 });

    expect(res.status).toBe(400);
    expect(submitBookingReview).not.toHaveBeenCalled();
  });

  it("answers 400 for a body that is not JSON", async () => {
    expect((await call(BOOKING, "{not json")).status).toBe(400);
  });

  it("answers 404 for an id that is not a UUID", async () => {
    expect((await call("nope", { rating: 5 })).status).toBe(404);
    expect(submitBookingReview).not.toHaveBeenCalled();
  });

  it("passes the review rules' answer through (e.g. 409 for a second review)", async () => {
    submitBookingReview.mockRejectedValue(new ReviewError(409, "You have already reviewed this class."));

    const res = await call(BOOKING, { rating: 4 });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "You have already reviewed this class." });
  });

  it("answers 500 with a generic message on an unexpected error", async () => {
    submitBookingReview.mockRejectedValue(new Error("db down"));

    const res = await call(BOOKING, { rating: 4 });

    expect(res.status).toBe(500);
    expect((await res.json()).error).not.toContain("db down");
  });

  it("is rate limited and requires a student session", async () => {
    rateLimitRedis.mockResolvedValue(true);
    expect((await call(BOOKING, { rating: 5 })).status).toBe(429);

    requireAuth.mockResolvedValue({ error: new Response(null, { status: 401 }) });
    expect((await call(BOOKING, { rating: 5 })).status).toBe(401);
    expect(submitBookingReview).not.toHaveBeenCalled();
  });
});
