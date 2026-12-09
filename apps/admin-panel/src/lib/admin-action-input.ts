/**
 * Input checks for admin Server Actions (audit findings F-2.1, F-2.4).
 *
 * Server Actions are public POST endpoints: the TypeScript union on a
 * parameter is erased at runtime, so a crafted request can send any value.
 * These checks run inside the action, after the permission check.
 *
 * Lives outside the "use server" files because those may only export async
 * functions.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export const TEACHER_STATUSES = ["PENDING", "INTERVIEW_SCHEDULED", "APPROVED", "REJECTED"] as const;
export type TeacherStatusInput = (typeof TEACHER_STATUSES)[number];

export const DOCUMENT_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export type DocumentStatusInput = (typeof DOCUMENT_STATUSES)[number];

export const STUDENT_STATUSES = ["ACTIVE", "SUSPENDED", "BLOCKED"] as const;
export type StudentStatusInput = (typeof STUDENT_STATUSES)[number];

/** Payout.amount is an Int column; keep well inside it. */
export const MAX_PAYOUT_AMOUNT = 100_000_000;
export const MAX_PAYOUT_NOTE_LENGTH = 200;

export class AdminInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminInputError";
  }
}

function oneOf<T extends string>(list: readonly T[], value: unknown, label: string): T {
  if (typeof value !== "string" || !list.includes(value as T)) {
    throw new AdminInputError(`${label} is not valid.`);
  }
  return value as T;
}

export function parseId(value: unknown, label: string): string {
  if (!isUuid(value)) throw new AdminInputError(`${label} is not valid.`);
  return value;
}

export function parseTeacherStatus(value: unknown): TeacherStatusInput {
  return oneOf(TEACHER_STATUSES, value, "status");
}

export function parseDocumentStatus(value: unknown): DocumentStatusInput {
  return oneOf(DOCUMENT_STATUSES, value, "status");
}

export function parseStudentStatus(value: unknown): StudentStatusInput {
  return oneOf(STUDENT_STATUSES, value, "status");
}

export interface PayoutInput {
  teacherId: string;
  amount: number;
  note: string;
}

/** A payout is a positive whole number, bounded, with a short trimmed note. */
export function parsePayoutInput(teacherId: unknown, amount: unknown, note: unknown): PayoutInput {
  const id = parseId(teacherId, "teacherId");
  if (typeof amount !== "number" || !Number.isInteger(amount) || amount <= 0) {
    throw new AdminInputError("amount must be a positive whole number.");
  }
  if (amount > MAX_PAYOUT_AMOUNT) {
    throw new AdminInputError("amount is too large.");
  }
  const text = typeof note === "string" ? note.trim() : "";
  if (text.length === 0) throw new AdminInputError("note is required.");
  if (text.length > MAX_PAYOUT_NOTE_LENGTH) {
    throw new AdminInputError(`note is too long (max ${MAX_PAYOUT_NOTE_LENGTH} characters).`);
  }
  return { teacherId: id, amount, note: text };
}
