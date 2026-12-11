"use client";

import React from "react";
import { Calendar, ListFilter } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useJsonResource } from "@repo/ui/useResource";
import { Estimate } from "@repo/ui/locale";
import { formatInZone, viewerTimeZone, zoneOffsetMinutes } from "@repo/localization";
import { startOfCalendarDay } from "@/components/schedule/schedule-utils";
import { fetchWithRefresh } from "@/lib/fetch-with-refresh";
import { formatCoinRupees } from "@/lib/format";

type Range = "all" | "today" | "week" | "month" | "prev_month" | "custom";
type View = "all" | "completed" | "upcoming" | "pending" | "available" | "paid";

type HistoryRow = {
  id: string;
  kind: "CLASS_EARNING" | "REVERSAL" | "ADJUSTMENT" | "PAYOUT";
  studentName: string | null;
  classDate: string | null;
  bookingId: string | null;
  transactionRef: string | null;
  paymentDate: string;
  gross: number;
  commissionPct: number;
  commission: number;
  teacher: number;
  paymentStatus: string | null;
  earningStatus: "PENDING" | "AVAILABLE" | "REVERSED" | "ADJUSTED" | "PAYOUT_RESERVED" | "PAID_OUT" | "PAYOUT_VOID" | "PAYOUT_RETURNED";
  refundStatus: "NONE" | "PARTIAL" | "FULL";
};

type UpcomingRow = {
  classSessionId: string;
  bookingId: string;
  studentName: string | null;
  scheduledStart: string;
  status: string;
  gross: number;
  commissionPct: number;
  commission: number;
  teacher: number;
};

type Cursor = { before: string; beforeId: string };

type HistoryReport = {
  period: { gross: number; commission: number; earned: number; paidOut: number; classes: number };
  history: { rows: HistoryRow[]; hasMore: boolean; nextCursor: Cursor | null };
  upcomingClasses: UpcomingRow[];
};

const RANGES: Array<{ value: Range; label: string }> = [
  { value: "all", label: "All time" },
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "prev_month", label: "Previous month" },
  { value: "custom", label: "Custom range" },
];

const VIEWS: Array<{ value: View; label: string }> = [
  { value: "all", label: "Everything" },
  { value: "completed", label: "Completed classes" },
  { value: "upcoming", label: "Upcoming classes" },
  { value: "pending", label: "Pending earnings" },
  { value: "available", label: "Ready for payout" },
  { value: "paid", label: "Paid out" },
];

const EARNING_BADGE: Record<HistoryRow["earningStatus"], { label: string; variant: "warning" | "info" | "success" | "danger" }> = {
  PENDING: { label: "Pending", variant: "warning" },
  AVAILABLE: { label: "Available", variant: "success" },
  REVERSED: { label: "Reversed", variant: "danger" },
  ADJUSTED: { label: "Adjusted", variant: "info" },
  PAYOUT_RESERVED: { label: "Payout in progress", variant: "warning" },
  PAID_OUT: { label: "Paid out", variant: "success" },
  PAYOUT_VOID: { label: "Not completed", variant: "danger" },
  PAYOUT_RETURNED: { label: "Payout returned", variant: "warning" },
};

const PAYMENT_LABEL: Record<string, string> = { SETTLED: "Paid", REFUNDED: "Refunded", HELD: "Held", FAILED: "Needs review" };

const fmtDate = (iso: string | null) =>
  iso ? formatInZone(iso, { day: "numeric", month: "short", year: "numeric" }, "en-IN") : "—";

/** A calendar day (yyyy-mm-dd from a date input) as its start, in the teacher's zone. */
function localDayStart(value: string, addDays = 0): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  return startOfCalendarDay(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + addDays));
}

function Money({ label, value, tone }: { label: string; value: number; tone?: "good" | "muted" }) {
  return (
    <div>
      <div className="text-[10px] font-bold uppercase tracking-wider text-text-subtle">{label}</div>
      <div className={`font-display text-[15px] font-bold tabular-nums ${tone === "good" ? "text-trust" : tone === "muted" ? "text-text-muted" : "text-text"}`}>
        {formatCoinRupees(value)}
      </div>
      <Estimate inrPaise={value * 100} className="text-[11px] text-text-muted" />
    </div>
  );
}

export function EarningsHistoryPanel() {
  const [range, setRange] = React.useState<Range>("all");
  const [view, setView] = React.useState<View>("all");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");

  // Minutes east of UTC, so "today" and "this month" begin where the teacher's day does.
  const tz = React.useMemo(() => zoneOffsetMinutes(viewerTimeZone()), []);

  const customRange = React.useMemo(() => {
    if (range !== "custom") return null;
    const start = localDayStart(from);
    const end = localDayStart(to, 1); // inclusive of the chosen last day
    return start && end && end > start ? { from: start.toISOString(), to: end.toISOString() } : null;
  }, [range, from, to]);

  const baseQuery = React.useMemo(() => {
    const p = new URLSearchParams({ range, view, tz: String(tz) });
    if (customRange) {
      p.set("from", customRange.from);
      p.set("to", customRange.to);
    }
    return p;
  }, [range, view, tz, customRange]);

  // A custom range with no valid dates yet has nothing to ask for.
  const url = range === "custom" && !customRange ? null : `/api/teachers/earnings/history?${baseQuery}`;
  const resource = useJsonResource<HistoryReport>(url, { staleMs: 30_000 });
  const data = resource.data;

  // Older pages belong to the first page they were loaded after; when that
  // refetches they start over rather than leave a gap or a duplicate.
  const [older, setOlder] = React.useState<{ forData: HistoryReport | undefined; rows: HistoryRow[]; next: Cursor | null } | null>(null);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [moreError, setMoreError] = React.useState(false);
  const olderPages = older && older.forData === data ? older : null;
  const next = olderPages ? olderPages.next : (data?.history.nextCursor ?? null);
  const rows = data ? [...data.history.rows, ...(olderPages?.rows ?? [])] : [];

  async function loadMore() {
    if (!data || !next || loadingMore) return;
    setLoadingMore(true);
    setMoreError(false);
    try {
      const p = new URLSearchParams(baseQuery);
      p.set("before", next.before);
      p.set("beforeId", next.beforeId);
      const res = await fetchWithRefresh(`/api/teachers/earnings/history?${p}`, { credentials: "include" });
      if (!res.ok) throw new Error(`history page ${res.status}`);
      const page = (await res.json()) as HistoryReport;
      setOlder((prev) => {
        const kept = prev && prev.forData === data ? prev.rows : [];
        const seen = new Set([...data.history.rows, ...kept].map((r) => r.id));
        return { forData: data, rows: [...kept, ...page.history.rows.filter((r) => !seen.has(r.id))], next: page.history.nextCursor };
      });
    } catch {
      setMoreError(true);
    } finally {
      setLoadingMore(false);
    }
  }

  const selectClass = "h-9 rounded-lg border border-border bg-surface px-3 text-[13px] font-medium text-text";
  const upcoming = view === "upcoming";

  return (
    <Card className="border border-border/50 shadow-sm">
      <CardHeader className="pb-4 border-b border-border/40">
        <CardTitle className="text-[18px] font-display font-bold text-text flex items-center gap-2">
          <ListFilter className="w-5 h-5 text-brand opacity-80" /> Earnings History
        </CardTitle>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-[11px] font-bold uppercase tracking-wider text-text-subtle">
            Period
            <select aria-label="Period" className={`${selectClass} mt-1 block`} value={range} onChange={(e) => setRange(e.target.value as Range)}>
              {RANGES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </label>
          <label className="text-[11px] font-bold uppercase tracking-wider text-text-subtle">
            Show
            <select aria-label="Show" className={`${selectClass} mt-1 block`} value={view} onChange={(e) => setView(e.target.value as View)}>
              {VIEWS.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
            </select>
          </label>
          {range === "custom" && (
            <>
              <label className="text-[11px] font-bold uppercase tracking-wider text-text-subtle">
                From
                <input aria-label="From date" type="date" className={`${selectClass} mt-1 block`} value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label className="text-[11px] font-bold uppercase tracking-wider text-text-subtle">
                To
                <input aria-label="To date" type="date" className={`${selectClass} mt-1 block`} value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
              </label>
            </>
          )}
        </div>
      </CardHeader>

      <CardContent className="p-4">
        {range === "custom" && !customRange ? (
          <p className="py-10 text-center text-[13px] text-text-muted">Choose a start and end date.</p>
        ) : resource.isLoading || !data ? (
          <p className="py-10 text-center text-[13px] text-text-muted">{resource.isLoading ? "Loading earnings…" : "Could not load earnings. Please try again."}</p>
        ) : (
          <>
            {/* Totals for exactly the rows below */}
            <div className="mb-4 grid grid-cols-2 gap-4 rounded-xl border border-border/40 bg-surface-inset/50 p-4 sm:grid-cols-4" data-testid="period-totals">
              <Money label={upcoming ? "Student payments" : "Gross class revenue"} value={data.period.gross} tone="muted" />
              <Money label="Platform commission" value={data.period.commission} tone="muted" />
              <Money label={upcoming ? "You will earn" : view === "paid" ? "Paid out" : "You earned"} value={view === "paid" ? data.period.paidOut : data.period.earned} tone="good" />
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-text-subtle">Classes</div>
                <div className="font-display text-[15px] font-bold tabular-nums text-text">{data.period.classes}</div>
              </div>
            </div>

            {upcoming ? (
              data.upcomingClasses.length === 0 ? (
                <p className="py-10 text-center text-[13px] text-text-muted">No paid upcoming classes in this period.</p>
              ) : (
                <div className="space-y-2">
                  <p className="text-[12px] text-text-muted">Expected earnings from classes students have already paid for. They are not available to withdraw until the class is taught and its hold period ends.</p>
                  {data.upcomingClasses.map((c) => (
                    <div key={c.classSessionId} className="rounded-xl border border-border/40 bg-surface-inset/50 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-bold text-[14px] text-text">{c.studentName ?? "Student"}</div>
                        <Badge variant="info" className="text-[10px] uppercase font-bold tracking-wider py-0.5 px-2">Expected</Badge>
                      </div>
                      <div className="mt-0.5 flex items-center gap-1 text-[12px] text-text-muted"><Calendar className="h-3 w-3" /> {fmtDate(c.scheduledStart)}</div>
                      <div className="mt-3 grid grid-cols-3 gap-3">
                        <Money label="Student paid" value={c.gross} tone="muted" />
                        <Money label={`Commission (${c.commissionPct}%)`} value={c.commission} tone="muted" />
                        <Money label="You earn" value={c.teacher} tone="good" />
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : rows.length === 0 ? (
              <p className="py-10 text-center text-[13px] text-text-muted">No earnings match these filters.</p>
            ) : (
              <div className="space-y-2">
                {rows.map((r) => {
                  const badge = EARNING_BADGE[r.earningStatus];
                  const isPayout = r.kind === "PAYOUT";
                  return (
                    <div key={r.id} className="rounded-xl border border-border/40 bg-surface-inset/50 p-3.5" data-testid="history-row">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate font-bold text-[14px] text-text">
                            {isPayout ? (r.teacher < 0 ? (r.earningStatus === "PAYOUT_RESERVED" ? "Payout being sent" : "Payout") : "Payout returned") : r.kind === "REVERSAL" ? `Reversal — ${r.studentName ?? "class"}` : r.kind === "ADJUSTMENT" ? `Adjustment — ${r.studentName ?? "class"}` : (r.studentName ?? "Class")}
                          </div>
                          <div className="text-[12px] text-text-muted">
                            {isPayout ? `${r.earningStatus === "PAYOUT_RESERVED" ? "Started" : "Recorded"} ${fmtDate(r.paymentDate)}` : `Class ${fmtDate(r.classDate)} · Settled ${fmtDate(r.paymentDate)}`}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={badge.variant} className="text-[10px] uppercase font-bold tracking-wider py-0.5 px-2">{badge.label}</Badge>
                          {r.refundStatus !== "NONE" && (
                            <Badge variant={r.refundStatus === "FULL" ? "danger" : "warning"} className="text-[10px] uppercase font-bold tracking-wider py-0.5 px-2">
                              {r.refundStatus === "FULL" ? "Refunded" : "Partly refunded"}
                            </Badge>
                          )}
                        </div>
                      </div>
                      {!isPayout && (
                        <div className="mt-3 grid grid-cols-3 gap-3">
                          <Money label="Gross" value={r.gross} tone="muted" />
                          <Money label={`Commission (${r.commissionPct}%)`} value={r.commission} tone="muted" />
                          <Money label="You earn" value={r.teacher} tone="good" />
                        </div>
                      )}
                      {isPayout && <div className="mt-2"><Money label={r.teacher > 0 ? "Returned" : r.earningStatus === "PAID_OUT" ? "Paid to you" : r.earningStatus === "PAYOUT_VOID" ? "Not sent" : "Set aside for you"} value={Math.abs(r.teacher)} tone="good" /></div>}
                      <div className="mt-2 break-all text-[11px] text-text-subtle">
                        {r.bookingId && <>Booking {r.bookingId} · </>}
                        {r.transactionRef && <>Transaction {r.transactionRef} · </>}
                        {r.paymentStatus && <>Payment {PAYMENT_LABEL[r.paymentStatus] ?? r.paymentStatus}</>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {!upcoming && next && (
              <div className="pt-4 text-center">
                {moreError && <p className="mb-2 text-[12px] font-medium text-danger" role="alert">Could not load more. Please try again.</p>}
                <Button variant="outline" size="sm" disabled={loadingMore} onClick={() => void loadMore()}>
                  {loadingMore ? "Loading…" : "Show more"}
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
