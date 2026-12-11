"use client";

import React from "react";
import { ChevronDown, ListFilter } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useJsonResource } from "@repo/ui/useResource";
import { Estimate } from "@repo/ui/locale";
import { formatInZone, viewerTimeZone, zoneOffsetMinutes } from "@repo/localization";
import { startOfCalendarDay } from "@/components/schedule/schedule-utils";
import { fetchWithRefresh } from "@/lib/fetch-with-refresh";
import { formatCoinRupees } from "@/lib/format";
import { SelectMenu } from "@repo/ui/SelectMenu";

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

/** Rows shown before the teacher asks for the rest. */
const PREVIEW = 8;

const badgeClass = "px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider";

/** One line per entry; the split and the reference numbers open underneath. */
function Row({
  title,
  subtitle,
  badges,
  amount,
  footnote,
  children,
}: {
  title: string;
  subtitle: string;
  badges: React.ReactNode;
  amount: number;
  footnote?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <details className="group/row">
      <summary className="grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-3 gap-y-1 px-4 py-3 transition-colors hover:bg-surface-inset/60 focus-ring sm:grid-cols-[minmax(0,1fr)_auto_7rem_auto] [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block truncate text-[14px] font-semibold leading-5 text-text">{title}</span>
          <span className="block text-[12px] leading-4 text-text-muted">{subtitle}</span>
        </span>
        <span className="col-start-1 row-start-2 flex flex-wrap gap-1.5 sm:col-start-2 sm:row-start-1 sm:justify-end">{badges}</span>
        <span className="lm-figure col-start-2 row-start-1 text-right text-[15px] font-bold text-text sm:col-start-3">{formatCoinRupees(amount)}</span>
        <ChevronDown className="col-start-3 row-start-1 h-4 w-4 text-text-muted transition-transform group-open/row:rotate-180 sm:col-start-4" aria-hidden="true" />
      </summary>
      <div className="border-t border-border bg-surface-inset/50 px-4 py-3">
        <div className="grid grid-cols-2 gap-3 sm:max-w-sm">{children}</div>
        {footnote && <p className="mt-2 break-all text-[11px] leading-4 text-text-subtle">{footnote}</p>}
      </div>
    </details>
  );
}

export function EarningsHistoryPanel() {
  const [range, setRange] = React.useState<Range>("all");
  const [view, setView] = React.useState<View>("all");
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [expanded, setExpanded] = React.useState(false);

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

  const dateClass = "ml-2 h-11 rounded-lg border border-border-strong bg-surface px-3 text-[13px] font-medium text-text focus-ring";
  const upcoming = view === "upcoming";

  return (
    <Card className="border border-border/50 shadow-sm">
      <CardHeader className="pb-4 border-b border-border/40">
        <CardTitle className="text-[18px] font-display font-bold text-text flex items-center gap-2">
          <ListFilter className="w-5 h-5 text-brand opacity-80" /> Earnings History
        </CardTitle>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <SelectMenu label="Period" value={range} onChange={setRange} options={RANGES} className="w-full sm:w-48" />
          <SelectMenu label="Show" value={view} onChange={setView} options={VIEWS} className="w-full sm:w-52" />
          {range === "custom" && (
            <>
              <label className="text-[11px] font-bold uppercase tracking-wider text-text-subtle">
                From
                <input aria-label="From date" type="date" className={dateClass} value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label className="text-[11px] font-bold uppercase tracking-wider text-text-subtle">
                To
                <input aria-label="To date" type="date" className={dateClass} value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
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
                <>
                  <p className="mb-3 text-[12px] text-text-muted">Expected earnings from classes students have already paid for. They are not available to withdraw until the class is taught and its hold period ends.</p>
                  <ul className="divide-y divide-border rounded-xl border border-border">
                    {data.upcomingClasses.map((c) => (
                      <li key={c.classSessionId}>
                        <Row
                          title={c.studentName ?? "Student"}
                          subtitle={fmtDate(c.scheduledStart)}
                          badges={<Badge variant="info" className={badgeClass}>Expected</Badge>}
                          amount={c.teacher}
                        >
                          <Money label="Student paid" value={c.gross} tone="muted" />
                          <Money label={`Commission (${c.commissionPct}%)`} value={c.commission} tone="muted" />
                        </Row>
                      </li>
                    ))}
                  </ul>
                </>
              )
            ) : rows.length === 0 ? (
              <p className="py-10 text-center text-[13px] text-text-muted">No earnings match these filters.</p>
            ) : (
              <ul className="divide-y divide-border rounded-xl border border-border">
                {(expanded ? rows : rows.slice(0, PREVIEW)).map((r) => {
                  const badge = EARNING_BADGE[r.earningStatus];
                  const isPayout = r.kind === "PAYOUT";
                  const title = isPayout
                    ? r.teacher < 0
                      ? r.earningStatus === "PAYOUT_RESERVED" ? "Payout being sent" : "Payout"
                      : "Payout returned"
                    : r.kind === "REVERSAL"
                      ? `Reversal — ${r.studentName ?? "class"}`
                      : r.kind === "ADJUSTMENT"
                        ? `Adjustment — ${r.studentName ?? "class"}`
                        : (r.studentName ?? "Class");
                  const subtitle = isPayout
                    ? `${r.earningStatus === "PAYOUT_RESERVED" ? "Started" : "Recorded"} ${fmtDate(r.paymentDate)}`
                    : r.classDate
                      ? `Class ${fmtDate(r.classDate)} · Settled ${fmtDate(r.paymentDate)}`
                      : `Settled ${fmtDate(r.paymentDate)}`;
                  const references = [
                    r.bookingId && `Booking ${r.bookingId}`,
                    r.transactionRef && `Transaction ${r.transactionRef}`,
                    r.paymentStatus && `Payment ${PAYMENT_LABEL[r.paymentStatus] ?? r.paymentStatus}`,
                  ].filter(Boolean);
                  return (
                    <li key={r.id} data-testid="history-row">
                      <Row
                        title={title}
                        subtitle={subtitle}
                        badges={
                          <>
                            <Badge variant={badge.variant} className={badgeClass}>{badge.label}</Badge>
                            {r.refundStatus !== "NONE" && (
                              <Badge variant={r.refundStatus === "FULL" ? "danger" : "warning"} className={badgeClass}>
                                {r.refundStatus === "FULL" ? "Refunded" : "Partly refunded"}
                              </Badge>
                            )}
                          </>
                        }
                        amount={isPayout ? Math.abs(r.teacher) : r.teacher}
                        footnote={references.length > 0 ? references.map((text) => <span key={String(text)} className="block">{text}</span>) : null}
                      >
                        {isPayout ? (
                          <p className="col-span-full text-[13px] text-text-muted">
                            {r.teacher > 0 ? "Returned" : r.earningStatus === "PAID_OUT" ? "Paid to you" : r.earningStatus === "PAYOUT_VOID" ? "Not sent" : "Set aside for you"}
                          </p>
                        ) : (
                          <>
                            <Money label="Gross" value={r.gross} tone="muted" />
                            <Money label={`Commission (${r.commissionPct}%)`} value={r.commission} tone="muted" />
                          </>
                        )}
                      </Row>
                    </li>
                  );
                })}
              </ul>
            )}

            {!upcoming && !expanded && rows.length > PREVIEW && (
              <div className="pt-4 text-center">
                <Button variant="outline" size="sm" onClick={() => setExpanded(true)}>
                  Show all {rows.length} entries
                </Button>
              </div>
            )}

            {!upcoming && next && (expanded || rows.length <= PREVIEW) && (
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
