-- Interview.teacherId is a foreign key with no index; the ON DELETE CASCADE
-- from TeacherProfile scans the table (audit item #23).
--
-- CONCURRENTLY does not lock writes, but cannot run inside a transaction
-- block, so this file holds exactly one statement. If the build fails it
-- leaves an INVALID index behind: check with
--   SELECT indexrelid::regclass, indisvalid FROM pg_index
--   WHERE indexrelid = '"Interview_teacherId_idx"'::regclass;
-- then run rollback.sql and apply this again.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Interview_teacherId_idx" ON "Interview" ("teacherId");
