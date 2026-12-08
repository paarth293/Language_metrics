import { describe, it, expect } from "vitest";
import {
  AdminInputError,
  MAX_PAYOUT_AMOUNT,
  parseDocumentStatus,
  parseId,
  parsePayoutInput,
  parseStudentStatus,
  parseTeacherStatus,
} from "./admin-action-input";

const ID = "11111111-1111-4111-8111-111111111111";

describe("admin action input", () => {
  it("accepts only UUIDs as ids", () => {
    expect(parseId(ID, "x")).toBe(ID);
    for (const bad of ["", "abc", "../etc", 5, null, undefined, `${ID}x`]) {
      expect(() => parseId(bad, "x")).toThrow(AdminInputError);
    }
  });

  it("accepts only the declared status values", () => {
    expect(parseTeacherStatus("APPROVED")).toBe("APPROVED");
    expect(parseDocumentStatus("REJECTED")).toBe("REJECTED");
    expect(parseStudentStatus("BLOCKED")).toBe("BLOCKED");
    expect(() => parseTeacherStatus("SUPERADMIN")).toThrow(AdminInputError);
    expect(() => parseTeacherStatus(undefined)).toThrow(AdminInputError);
    expect(() => parseStudentStatus("approved")).toThrow(AdminInputError);
    expect(() => parseDocumentStatus("INTERVIEW_SCHEDULED")).toThrow(AdminInputError);
  });

  it("accepts a positive whole payout and trims the note", () => {
    expect(parsePayoutInput(ID, 500, "  March bonus ")).toEqual({
      teacherId: ID,
      amount: 500,
      note: "March bonus",
    });
  });

  it("rejects negative, zero, fractional, non-finite, non-number and oversized amounts", () => {
    for (const amount of [-1, 0, 1.5, NaN, Infinity, "100", null, MAX_PAYOUT_AMOUNT + 1]) {
      expect(() => parsePayoutInput(ID, amount, "n")).toThrow(AdminInputError);
    }
  });

  it("rejects an empty or over-long note and a bad teacher id", () => {
    expect(() => parsePayoutInput(ID, 5, "   ")).toThrow(AdminInputError);
    expect(() => parsePayoutInput(ID, 5, "x".repeat(201))).toThrow(AdminInputError);
    expect(() => parsePayoutInput("nope", 5, "n")).toThrow(AdminInputError);
  });
});
