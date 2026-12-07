-- Undo 20261207000000_payout_teacher_created_idx. Dropping an index loses no data.
-- Run by hand, outside a transaction. Prisma does not run this file.
-- To let `prisma migrate deploy` apply the migration again afterwards:
--   npx prisma migrate resolve --rolled-back 20261207000000_payout_teacher_created_idx
DROP INDEX CONCURRENTLY IF EXISTS "Payout_teacherId_createdAt_idx";
