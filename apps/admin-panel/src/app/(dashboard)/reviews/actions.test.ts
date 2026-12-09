import { beforeEach, describe, expect, it, vi } from "vitest";

const { requirePermission, findUnique, del, auditLog, revalidatePath } = vi.hoisted(() => ({
  requirePermission: vi.fn(),
  findUnique: vi.fn(),
  del: vi.fn(),
  auditLog: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-forwarded-for": "1.2.3.4", "user-agent": "vitest" }) }));
vi.mock("next/cache", () => ({ revalidatePath }));
vi.mock("@repo/database", () => ({ db: { review: { findUnique, delete: del } } }));
vi.mock("@repo/live-classes", () => ({ isUuid: (v: string) => /^[0-9a-f-]{36}$/i.test(v) }));
vi.mock("@/lib/guards", () => ({ requirePermission }));
vi.mock("@/lib/audit", () => ({ auditLog }));

import { removeReviewAction } from "./actions";

const REVIEW = "44444444-4444-4444-8444-444444444444";
const form = (fields: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
};
const stored = {
  id: REVIEW,
  bookingId: "b",
  teacherId: "t",
  studentId: "s",
  rating: 1,
  comment: "Contains a phone number",
  createdAt: new Date("2026-12-01T00:00:00Z"),
};

beforeEach(() => {
  vi.resetAllMocks();
  requirePermission.mockResolvedValue({ id: "admin-1" });
  findUnique.mockResolvedValue(stored);
  del.mockResolvedValue({});
});

describe("removeReviewAction", () => {
  it("requires reviews:manage", async () => {
    requirePermission.mockRejectedValue(new Error("Forbidden"));

    await expect(removeReviewAction(form({ reviewId: REVIEW, reason: "Personal data" }))).rejects.toThrow("Forbidden");
    expect(requirePermission).toHaveBeenCalledWith("reviews:manage");
    expect(del).not.toHaveBeenCalled();
  });

  it.each(["", "abc", "x".repeat(501)])("requires a real reason (%j is refused)", async (reason) => {
    await expect(removeReviewAction(form({ reviewId: REVIEW, reason }))).rejects.toThrow(/reason/);
    expect(del).not.toHaveBeenCalled();
  });

  it("refuses an id that is not a review id", async () => {
    await expect(removeReviewAction(form({ reviewId: "1 OR 1=1", reason: "Personal data" }))).rejects.toThrow("Unknown review");
  });

  it("removes the review and audit-logs who, why and exactly what was removed", async () => {
    await removeReviewAction(form({ reviewId: REVIEW, reason: "  Personal data  " }));

    expect(del).toHaveBeenCalledWith({ where: { id: REVIEW } });
    expect(auditLog).toHaveBeenCalledWith(
      expect.objectContaining({ adminId: "admin-1", ip: "1.2.3.4" }),
      "REMOVE_REVIEW",
      REVIEW,
      { reason: "Personal data", review: { ...stored, createdAt: "2026-12-01T00:00:00.000Z" } }
    );
    expect(revalidatePath).toHaveBeenCalledWith("/reviews");
  });

  it("does nothing but refresh when the review is already gone", async () => {
    findUnique.mockResolvedValue(null);

    await removeReviewAction(form({ reviewId: REVIEW, reason: "Personal data" }));

    expect(del).not.toHaveBeenCalled();
    expect(auditLog).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith("/reviews");
  });
});
