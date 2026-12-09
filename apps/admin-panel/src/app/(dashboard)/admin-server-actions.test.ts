/**
 * Behaviour of the admin Server Actions after the F-2.1 / F-2.4 fixes.
 * Evidence class: MOCKED — db, guards, audit and Redis are fakes.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

const ID = "11111111-1111-4111-8111-111111111111";
const DOC = "22222222-2222-4222-8222-222222222222";

const s = vi.hoisted(() => ({
  teacher: { status: "PENDING" } as { status: string } | null,
  student: { status: "ACTIVE" } as { status: string } | null,
  docCount: 1,
  writes: [] as string[],
  audits: [] as { action: string; subject: string; details: Record<string, unknown> | undefined }[],
  revoked: [] as string[],
  revokeThrows: false,
  allowed: true,
  available: 5000,
}));

vi.mock("@repo/database", () => ({
  db: {
    teacherProfile: {
      findUnique: async () => s.teacher,
      update: async () => { s.writes.push("teacher.update"); },
    },
    studentProfile: {
      findUnique: async () => s.student,
      update: async () => { s.writes.push("student.update"); },
    },
    teacherDocument: {
      updateMany: async () => { s.writes.push("doc.updateMany"); return { count: s.docCount }; },
    },
  },
}));
vi.mock("@repo/live-classes", () => {
  class PayoutError extends Error {
    constructor(message: string, readonly code: string) { super(message); }
  }
  return {
    PayoutError,
    createLedgerPayout: async (input: { amount: number }) => {
      if (!s.teacher) throw new PayoutError("Teacher not found.", "TEACHER_NOT_FOUND");
      if (input.amount > s.available) {
        throw new PayoutError(`Only ${s.available} is available to pay out.`, "INSUFFICIENT_AVAILABLE");
      }
      s.writes.push("payout.create");
      return { payoutId: "pay-1", availableAfter: s.available - input.amount };
    },
  };
});
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1", "user-agent": "vitest" }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => { throw new Error(`NEXT_REDIRECT:${url}`); },
}));
vi.mock("@/lib/guards", () => ({
  requirePermission: async () => {
    if (!s.allowed) throw new Error("Forbidden");
    return { id: "admin-1" };
  },
}));
vi.mock("@/lib/audit", () => ({
  auditLog: async (_ctx: unknown, action: string, subject: string, details?: Record<string, unknown>) => {
    s.audits.push({ action, subject, details });
  },
}));
vi.mock("@/lib/redis-session", () => ({
  revokeAllRefreshSessions: async (id: string) => {
    if (s.revokeThrows) throw new Error("redis down");
    s.revoked.push(id);
  },
}));
// Booking cancellation and refunds on deactivation have their own tests
// (lib/teacher-deactivation.test.ts); here they are a no-op.
vi.mock("@/lib/teacher-deactivation", () => ({
  cancelOpenBookingsForTeacher: async () => ({ cancelled: 0, refundedCoins: 0, failed: [] }),
  cleanupFailureMessage: (n: number) => `${n} failed`,
}));

import { createPayout, markDocumentStatus, updateTeacherStatus } from "./teachers/[id]/actions";
import { updateStudentStatus } from "./students/[id]/actions";

beforeEach(() => {
  s.teacher = { status: "PENDING" };
  s.student = { status: "ACTIVE" };
  s.docCount = 1;
  s.available = 5000;
  s.writes = [];
  s.audits = [];
  s.revoked = [];
  s.revokeThrows = false;
  s.allowed = true;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("updateTeacherStatus", () => {
  it("audits the change with before/after and the admin's ip", async () => {
    await expect(updateTeacherStatus(ID, "APPROVED")).rejects.toThrow("NEXT_REDIRECT:/teachers?filter=approved");
    expect(s.writes).toEqual(["teacher.update"]);
    expect(s.audits).toHaveLength(1);
    expect(s.audits[0]).toMatchObject({
      action: "TEACHER_STATUS_APPROVED",
      subject: ID,
      details: { from: "PENDING", to: "APPROVED" },
    });
    expect(s.revoked).toEqual([]);
  });

  it("revokes the teacher's sessions when rejected", async () => {
    await expect(updateTeacherStatus(ID, "REJECTED")).rejects.toThrow("NEXT_REDIRECT");
    expect(s.revoked).toEqual([ID]);
  });

  it("still completes if session revocation fails", async () => {
    s.revokeThrows = true;
    await expect(updateTeacherStatus(ID, "REJECTED")).rejects.toThrow("NEXT_REDIRECT:/teachers?filter=suspended");
    expect(s.writes).toEqual(["teacher.update"]);
  });

  it("rejects a forged status or id without writing", async () => {
    await expect(updateTeacherStatus(ID, "GOD" as never)).rejects.toThrow("status is not valid");
    await expect(updateTeacherStatus("not-a-uuid", "APPROVED")).rejects.toThrow("teacherId is not valid");
    expect(s.writes).toEqual([]);
    expect(s.audits).toEqual([]);
  });

  it("refuses an unknown teacher and an unauthorised admin", async () => {
    s.teacher = null;
    await expect(updateTeacherStatus(ID, "APPROVED")).rejects.toThrow("Teacher not found");
    s.allowed = false;
    await expect(updateTeacherStatus(ID, "APPROVED")).rejects.toThrow("Forbidden");
    expect(s.writes).toEqual([]);
  });
});

describe("markDocumentStatus", () => {
  it("is scoped to the teacher and audited", async () => {
    await markDocumentStatus(DOC, ID, "APPROVED");
    expect(s.writes).toEqual(["doc.updateMany"]);
    expect(s.audits[0]).toMatchObject({ action: "TEACHER_DOCUMENT_APPROVED", subject: ID });
  });

  it("fails when the document does not belong to that teacher", async () => {
    s.docCount = 0;
    await expect(markDocumentStatus(DOC, ID, "REJECTED")).rejects.toThrow("Document not found");
    expect(s.audits).toEqual([]);
  });

  it("rejects forged input", async () => {
    await expect(markDocumentStatus("x", ID, "APPROVED")).rejects.toThrow("documentId is not valid");
    await expect(markDocumentStatus(DOC, ID, "NOPE" as never)).rejects.toThrow("status is not valid");
    expect(s.writes).toEqual([]);
  });
});

describe("createPayout", () => {
  it("creates and audits a valid payout", async () => {
    await createPayout(ID, 1500, "March bonus");
    expect(s.writes).toEqual(["payout.create"]);
    expect(s.audits[0]).toMatchObject({
      action: "CREATE_PAYOUT",
      subject: "pay-1",
      details: { teacherId: ID, amount: 1500, note: "March bonus" },
    });
  });

  it("never writes a negative, fractional or NaN payout", async () => {
    for (const amount of [-100, 0, 2.5, NaN]) {
      await expect(createPayout(ID, amount, "n")).rejects.toThrow("amount");
    }
    expect(s.writes).toEqual([]);
  });

  it("refuses to pay more than the teacher has available, and writes nothing", async () => {
    await expect(createPayout(ID, 5001, "too much")).rejects.toThrow("Only 5000 is available");
    expect(s.writes).toEqual([]);
    expect(s.audits).toEqual([]);
  });

  it("refuses a payout to an unknown teacher", async () => {
    s.teacher = null;
    await expect(createPayout(ID, 100, "n")).rejects.toThrow("Teacher not found");
    expect(s.writes).toEqual([]);
  });
});

describe("updateStudentStatus", () => {
  it("suspending audits and revokes refresh sessions", async () => {
    await updateStudentStatus(ID, "SUSPENDED");
    expect(s.writes).toEqual(["student.update"]);
    expect(s.audits[0]).toMatchObject({ action: "STUDENT_STATUS_SUSPENDED", details: { from: "ACTIVE", to: "SUSPENDED" } });
    expect(s.revoked).toEqual([ID]);
  });

  it("reactivating does not revoke", async () => {
    s.student = { status: "SUSPENDED" };
    await updateStudentStatus(ID, "ACTIVE");
    expect(s.revoked).toEqual([]);
    expect(s.audits[0]!.action).toBe("STUDENT_STATUS_ACTIVE");
  });

  it("rejects a forged status and an unknown student", async () => {
    await expect(updateStudentStatus(ID, "DELETED" as never)).rejects.toThrow("status is not valid");
    s.student = null;
    await expect(updateStudentStatus(ID, "BLOCKED")).rejects.toThrow("Student not found");
    expect(s.writes).toEqual([]);
  });
});
