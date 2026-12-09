-- Review.studentId is a foreign key with no index: a student's reviews and
-- every StudentProfile change scan Review (audit item #23).
--
-- CONCURRENTLY does not lock writes, but cannot run inside a transaction
-- block, so this file holds exactly one statement. If the build fails it
-- leaves an INVALID index behind: check with
--   SELECT indexrelid::regclass, indisvalid FROM pg_index
--   WHERE indexrelid = '"Review_studentId_idx"'::regclass;
-- then run rollback.sql and apply this again.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Review_studentId_idx" ON "Review" ("studentId");
