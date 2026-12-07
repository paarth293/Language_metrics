import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { db } from "@/lib/db";
import { getCoinBalance } from "@repo/database";
import { ledgerCursorWhere, parseLedgerPageQuery, toLedgerPage } from "@/lib/ledger-page";

/**
 * GET /api/teachers/wallet[?limit&before&beforeId]
 *
 * `{ balance, transactions }` as before, now one bounded page, newest first.
 * `hasMore` and `nextCursor` are additive: send `nextCursor.before` and
 * `nextCursor.beforeId` back as `before` and `beforeId` for the next page.
 */
export async function GET(request: Request) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;

  const parsed = parseLedgerPageQuery(new URL(request.url).searchParams);
  if (!parsed.ok) {
    return NextResponse.json({ message: parsed.error }, { status: 400 });
  }
  const { limit, cursor } = parsed.query;

  try {
    const userId = auth.user.sub;

    // `amount` is already signed (credits positive, debits negative), so it is
    // shown as-is; the balance comes from CoinAccount.
    const [balance, rows] = await Promise.all([
      getCoinBalance(userId),
      db.coinTransaction.findMany({
        where: { userId, ...(cursor ? ledgerCursorWhere(cursor) : {}) },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
      }),
    ]);
    const { page, hasMore, nextCursor } = toLedgerPage(rows, limit);

    return NextResponse.json({
      balance: balance.balance,
      transactions: page.map(t => ({
        id: t.id,
        type: t.type,
        amount: t.amount,
        description: t.description,
        createdAt: t.createdAt,
      })),
      hasMore,
      nextCursor,
    }, { status: 200 });

  } catch (err) {
    console.error("GET /api/teachers/wallet error:", err);
    return NextResponse.json({ message: "Internal server error." }, { status: 500 });
  }
}
