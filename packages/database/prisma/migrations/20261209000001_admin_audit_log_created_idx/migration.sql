-- The admin audit-log page lists entries newest first. AdminAuditLog had no
-- index at all, so every page view sorts the whole table (audit item #23).
--
-- CONCURRENTLY does not lock writes, but cannot run inside a transaction
-- block, so this file holds exactly one statement. If the build fails it
-- leaves an INVALID index behind: check with
--   SELECT indexrelid::regclass, indisvalid FROM pg_index
--   WHERE indexrelid = '"AdminAuditLog_created_at_idx"'::regclass;
-- then run rollback.sql and apply this again.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AdminAuditLog_created_at_idx" ON "AdminAuditLog" ("created_at" DESC);
