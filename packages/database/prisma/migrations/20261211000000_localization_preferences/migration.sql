-- Display preferences for time zone and currency. Additive only: no column is
-- changed or dropped, and no booking instant, price, coin or payout value is
-- touched.

-- AlterTable
ALTER TABLE "StudentProfile"
  ADD COLUMN "currencyIsChosen" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "timeZone" TEXT,
  ADD COLUMN "timeZoneIsManual" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "TeacherProfile"
  ADD COLUMN "timeZoneIsManual" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "displayCurrency" TEXT;

-- INR is the column default, so any other value was picked by the student.
UPDATE "StudentProfile" SET "currencyIsChosen" = true WHERE "preferredCurrency" <> 'INR';
