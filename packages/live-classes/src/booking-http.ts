/**
 * Turns booking and schedule errors into HTTP answers, once.
 *
 * student-web and teacher-web both serve the student booking routes, and each
 * used to map errors by hand. Routes call `bookingErrorResponse` in their
 * catch block; `null` means "not one of ours, log it and answer 500".
 */
import { InsufficientCoinsError } from "@repo/database";
import { BookingError } from "./booking";
import { DemoAlreadyUsedError } from "./demo";
import { isUuid } from "./ids";
import { ScheduleConflictError, ScheduleValidationError } from "./teacher-schedule";

export interface HttpAnswer {
  status: number;
  body: Record<string, unknown>;
}

export function bookingErrorResponse(error: unknown): HttpAnswer | null {
  if (error instanceof BookingError) {
    return { status: error.httpStatus, body: { code: error.code, error: error.message } };
  }
  if (error instanceof DemoAlreadyUsedError) {
    return { status: 409, body: { code: "DEMO_ALREADY_USED", error: error.message } };
  }
  if (error instanceof InsufficientCoinsError) {
    return {
      status: 400,
      body: {
        code: "INSUFFICIENT_COINS",
        error: `You need ${error.required} coins but have ${error.available}.`,
        required: error.required,
        available: error.available,
      },
    };
  }
  if (error instanceof ScheduleValidationError) {
    return { status: 400, body: { code: "VALIDATION_ERROR", error: error.errors[0], errors: error.errors } };
  }
  if (error instanceof ScheduleConflictError) {
    return {
      status: 409,
      body: {
        code: "SCHEDULE_CONFLICT",
        error: error.message,
        conflicts: error.conflicts,
        hint: "Your booked classes are kept. Save again to confirm, then cancel or move each class yourself.",
      },
    };
  }
  return null;
}

/** `classType` is "demo" or a teacher-rate id. */
export function parseClassType(value: unknown): { ok: true; rateId: string | null } | { ok: false } {
  if (value === "demo") return { ok: true, rateId: null };
  if (isUuid(value)) return { ok: true, rateId: value };
  return { ok: false };
}
