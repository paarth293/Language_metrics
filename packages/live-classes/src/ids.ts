/**
 * Booking, class-session and user ids are `@db.Uuid` columns. Handing Prisma a
 * string that is not a UUID does not match nothing: the query engine rejects it
 * (P2023) and the request ends as a 500. A mistyped or tampered URL must be a
 * plain "not found", so ids that come from the path are checked with this first.
 */
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}
