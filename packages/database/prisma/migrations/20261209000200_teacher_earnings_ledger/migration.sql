-- Teacher earnings ledger.
--
-- Additive only: one new enum, one new table, its indexes and foreign keys,
-- and database-level guards. No existing table or row is touched, nothing is
-- backfilled here (the reconciliation script does that, dry-run first), and
-- nothing is dropped, so it is safe to apply while the old code is running.
-- Apply this BEFORE deploying code that settles classes: settlement writes a
-- ledger row in the same transaction as the class's coin movement.

-- CreateEnum
CREATE TYPE "TeacherLedgerKind" AS ENUM ('CLASS_EARNING', 'REVERSAL', 'ADJUSTMENT', 'PAYOUT');

-- CreateTable
CREATE TABLE "TeacherLedgerEntry" (
    "id" UUID NOT NULL,
    "teacherId" UUID NOT NULL,
    "kind" "TeacherLedgerKind" NOT NULL,
    "bookingId" UUID,
    "classSessionId" UUID,
    "payoutId" UUID,
    "reversesEntryId" UUID,
    "grossAmount" INTEGER NOT NULL DEFAULT 0,
    "commissionPct" INTEGER NOT NULL DEFAULT 0,
    "commissionAmount" INTEGER NOT NULL DEFAULT 0,
    "teacherAmount" INTEGER NOT NULL,
    "availableAt" TIMESTAMP(3),
    "idempotencyKey" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeacherLedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TeacherLedgerEntry_idempotencyKey_key" ON "TeacherLedgerEntry"("idempotencyKey");

-- CreateIndex
CREATE INDEX "TeacherLedgerEntry_teacherId_createdAt_idx" ON "TeacherLedgerEntry"("teacherId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "TeacherLedgerEntry_teacherId_availableAt_idx" ON "TeacherLedgerEntry"("teacherId", "availableAt");

-- CreateIndex
CREATE INDEX "TeacherLedgerEntry_classSessionId_idx" ON "TeacherLedgerEntry"("classSessionId");

-- CreateIndex
CREATE INDEX "TeacherLedgerEntry_bookingId_idx" ON "TeacherLedgerEntry"("bookingId");

-- CreateIndex
CREATE INDEX "TeacherLedgerEntry_payoutId_idx" ON "TeacherLedgerEntry"("payoutId");

-- CreateIndex
CREATE INDEX "TeacherLedgerEntry_kind_createdAt_idx" ON "TeacherLedgerEntry"("kind", "createdAt");

-- AddForeignKey
ALTER TABLE "TeacherLedgerEntry" ADD CONSTRAINT "TeacherLedgerEntry_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "TeacherProfile"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherLedgerEntry" ADD CONSTRAINT "TeacherLedgerEntry_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherLedgerEntry" ADD CONSTRAINT "TeacherLedgerEntry_classSessionId_fkey" FOREIGN KEY ("classSessionId") REFERENCES "ClassSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherLedgerEntry" ADD CONSTRAINT "TeacherLedgerEntry_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "Payout"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeacherLedgerEntry" ADD CONSTRAINT "TeacherLedgerEntry_reversesEntryId_fkey" FOREIGN KEY ("reversesEntryId") REFERENCES "TeacherLedgerEntry"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A class can be earned once. Reversals and adjustments reference the same
-- session but are other kinds, so this only stops a second CLASS_EARNING.
CREATE UNIQUE INDEX "TeacherLedgerEntry_one_earning_per_session"
  ON "TeacherLedgerEntry"("classSessionId")
  WHERE "kind" = 'CLASS_EARNING';

-- Every class row splits exactly: what the student paid is what the platform
-- kept plus what the teacher earned. Payout rows move no student money: a
-- payout is negative, and a failed payout returns it as a positive row.
ALTER TABLE "TeacherLedgerEntry" ADD CONSTRAINT "TeacherLedgerEntry_split_check"
  CHECK (
    ("kind" = 'PAYOUT' AND "grossAmount" = 0 AND "commissionAmount" = 0 AND "teacherAmount" <> 0)
    OR ("kind" <> 'PAYOUT' AND "grossAmount" = "commissionAmount" + "teacherAmount")
  );
ALTER TABLE "TeacherLedgerEntry" ADD CONSTRAINT "TeacherLedgerEntry_pct_check"
  CHECK ("commissionPct" BETWEEN 0 AND 100);
ALTER TABLE "TeacherLedgerEntry" ADD CONSTRAINT "TeacherLedgerEntry_earning_positive_check"
  CHECK ("kind" <> 'CLASS_EARNING' OR ("grossAmount" > 0 AND "teacherAmount" >= 0 AND "commissionAmount" >= 0));

-- Financial history is never edited or deleted. A mistake is corrected with a
-- REVERSAL or ADJUSTMENT row.
CREATE OR REPLACE FUNCTION lm_teacher_ledger_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'TeacherLedgerEntry rows are append-only (% rejected)', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "TeacherLedgerEntry_append_only"
  BEFORE UPDATE OR DELETE ON "TeacherLedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION lm_teacher_ledger_append_only();
