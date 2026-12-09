-- Manual, admin-controlled teacher payouts, plus where teachers are paid.
--
-- Additive only: four new tables, three new enums, one new PayoutStatus value
-- (CANCELLED) and nullable columns on "Payout". No existing column, row or
-- table is changed or dropped. The earnings ledger ("TeacherLedgerEntry",
-- migration 20261209000200) is reused: a payout's PAYOUT ledger row is the
-- reservation; a failure or cancellation returns it once.
--
-- The CHECKs below apply only to payouts made through the new flow (those with
-- a payoutReference), so any payout recorded earlier is left exactly as it was.
-- 'CANCELLED' is deliberately not referenced in this file: PostgreSQL does not
-- let a value added in a transaction be used until that transaction commits.

-- CreateEnum
CREATE TYPE "PayoutMethod" AS ENUM ('BANK_TRANSFER', 'UPI');

-- CreateEnum
CREATE TYPE "PaymentDetailsStatus" AS ENUM ('NOT_SUBMITTED', 'PENDING_VERIFICATION', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "FinancialEmailStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');

-- AlterEnum
ALTER TYPE "PayoutStatus" ADD VALUE 'CANCELLED';

-- AlterTable
ALTER TABLE "Payout" ADD COLUMN     "confirmedById" UUID,
ADD COLUMN     "destinationMasked" TEXT,
ADD COLUMN     "detailsVersion" INTEGER,
ADD COLUMN     "failureReason" TEXT,
ADD COLUMN     "idempotencyKey" TEXT,
ADD COLUMN     "initiatedById" UUID,
ADD COLUMN     "paidAt" TIMESTAMP(3),
ADD COLUMN     "paymentMethod" "PayoutMethod",
ADD COLUMN     "payoutReference" TEXT,
ADD COLUMN     "receiptGeneratedAt" TIMESTAMP(3),
ADD COLUMN     "receiptNumber" TEXT,
ADD COLUMN     "receiptStoragePath" TEXT;

-- CreateTable
CREATE TABLE "TeacherPaymentDetails" (
    "id" UUID NOT NULL,
    "teacherId" UUID NOT NULL,
    "preferredMethod" "PayoutMethod" NOT NULL,
    "accountHolderName" TEXT,
    "bankName" TEXT,
    "ifsc" VARCHAR(11),
    "accountNumberEnc" TEXT,
    "accountNumberLast4" VARCHAR(4),
    "upiIdEnc" TEXT,
    "upiIdMasked" TEXT,
    "status" "PaymentDetailsStatus" NOT NULL DEFAULT 'PENDING_VERIFICATION',
    "version" INTEGER NOT NULL DEFAULT 1,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" UUID,
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TeacherPaymentDetails_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeacherPaymentDetailsEvent" (
    "id" UUID NOT NULL,
    "teacherId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "actorId" UUID,
    "detailsVersion" INTEGER NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherPaymentDetailsEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayoutEvent" (
    "id" UUID NOT NULL,
    "payoutId" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "fromStatus" "PayoutStatus",
    "toStatus" "PayoutStatus",
    "actorId" UUID,
    "amount" INTEGER,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayoutEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FinancialEmail" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "payoutId" UUID,
    "status" "FinancialEmailStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idempotencyKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinancialEmail_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TeacherPaymentDetails_teacherId_key" ON "TeacherPaymentDetails"("teacherId");

-- CreateIndex
CREATE INDEX "TeacherPaymentDetails_status_idx" ON "TeacherPaymentDetails"("status");

-- CreateIndex
CREATE INDEX "TeacherPaymentDetailsEvent_teacherId_createdAt_idx" ON "TeacherPaymentDetailsEvent"("teacherId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "PayoutEvent_payoutId_createdAt_idx" ON "PayoutEvent"("payoutId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FinancialEmail_idempotencyKey_key" ON "FinancialEmail"("idempotencyKey");

-- CreateIndex
CREATE INDEX "FinancialEmail_status_nextAttemptAt_idx" ON "FinancialEmail"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "FinancialEmail_payoutId_idx" ON "FinancialEmail"("payoutId");

-- CreateIndex
CREATE UNIQUE INDEX "Payout_payoutReference_key" ON "Payout"("payoutReference");

-- CreateIndex
CREATE UNIQUE INDEX "Payout_idempotencyKey_key" ON "Payout"("idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "Payout_receiptNumber_key" ON "Payout"("receiptNumber");

-- AddForeignKey
ALTER TABLE "TeacherPaymentDetails" ADD CONSTRAINT "TeacherPaymentDetails_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "TeacherProfile"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherPaymentDetailsEvent" ADD CONSTRAINT "TeacherPaymentDetailsEvent_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "TeacherProfile"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayoutEvent" ADD CONSTRAINT "PayoutEvent_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "Payout"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ─── Guards the application cannot bypass ──────────────────────────────────

-- Payment details: a VERIFIED row says who verified it and when; a REJECTED row
-- says why; and the preferred method always has the data it needs.
ALTER TABLE "TeacherPaymentDetails" ADD CONSTRAINT "TeacherPaymentDetails_status_check"
  CHECK ("status" <> 'NOT_SUBMITTED');
ALTER TABLE "TeacherPaymentDetails" ADD CONSTRAINT "TeacherPaymentDetails_verified_check"
  CHECK ("status" <> 'VERIFIED' OR ("verifiedAt" IS NOT NULL AND "verifiedById" IS NOT NULL));
ALTER TABLE "TeacherPaymentDetails" ADD CONSTRAINT "TeacherPaymentDetails_rejected_check"
  CHECK ("status" <> 'REJECTED' OR ("rejectionReason" IS NOT NULL AND length(btrim("rejectionReason")) > 0));
ALTER TABLE "TeacherPaymentDetails" ADD CONSTRAINT "TeacherPaymentDetails_method_data_check"
  CHECK (
    ("preferredMethod" = 'BANK_TRANSFER'
      AND "accountHolderName" IS NOT NULL AND "bankName" IS NOT NULL AND "ifsc" IS NOT NULL
      AND "accountNumberEnc" IS NOT NULL AND "accountNumberLast4" IS NOT NULL)
    OR ("preferredMethod" = 'UPI' AND "upiIdEnc" IS NOT NULL AND "upiIdMasked" IS NOT NULL)
  );
ALTER TABLE "TeacherPaymentDetails" ADD CONSTRAINT "TeacherPaymentDetails_format_check"
  CHECK (
    ("ifsc" IS NULL OR "ifsc" ~ '^[A-Z]{4}0[A-Z0-9]{6}$')
    AND ("accountNumberLast4" IS NULL OR "accountNumberLast4" ~ '^[0-9]{4}$')
  );

-- Payouts made through the manual flow.
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_manual_required_check"
  CHECK ("payoutReference" IS NULL OR (
    "paymentMethod" IS NOT NULL AND "idempotencyKey" IS NOT NULL
    AND "initiatedById" IS NOT NULL AND "amount" > 0));
-- PAID means a person confirmed a real transfer: UTR, time and who.
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_manual_paid_check"
  CHECK ("payoutReference" IS NULL OR "status" <> 'PAID' OR (
    "paidAt" IS NOT NULL AND "confirmedById" IS NOT NULL
    AND "transactionRef" IS NOT NULL AND length(btrim("transactionRef")) > 0));
ALTER TABLE "Payout" ADD CONSTRAINT "Payout_manual_failed_check"
  CHECK ("payoutReference" IS NULL OR "status" <> 'FAILED' OR (
    "failureReason" IS NOT NULL AND length(btrim("failureReason")) > 0));

-- One bank/UPI transaction reference cannot be recorded against two paid payouts.
CREATE UNIQUE INDEX "Payout_paid_utr_key" ON "Payout"("transactionRef")
  WHERE "status" = 'PAID' AND "payoutReference" IS NOT NULL;

-- Outbox rows: SENT means it was sent.
ALTER TABLE "FinancialEmail" ADD CONSTRAINT "FinancialEmail_sent_check"
  CHECK ("status" <> 'SENT' OR "sentAt" IS NOT NULL);
ALTER TABLE "FinancialEmail" ADD CONSTRAINT "FinancialEmail_kind_check"
  CHECK ("kind" IN (
    'PAYMENT_DETAILS_SUBMITTED', 'PAYMENT_DETAILS_APPROVED', 'PAYMENT_DETAILS_REJECTED',
    'PAYOUT_INITIATED', 'PAYOUT_PAID', 'PAYOUT_FAILED', 'PAYOUT_CANCELLED'));

-- Financial history is never edited or deleted: a correction is a new event.
CREATE OR REPLACE FUNCTION lm_audit_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% rows are append-only (% rejected)', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "PayoutEvent_append_only"
  BEFORE UPDATE OR DELETE ON "PayoutEvent"
  FOR EACH ROW EXECUTE FUNCTION lm_audit_append_only();
CREATE TRIGGER "TeacherPaymentDetailsEvent_append_only"
  BEFORE UPDATE OR DELETE ON "TeacherPaymentDetailsEvent"
  FOR EACH ROW EXECUTE FUNCTION lm_audit_append_only();
