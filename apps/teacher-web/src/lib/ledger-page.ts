/**
 * lib/ledger-page.ts — cursor pagination for a user's coin transactions.
 *
 * The teacher wallet used to return every transaction the account ever had,
 * so the response and the query grew with every class taught. Pages are now
 * bounded and addressed by a (createdAt, id) cursor, newest first. ids are
 * random UUIDs, so the id only orders rows created in the same millisecond.
 *
 *   (no params)                      the newest page
 *   ?before=<iso>&beforeId=<uuid>    the page of older rows after that cursor
 *   ?limit=<1..100>                  page size (default 50)
 */

export const LEDGER_PAGE_SIZE = 50;
export const LEDGER_MAX_PAGE_SIZE = 100;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface LedgerCursor {
  createdAt: Date;
  id: string;
}

export type LedgerPageQuery = { limit: number; cursor?: LedgerCursor };

export function parseLedgerPageQuery(
  params: URLSearchParams
): { ok: true; query: LedgerPageQuery } | { ok: false; error: string } {
  const rawLimit = params.get("limit");
  const limit = rawLimit === null ? LEDGER_PAGE_SIZE : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > LEDGER_MAX_PAGE_SIZE) {
    return { ok: false, error: `limit must be an integer from 1 to ${LEDGER_MAX_PAGE_SIZE}.` };
  }

  const before = params.get("before");
  const beforeId = params.get("beforeId");
  if (before === null && beforeId === null) return { ok: true, query: { limit } };
  if (before === null || beforeId === null) {
    return { ok: false, error: "before and beforeId must be sent together." };
  }

  const createdAt = new Date(before);
  if (Number.isNaN(createdAt.getTime())) return { ok: false, error: "before must be an ISO date." };
  if (!UUID.test(beforeId)) return { ok: false, error: "beforeId must be a UUID." };

  return { ok: true, query: { limit, cursor: { createdAt, id: beforeId } } };
}

/** Rows strictly older than the cursor, in (createdAt desc, id desc) order. */
export function ledgerCursorWhere(cursor: LedgerCursor) {
  return {
    OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }],
  };
}

/**
 * Splits the `limit + 1` rows that were fetched into the page and the cursor
 * for the next one. Fetching one extra row is how "is there more" is known
 * without a COUNT.
 */
export function toLedgerPage<T extends { id: string; createdAt: Date }>(rows: T[], limit: number) {
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    page,
    hasMore,
    nextCursor: hasMore && last ? { before: last.createdAt.toISOString(), beforeId: last.id } : null,
  };
}
