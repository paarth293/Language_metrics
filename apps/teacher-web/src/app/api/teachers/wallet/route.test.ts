import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ requireAuth: vi.fn(), findMany: vi.fn(), getCoinBalance: vi.fn() }));

vi.mock("@/lib/auth", () => ({ requireAuth: mocks.requireAuth }));
vi.mock("@/lib/db", () => ({ db: { coinTransaction: { findMany: mocks.findMany } } }));
vi.mock("@repo/database", () => ({ getCoinBalance: mocks.getCoinBalance }));

import { GET } from "./route";

const TEACHER = "11111111-1111-4111-8111-111111111111";
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (n: number) => ({
  id: id(n),
  userId: TEACHER,
  type: "EARNING",
  amount: n,
  description: `tx ${n}`,
  createdAt: new Date(Date.UTC(2026, 11, 7, 12, 0, 0) - n * 60_000),
});

const get = (qs = "") => GET(new Request(`https://www.languagemetrics.in/api/teachers/wallet${qs}`));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAuth.mockResolvedValue({ user: { sub: TEACHER, role: "TEACHER" } });
  mocks.getCoinBalance.mockResolvedValue({ balance: 4200, heldBalance: 0 });
  mocks.findMany.mockResolvedValue([]);
});

describe("GET /api/teachers/wallet", () => {
  it("passes through an auth failure", async () => {
    const denied = new Response(null, { status: 401 });
    mocks.requireAuth.mockResolvedValue({ error: denied });
    expect(await get()).toBe(denied);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("returns a bounded first page instead of every transaction the account ever had", async () => {
    await get();

    expect(mocks.findMany).toHaveBeenCalledWith({
      where: { userId: TEACHER },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 51,
    });
  });

  it("keeps the existing fields and adds hasMore and a cursor when more rows exist", async () => {
    mocks.findMany.mockResolvedValue(Array.from({ length: 51 }, (_, i) => row(i + 1)));

    const body = await (await get()).json();

    expect(body.balance).toBe(4200);
    expect(body.transactions).toHaveLength(50);
    expect(body.transactions[0]).toEqual({
      id: id(1),
      type: "EARNING",
      amount: 1,
      description: "tx 1",
      createdAt: row(1).createdAt.toISOString(),
    });
    expect(body.hasMore).toBe(true);
    expect(body.nextCursor).toEqual({ before: row(50).createdAt.toISOString(), beforeId: id(50) });
  });

  it("reports no further page when the account fits in one", async () => {
    mocks.findMany.mockResolvedValue([row(1), row(2)]);

    const body = await (await get()).json();

    expect(body.transactions).toHaveLength(2);
    expect(body.hasMore).toBe(false);
    expect(body.nextCursor).toBeNull();
  });

  it("walks to the older page from a cursor, tie-breaking on id", async () => {
    const at = row(50).createdAt;
    await get(`?before=${encodeURIComponent(at.toISOString())}&beforeId=${id(50)}&limit=10`);

    expect(mocks.findMany).toHaveBeenCalledWith({
      where: {
        userId: TEACHER,
        OR: [{ createdAt: { lt: at } }, { createdAt: at, id: { lt: id(50) } }],
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 11,
    });
  });

  it.each([
    ["limit=0"],
    ["limit=101"],
    ["limit=abc"],
    ["before=2026-12-07T00:00:00Z"],
    [`beforeId=${id(1)}`],
    ["before=not-a-date&beforeId=00000000-0000-4000-8000-000000000001"],
    ["before=2026-12-07T00:00:00Z&beforeId=not-a-uuid"],
  ])("rejects bad paging params (%s) with 400 before touching the database", async (qs) => {
    const res = await get(`?${qs}`);
    expect(res.status).toBe(400);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });
});
