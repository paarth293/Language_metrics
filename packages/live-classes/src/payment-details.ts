/**
 * Where a teacher is paid: validation, encrypted storage, and verification.
 *
 * Two different things are kept apart on purpose:
 *   - FORMAT validation (this file's `validate*`): the IFSC and account number
 *     look like real ones. It proves nothing about who owns the account.
 *   - OWNERSHIP verification: only an admin's explicit approval, recorded with
 *     their id and time, moves details to VERIFIED. Phase 1 has no automatic
 *     check (no penny drop); when a payout provider is added it slots in here
 *     as another way to reach VERIFIED, and payouts keep requiring VERIFIED.
 *
 * Any change to the details bumps `version` and puts them back to
 * PENDING_VERIFICATION, so money can never be sent to an account nobody checked.
 * Every action writes an append-only event; none of them holds the secret values.
 */
import { db, type Tx } from "@repo/database";
import { decryptField, encryptField, isPaymentCryptoConfigured, maskAccountNumber, maskUpiId } from "./payment-crypto";
import { enqueueFinancialEmail, type FinancialEmailKind } from "./financial-email";

export type PayoutMethodName = "BANK_TRANSFER" | "UPI";
export type PaymentDetailsStatusName = "NOT_SUBMITTED" | "PENDING_VERIFICATION" | "VERIFIED" | "REJECTED";

export class PaymentDetailsError extends Error {
  constructor(
    message: string,
    readonly code:
      | "NOT_CONFIGURED"
      | "TEACHER_NOT_FOUND"
      | "NOT_FOUND"
      | "INVALID_STATE"
      | "STALE_VERSION"
      | "INVALID_REASON"
  ) {
    super(message);
    this.name = "PaymentDetailsError";
  }
}

// ── validation ───────────────────────────────────────────────────────────

export interface PaymentDetailsInput {
  preferredMethod: PayoutMethodName;
  bank?: { accountHolderName: string; bankName: string; accountNumber: string; confirmAccountNumber: string; ifsc: string };
  upi?: { upiId: string };
}

export interface ValidatedPaymentDetails {
  preferredMethod: PayoutMethodName;
  bank?: { accountHolderName: string; bankName: string; accountNumber: string; ifsc: string };
  upiId?: string;
}

export type ValidationResult =
  | { ok: true; data: ValidatedPaymentDetails }
  | { ok: false; errors: Record<string, string> };

export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const UPI_PATTERN = /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,63}$/;
/** Field names that must never be sent: this form collects no secrets. */
const FORBIDDEN_FIELD = /pin|otp|password|passcode|cvv|cvc|secret/i;

const clean = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");

function collectKeys(value: unknown, out: string[] = []): string[] {
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      out.push(k);
      collectKeys(v, out);
    }
  }
  return out;
}

export function validatePaymentDetails(raw: unknown): ValidationResult {
  const errors: Record<string, string> = {};
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, any>;

  if (collectKeys(raw).some((k) => FORBIDDEN_FIELD.test(k))) {
    return { ok: false, errors: { _form: "Never send a PIN, OTP or password. We only need your account details." } };
  }

  const preferredMethod = input.preferredMethod;
  if (preferredMethod !== "BANK_TRANSFER" && preferredMethod !== "UPI") {
    errors.preferredMethod = "Choose bank transfer or UPI as your preferred payout method.";
  }

  let bank: ValidatedPaymentDetails["bank"];
  const b = input.bank as Record<string, unknown> | undefined;
  if (b && typeof b === "object") {
    const holder = clean(b.accountHolderName);
    const bankName = clean(b.bankName);
    const account = clean(b.accountNumber).replace(/\s/g, "");
    const confirm = clean(b.confirmAccountNumber).replace(/\s/g, "");
    const ifsc = clean(b.ifsc).toUpperCase();
    if (holder.length < 2 || holder.length > 80 || !/^[\p{L}][\p{L}\s.'-]*$/u.test(holder)) {
      errors["bank.accountHolderName"] = "Enter the account holder's name exactly as it appears at the bank.";
    }
    if (bankName.length < 2 || bankName.length > 80 || !/^[\p{L}\p{N}][\p{L}\p{N}\s&.'()-]*$/u.test(bankName)) {
      errors["bank.bankName"] = "Enter the bank's name.";
    }
    if (!/^\d{9,18}$/.test(account) || /^(\d)\1+$/.test(account)) {
      errors["bank.accountNumber"] = "Account numbers are 9 to 18 digits.";
    } else if (account !== confirm) {
      errors["bank.confirmAccountNumber"] = "The two account numbers do not match.";
    }
    if (!IFSC_PATTERN.test(ifsc)) {
      errors["bank.ifsc"] = "IFSC is 11 characters: four letters, a zero, then six letters or digits (for example HDFC0001234).";
    }
    bank = { accountHolderName: holder, bankName, accountNumber: account, ifsc };
  }

  let upiId: string | undefined;
  const u = input.upi as Record<string, unknown> | undefined;
  if (u && typeof u === "object") {
    const id = clean(u.upiId).toLowerCase();
    if (!UPI_PATTERN.test(id)) errors["upi.upiId"] = "Enter a valid UPI ID, like name@bank.";
    upiId = id;
  }

  if (!bank && !upiId) errors._form = "Add your bank account or your UPI ID.";
  if (preferredMethod === "BANK_TRANSFER" && !bank) errors["bank.accountNumber"] ??= "Add your bank account, or choose UPI as your preferred method.";
  if (preferredMethod === "UPI" && !upiId) errors["upi.upiId"] ??= "Add your UPI ID, or choose bank transfer as your preferred method.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, data: { preferredMethod, bank, upiId } };
}

// ── views ────────────────────────────────────────────────────────────────

/** What the teacher and the admin list see. Contains no secret value. */
export interface PaymentDetailsView {
  status: PaymentDetailsStatusName;
  preferredMethod: PayoutMethodName | null;
  accountHolderName: string | null;
  bankName: string | null;
  ifsc: string | null;
  accountNumberMasked: string | null;
  upiIdMasked: string | null;
  version: number | null;
  submittedAt: Date | null;
  verifiedAt: Date | null;
  rejectionReason: string | null;
}

const EMPTY_VIEW: PaymentDetailsView = {
  status: "NOT_SUBMITTED", preferredMethod: null, accountHolderName: null, bankName: null, ifsc: null,
  accountNumberMasked: null, upiIdMasked: null, version: null, submittedAt: null, verifiedAt: null, rejectionReason: null,
};

type Row = NonNullable<Awaited<ReturnType<typeof db.teacherPaymentDetails.findUnique>>>;

export function toView(row: Row | null): PaymentDetailsView {
  if (!row) return EMPTY_VIEW;
  return {
    status: row.status,
    preferredMethod: row.preferredMethod,
    accountHolderName: row.accountHolderName,
    bankName: row.bankName,
    ifsc: row.ifsc,
    accountNumberMasked: row.accountNumberLast4 ? `XXXXXXXX${row.accountNumberLast4}` : null,
    upiIdMasked: row.upiIdMasked,
    version: row.version,
    submittedAt: row.submittedAt,
    verifiedAt: row.verifiedAt,
    rejectionReason: row.rejectionReason,
  };
}

/** "HDFC Bank XXXXXXXX1234" or "ra****@okhdfcbank": the destination as a human reads it, masked. */
export function destinationLabel(row: Pick<Row, "preferredMethod" | "bankName" | "accountNumberLast4" | "upiIdMasked">): string {
  return row.preferredMethod === "UPI"
    ? (row.upiIdMasked ?? "UPI")
    : `${row.bankName ?? "Bank"} XXXXXXXX${row.accountNumberLast4 ?? "****"}`;
}

export const methodLabel = (m: PayoutMethodName) => (m === "UPI" ? "UPI" : "Bank transfer");

export async function getPaymentDetailsView(teacherId: string, client: typeof db | Tx = db): Promise<PaymentDetailsView> {
  return toView(await client.teacherPaymentDetails.findUnique({ where: { teacherId } }));
}

// ── helpers ──────────────────────────────────────────────────────────────

async function lockTeacher(tx: Tx, teacherId: string): Promise<{ name: string }> {
  const rows = await tx.$queryRaw<{ name: string }[]>`
    SELECT "name" FROM "TeacherProfile" WHERE "userId" = ${teacherId}::uuid FOR UPDATE`;
  const row = rows[0];
  if (!row) throw new PaymentDetailsError("Teacher not found.", "TEACHER_NOT_FOUND");
  return row;
}

async function notify(
  tx: Tx,
  args: { teacherId: string; teacherName: string; kind: FinancialEmailKind; key: string; title: string; message: string; payload?: Record<string, unknown> }
) {
  await tx.notification.create({
    data: { userId: args.teacherId, type: "VERIFICATION_UPDATE", title: args.title, message: args.message },
  });
  await enqueueFinancialEmail(tx, {
    kind: args.kind,
    userId: args.teacherId,
    idempotencyKey: args.key,
    payload: { teacherName: args.teacherName, ...(args.payload ?? {}) },
  });
}

function sameDetails(existing: Row, next: ValidatedPaymentDetails, teacherId: string): boolean {
  try {
    if (existing.preferredMethod !== next.preferredMethod) return false;
    const existingAccount = existing.accountNumberEnc ? decryptField(existing.accountNumberEnc, teacherId, "accountNumber") : undefined;
    const existingUpi = existing.upiIdEnc ? decryptField(existing.upiIdEnc, teacherId, "upiId") : undefined;
    return (
      existingAccount === next.bank?.accountNumber &&
      existingUpi === next.upiId &&
      (existing.accountHolderName ?? undefined) === next.bank?.accountHolderName &&
      (existing.bankName ?? undefined) === next.bank?.bankName &&
      (existing.ifsc ?? undefined) === next.bank?.ifsc
    );
  } catch {
    return false; // anything unreadable counts as a change, never as "unchanged"
  }
}

// ── teacher actions ──────────────────────────────────────────────────────

export interface SubmitResult {
  view: PaymentDetailsView;
  /** False when the teacher re-saved exactly what was already there: verification is left alone. */
  changed: boolean;
}

/**
 * Save the teacher's details. The submission replaces the whole set. It always
 * ends PENDING_VERIFICATION and bumps the version, unless nothing changed.
 * Serialised against payouts by the same row lock, so a payout cannot read
 * "verified" while the details are being replaced.
 */
export async function submitPaymentDetails(
  teacherId: string,
  data: ValidatedPaymentDetails,
  client: typeof db = db
): Promise<SubmitResult> {
  if (!isPaymentCryptoConfigured()) {
    throw new PaymentDetailsError("Saving payment details is not available right now.", "NOT_CONFIGURED");
  }
  return client.$transaction(async (tx) => {
    const teacher = await lockTeacher(tx, teacherId);
    const existing = await tx.teacherPaymentDetails.findUnique({ where: { teacherId } });

    if (existing && existing.status !== "REJECTED" && sameDetails(existing, data, teacherId)) {
      return { view: toView(existing), changed: false };
    }

    const version = existing ? existing.version + 1 : 1;
    const fields = {
      preferredMethod: data.preferredMethod,
      accountHolderName: data.bank?.accountHolderName ?? null,
      bankName: data.bank?.bankName ?? null,
      ifsc: data.bank?.ifsc ?? null,
      accountNumberEnc: data.bank ? encryptField(data.bank.accountNumber, teacherId, "accountNumber") : null,
      accountNumberLast4: data.bank ? data.bank.accountNumber.slice(-4) : null,
      upiIdEnc: data.upiId ? encryptField(data.upiId, teacherId, "upiId") : null,
      upiIdMasked: data.upiId ? maskUpiId(data.upiId) : null,
      status: "PENDING_VERIFICATION" as const,
      version,
      submittedAt: new Date(),
      verifiedAt: null,
      verifiedById: null,
      rejectionReason: null,
    };
    const row = existing
      ? await tx.teacherPaymentDetails.update({ where: { teacherId }, data: fields })
      : await tx.teacherPaymentDetails.create({ data: { teacherId, ...fields } });

    await tx.teacherPaymentDetailsEvent.create({
      data: { teacherId, action: existing ? "UPDATED" : "SUBMITTED", actorId: teacherId, detailsVersion: version },
    });
    await notify(tx, {
      teacherId,
      teacherName: teacher.name,
      kind: "PAYMENT_DETAILS_SUBMITTED",
      key: `details:${teacherId}:v${version}:submitted`,
      title: "Payment details received",
      message: "We will verify your bank or UPI details before any payout is made.",
    });
    return { view: toView(row), changed: true };
  });
}

// ── admin actions ────────────────────────────────────────────────────────

/** Approve after checking ownership (e.g. the name on a bank statement or a small test transfer, outside this app). */
export async function approvePaymentDetails(
  input: { teacherId: string; adminId: string; expectedVersion: number },
  client: typeof db = db
): Promise<PaymentDetailsView> {
  return client.$transaction(async (tx) => {
    const teacher = await lockTeacher(tx, input.teacherId);
    const row = await tx.teacherPaymentDetails.findUnique({ where: { teacherId: input.teacherId } });
    if (!row) throw new PaymentDetailsError("This teacher has not submitted payment details.", "NOT_FOUND");
    // Approving the version the admin actually reviewed, and only that one.
    if (row.version !== input.expectedVersion) {
      throw new PaymentDetailsError("The teacher changed their details after you opened them. Review the new details first.", "STALE_VERSION");
    }
    if (row.status === "VERIFIED") return toView(row); // a repeated click is harmless
    if (row.status !== "PENDING_VERIFICATION") {
      throw new PaymentDetailsError(`Details that are ${row.status.toLowerCase()} cannot be approved.`, "INVALID_STATE");
    }
    const updated = await tx.teacherPaymentDetails.update({
      where: { teacherId: input.teacherId },
      data: { status: "VERIFIED", verifiedAt: new Date(), verifiedById: input.adminId, rejectionReason: null },
    });
    await tx.teacherPaymentDetailsEvent.create({
      data: { teacherId: input.teacherId, action: "APPROVED", actorId: input.adminId, detailsVersion: row.version },
    });
    await notify(tx, {
      teacherId: input.teacherId,
      teacherName: teacher.name,
      kind: "PAYMENT_DETAILS_APPROVED",
      key: `details:${input.teacherId}:v${row.version}:approved`,
      title: "Payment details verified",
      message: "Payouts can now be sent to the account you provided.",
      payload: { destinationMasked: destinationLabel(updated) },
    });
    return toView(updated);
  });
}

export async function rejectPaymentDetails(
  input: { teacherId: string; adminId: string; expectedVersion: number; reason: string },
  client: typeof db = db
): Promise<PaymentDetailsView> {
  const reason = input.reason.replace(/\s+/g, " ").trim();
  if (reason.length < 5 || reason.length > 500) {
    throw new PaymentDetailsError("Give the teacher a reason of 5 to 500 characters so they can fix it.", "INVALID_REASON");
  }
  return client.$transaction(async (tx) => {
    const teacher = await lockTeacher(tx, input.teacherId);
    const row = await tx.teacherPaymentDetails.findUnique({ where: { teacherId: input.teacherId } });
    if (!row) throw new PaymentDetailsError("This teacher has not submitted payment details.", "NOT_FOUND");
    if (row.version !== input.expectedVersion) {
      throw new PaymentDetailsError("The teacher changed their details after you opened them. Review the new details first.", "STALE_VERSION");
    }
    if (row.status === "REJECTED" && row.rejectionReason === reason) return toView(row);
    if (row.status !== "PENDING_VERIFICATION" && row.status !== "VERIFIED") {
      throw new PaymentDetailsError(`Details that are ${row.status.toLowerCase()} cannot be rejected.`, "INVALID_STATE");
    }
    const updated = await tx.teacherPaymentDetails.update({
      where: { teacherId: input.teacherId },
      data: { status: "REJECTED", rejectionReason: reason, verifiedAt: null, verifiedById: null },
    });
    await tx.teacherPaymentDetailsEvent.create({
      data: { teacherId: input.teacherId, action: "REJECTED", actorId: input.adminId, detailsVersion: row.version, reason },
    });
    await notify(tx, {
      teacherId: input.teacherId,
      teacherName: teacher.name,
      kind: "PAYMENT_DETAILS_REJECTED",
      key: `details:${input.teacherId}:v${row.version}:rejected`,
      title: "Payment details not approved",
      message: `${reason} Please update them from Earnings, then Payment details.`,
      payload: { reason },
    });
    return toView(updated);
  });
}

export interface PaymentDestinationSecrets {
  preferredMethod: PayoutMethodName;
  accountHolderName: string | null;
  bankName: string | null;
  ifsc: string | null;
  accountNumber: string | null;
  upiId: string | null;
  version: number;
  status: PaymentDetailsStatusName;
}

/**
 * The full account number / UPI id, for the admin who is about to make the
 * transfer. Every call is recorded (who, when, which version). The caller must
 * already have checked the admin's payout permission; this never runs for a
 * teacher.
 */
export async function revealPaymentDestination(
  input: { teacherId: string; adminId: string },
  client: typeof db = db
): Promise<PaymentDestinationSecrets> {
  if (!isPaymentCryptoConfigured()) throw new PaymentDetailsError("Payment details encryption is not configured.", "NOT_CONFIGURED");
  return client.$transaction(async (tx) => {
    const row = await tx.teacherPaymentDetails.findUnique({ where: { teacherId: input.teacherId } });
    if (!row) throw new PaymentDetailsError("This teacher has not submitted payment details.", "NOT_FOUND");
    await tx.teacherPaymentDetailsEvent.create({
      data: { teacherId: input.teacherId, action: "VIEWED_FULL", actorId: input.adminId, detailsVersion: row.version },
    });
    return {
      preferredMethod: row.preferredMethod,
      accountHolderName: row.accountHolderName,
      bankName: row.bankName,
      ifsc: row.ifsc,
      accountNumber: row.accountNumberEnc ? decryptField(row.accountNumberEnc, input.teacherId, "accountNumber") : null,
      upiId: row.upiIdEnc ? decryptField(row.upiIdEnc, input.teacherId, "upiId") : null,
      version: row.version,
      status: row.status,
    };
  });
}

export async function listPaymentDetailsEvents(teacherId: string, limit = 50, client: typeof db = db) {
  return client.teacherPaymentDetailsEvent.findMany({ where: { teacherId }, orderBy: { createdAt: "desc" }, take: limit });
}

/** Re-exported so callers print the same mask the receipt does. */
export { maskAccountNumber, maskUpiId };
