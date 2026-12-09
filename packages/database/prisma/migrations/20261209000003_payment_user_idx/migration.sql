-- Payment.userId is a foreign key with no index: payment history lookups and
-- every delete/update of a User scan Payment (audit item #23).
--
-- CONCURRENTLY does not lock writes, but cannot run inside a transaction
-- block, so this file holds exactly one statement. If the build fails it
-- leaves an INVALID index behind: check with
--   SELECT indexrelid::regclass, indisvalid FROM pg_index
--   WHERE indexrelid = '"Payment_userId_idx"'::regclass;
-- then run rollback.sql and apply this again.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Payment_userId_idx" ON "Payment" ("userId");
