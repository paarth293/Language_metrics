-- Account deletion that actually deletes (audit item #13).
--
-- request-deletion used to set StudentProfile.status = SUSPENDED and tell the
-- student their data "will be removed within 30 days", but nothing removed it,
-- and a deletion request could not be told apart from an admin suspension.
--
--   StudentProfile."deletionRequestedAt"  when the student asked; the nightly
--                                         erase-accounts job erases the account
--                                         30 days later.
--   User."deletedAt"                      when the account was erased.
--
-- Both columns are nullable with no default, so Postgres adds them without
-- rewriting or locking the tables for more than an instant.
ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "StudentProfile" ADD COLUMN "deletionRequestedAt" TIMESTAMP(3);
