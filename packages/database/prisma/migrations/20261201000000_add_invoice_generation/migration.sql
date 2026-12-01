-- Additive migration for automated invoice generation, private storage tracking,
-- sequential financial-year numbering, and email delivery state.
-- Safe for existing Invoice rows: paymentId is nullable (then UNIQUE) and all new
-- columns have defaults or are nullable.

-- CreateEnum
DO $$ BEGIN
  CREATE TYPE "InvoiceEmailStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'FAILED_EMAIL', 'SKIPPED');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- AlterEnum
ALTER TYPE "InvoiceStatus" ADD VALUE IF NOT EXISTS 'PDF_FAILED';

-- CreateTable
CREATE TABLE IF NOT EXISTS "InvoiceSequence" (
  "fiscalYear" TEXT NOT NULL,
  "lastNumber" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "InvoiceSequence_pkey" PRIMARY KEY ("fiscalYear")
);

-- AlterTable: StudentProfile & TeacherProfile optional billingState
ALTER TABLE "StudentProfile" ADD COLUMN IF NOT EXISTS "billingState" TEXT;
ALTER TABLE "TeacherProfile" ADD COLUMN IF NOT EXISTS "billingState" TEXT;

-- AlterTable: Invoice additive columns
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "paymentId" UUID;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "currency" TEXT NOT NULL DEFAULT 'INR';
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "payerName" TEXT;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "payerEmail" TEXT;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "payerRole" "UserRole";
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "payerState" TEXT;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "placeOfSupply" TEXT;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "placeOfSupplySource" TEXT;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "sacCode" TEXT;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "gstRatePct" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "lineItems" JSONB;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "pdfStoragePath" TEXT;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "pdfGeneratedAt" TIMESTAMP(3);
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "emailStatus" "InvoiceEmailStatus" NOT NULL DEFAULT 'PENDING';
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "emailSentAt" TIMESTAMP(3);
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "attempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "lastError" TEXT;

-- CreateIndex (idempotent)
CREATE UNIQUE INDEX IF NOT EXISTS "Invoice_paymentId_key" ON "Invoice"("paymentId");
CREATE INDEX IF NOT EXISTS "Invoice_userId_createdAt_idx" ON "Invoice"("userId", "createdAt");
CREATE INDEX IF NOT EXISTS "Invoice_status_idx" ON "Invoice"("status");
CREATE INDEX IF NOT EXISTS "Invoice_emailStatus_idx" ON "Invoice"("emailStatus");

-- AddForeignKey (idempotent)
DO $$ BEGIN
  ALTER TABLE "Invoice"
    ADD CONSTRAINT "Invoice_paymentId_fkey"
    FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "Invoice"
    ADD CONSTRAINT "Invoice_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
