-- Undo 20261209000007_device_token_user_idx. Dropping an index loses no data.
-- Run by hand, outside a transaction. Prisma does not run this file.
-- To let `prisma migrate deploy` apply the migration again afterwards:
--   npx prisma migrate resolve --rolled-back 20261209000007_device_token_user_idx
DROP INDEX CONCURRENTLY IF EXISTS "DeviceToken_userId_idx";
