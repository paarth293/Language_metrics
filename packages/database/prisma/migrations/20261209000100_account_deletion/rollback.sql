-- Undo 20261209000100_account_deletion. Run by hand. Prisma does not run this file.
-- Dropping the columns loses only the deletion timestamps; erased accounts stay erased.
-- To let `prisma migrate deploy` apply the migration again afterwards:
--   npx prisma migrate resolve --rolled-back 20261209000100_account_deletion
ALTER TABLE "StudentProfile" DROP COLUMN IF EXISTS "deletionRequestedAt";
ALTER TABLE "User" DROP COLUMN IF EXISTS "deletedAt";
