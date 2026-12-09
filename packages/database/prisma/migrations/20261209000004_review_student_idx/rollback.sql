-- Undo 20261209000004_review_student_idx. Dropping an index loses no data.
-- Run by hand, outside a transaction. Prisma does not run this file.
-- To let `prisma migrate deploy` apply the migration again afterwards:
--   npx prisma migrate resolve --rolled-back 20261209000004_review_student_idx
DROP INDEX CONCURRENTLY IF EXISTS "Review_studentId_idx";
