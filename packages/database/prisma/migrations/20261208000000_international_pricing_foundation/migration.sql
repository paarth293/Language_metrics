-- International pricing foundation. ADDITIVE ONLY: new nullable columns, one
-- NOT NULL column with a constant default (Payout.currency = 'INR', matching
-- every existing row), and two new tables. No existing column, row or
-- constraint is altered, dropped or rewritten, so historical INR payments,
-- invoices and coin ledgers are untouched.
--
-- Generated offline with `prisma migrate diff` (no database was contacted);
-- review before `prisma migrate deploy`.

-- AlterTable
ALTER TABLE "StudentProfile" ADD COLUMN     "billingCountry" TEXT;

-- AlterTable
ALTER TABLE "TeacherProfile" ADD COLUMN     "billingCountry" TEXT;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "currencyCode" VARCHAR(3),
ADD COLUMN     "gateway" TEXT,
ADD COLUMN     "gatewayFee" DECIMAL(18,4),
ADD COLUMN     "originalAmount" DECIMAL(18,4),
ADD COLUMN     "settlementAmount" DECIMAL(18,4),
ADD COLUMN     "settlementCurrency" VARCHAR(3);

-- AlterTable
ALTER TABLE "Payout" ADD COLUMN     "currency" VARCHAR(3) NOT NULL DEFAULT 'INR';

-- AlterTable
ALTER TABLE "Invoice" ADD COLUMN     "billingCountry" VARCHAR(2),
ADD COLUMN     "exchangeRate" DECIMAL(20,10),
ADD COLUMN     "taxSnapshot" JSONB,
ADD COLUMN     "taxTreatment" TEXT;

-- AlterTable
ALTER TABLE "RazorpayOrder" ADD COLUMN     "amountMinor" INTEGER,
ADD COLUMN     "gateway" TEXT;

-- CreateTable
CREATE TABLE "ExchangeRate" (
    "id" UUID NOT NULL,
    "base" VARCHAR(3) NOT NULL,
    "quote" VARCHAR(3) NOT NULL,
    "rate" DECIMAL(20,10) NOT NULL,
    "provider" TEXT NOT NULL,
    "asOf" TIMESTAMP(3) NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExchangeRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentPricingSnapshot" (
    "id" UUID NOT NULL,
    "orderId" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "coins" INTEGER NOT NULL,
    "baseCurrency" VARCHAR(3) NOT NULL,
    "baseAmount" DECIMAL(18,4) NOT NULL,
    "currencyCode" VARCHAR(3) NOT NULL,
    "countryCode" VARCHAR(2) NOT NULL,
    "billingState" TEXT,
    "exchangeRateId" UUID,
    "exchangeRate" DECIMAL(20,10) NOT NULL,
    "exchangeRateTimestamp" TIMESTAMP(3) NOT NULL,
    "fxMarkupBps" INTEGER NOT NULL DEFAULT 0,
    "subtotal" DECIMAL(18,4) NOT NULL,
    "taxType" TEXT NOT NULL,
    "taxRate" DECIMAL(7,4) NOT NULL,
    "taxAmount" DECIMAL(18,4) NOT NULL,
    "totalAmount" DECIMAL(18,4) NOT NULL,
    "gateway" TEXT NOT NULL,
    "taxCalculationSnapshot" JSONB NOT NULL,
    "snapshotHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentPricingSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExchangeRate_base_quote_fetchedAt_idx" ON "ExchangeRate"("base", "quote", "fetchedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentPricingSnapshot_orderId_key" ON "PaymentPricingSnapshot"("orderId");

-- CreateIndex
CREATE INDEX "PaymentPricingSnapshot_userId_createdAt_idx" ON "PaymentPricingSnapshot"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "PaymentPricingSnapshot_currencyCode_createdAt_idx" ON "PaymentPricingSnapshot"("currencyCode", "createdAt");

-- CreateIndex
CREATE INDEX "PaymentPricingSnapshot_exchangeRateId_idx" ON "PaymentPricingSnapshot"("exchangeRateId");

-- AddForeignKey
ALTER TABLE "PaymentPricingSnapshot" ADD CONSTRAINT "PaymentPricingSnapshot_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "RazorpayOrder"("orderId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentPricingSnapshot" ADD CONSTRAINT "PaymentPricingSnapshot_exchangeRateId_fkey" FOREIGN KEY ("exchangeRateId") REFERENCES "ExchangeRate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Append-only: exchange rates and pricing snapshots are audit records. A
-- historical payment must always point at the exact rate and breakdown it was
-- charged with, so neither table may be updated or deleted.
CREATE OR REPLACE FUNCTION lm_reject_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% rows are append-only (% rejected)', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ExchangeRate_append_only"
  BEFORE UPDATE OR DELETE ON "ExchangeRate"
  FOR EACH ROW EXECUTE FUNCTION lm_reject_mutation();

CREATE TRIGGER "PaymentPricingSnapshot_append_only"
  BEFORE UPDATE OR DELETE ON "PaymentPricingSnapshot"
  FOR EACH ROW EXECUTE FUNCTION lm_reject_mutation();

-- Value sanity (new rows only; nothing existing can violate these).
ALTER TABLE "ExchangeRate" ADD CONSTRAINT "ExchangeRate_rate_positive" CHECK ("rate" > 0);
ALTER TABLE "PaymentPricingSnapshot" ADD CONSTRAINT "PaymentPricingSnapshot_amounts_check"
  CHECK ("coins" > 0 AND "baseAmount" > 0 AND "totalAmount" >= 0 AND "taxAmount" >= 0 AND "exchangeRate" > 0);
