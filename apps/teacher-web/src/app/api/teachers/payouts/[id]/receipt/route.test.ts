import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  class PayoutReceiptError extends Error {
    constructor(message: string, readonly code: string) {
      super(message);
    }
  }
  return { PayoutReceiptError, requireAuth: vi.fn(), rateLimitRedis: vi.fn(), load: vi.fn() };
});

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/rate-limit", () => ({ rateLimitRedis: mocks.rateLimitRedis }));
vi.mock("@repo/logger", () => ({ requestLogger: () => ({ error: vi.fn() }) }));
vi.mock("@repo/live-classes", () => ({ PayoutReceiptError: mocks.PayoutReceiptError, loadPayoutReceiptForTeacher: mocks.load }));

import { GET } from "./route";

const TEACHER = "11111111-1111-4111-8111-111111111111";
const PAYOUT = "22222222-2222-4222-8222-222222222222";
const get = (id = PAYOUT) => GET(new Request(`https://t.test/api/teachers/payouts/${id}/receipt`), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: TEACHER } });
  mocks.rateLimitRedis.mockResolvedValue(false);
  mocks.load.mockResolvedValue({ filename: "payout-receipt-LMR-2026-27-000001.pdf", content: Buffer.from("%PDF-1.7 test") });
});

describe("GET /api/teachers/payouts/[id]/receipt", () => {
  it("serves the PDF privately, scoped to the signed-in teacher", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(mocks.load).toHaveBeenCalledWith(TEACHER, PAYOUT);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
    expect(res.headers.get("Content-Disposition")).toContain("payout-receipt-LMR-2026-27-000001.pdf");
  });

  it("answers someone else's payout exactly like a missing one", async () => {
    mocks.load.mockRejectedValue(new mocks.PayoutReceiptError("Payout not found.", "NOT_FOUND"));
    const res = await get();
    expect(res.status).toBe(404);
    expect((await res.json()).message).toBe("Receipt not found.");
  });

  it("requires a teacher, validates the id and is rate limited", async () => {
    mocks.requireAuth.mockResolvedValue({ error: new Response(null, { status: 401 }) });
    expect((await get()).status).toBe(401);
    mocks.requireAuth.mockResolvedValue({ user: { sub: TEACHER } });
    expect((await get("not-a-uuid")).status).toBe(404);
    mocks.rateLimitRedis.mockResolvedValue(true);
    expect((await get()).status).toBe(429);
    expect(mocks.load).not.toHaveBeenCalled();
  });
});
