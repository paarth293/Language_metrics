"use client";

import React from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Clock,
  AlertCircle,
  TrendingUp,
  Banknote,
  Calendar,
  Coins,
  CheckCircle2,
  Download,
  FileText,
  XCircle,
  Landmark,
  Percent,
  PieChart,
} from "lucide-react";
import { PLATFORM_COMMISSION_PCT } from "@repo/api-contracts";
import { formatInZone, viewerTimeZone, zoneOffsetMinutes } from "@repo/localization";
import { CurrencySelect, Estimate, RatesNote } from "@repo/ui/locale";
import { Disclosure } from "@repo/ui/Disclosure";
import { Card, CardContent, CardHeader } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/PageHeader";
import { Tabs, tabId, tabPanelId } from "@/components/ui/Tabs";
import { Skeleton, SkeletonCard } from "@/components/ui/Skeleton";
import { useJsonResource } from "@repo/ui/useResource";
import { useStickyState } from "@repo/ui/useStickyState";
import { StaleDataNotice } from "@repo/ui/StaleDataNotice";
import { fetchWithRefresh } from "@/lib/fetch-with-refresh";
import { formatCoinRupees, formatCoins, formatRupeesExact } from "@/lib/format";
import { EarningsHistoryPanel } from "@/components/earnings/EarningsHistoryPanel";
import { PaymentDetailsPanel } from "@/components/earnings/PaymentDetailsPanel";

type EarningsData = {
  summary: {
    totalEarnings: number;
    totalCommission: number;
    totalStudentPayments: number;
    totalClasses: number;
    thisMonth: { earnings: number; classes: number };
    thisWeek: { earnings: number; classes: number };
    today: { earnings: number; classes: number };
  };
  /** Ledger balances. Optional so an older cached response still renders. */
  balances?: {
    totalEarned: number;
    pending: number;
    available: number;
    paidOut: number;
    overpaid: number;
    upcoming: { classes: number; gross: number; commission: number; teacher: number };
  };
  /** Money an admin confirmed as paid, and money reserved for a payout that is not confirmed yet. */
  payoutTotals?: { received: number; pending: number };
  payouts: Array<{
    id: string;
    reference?: string | null;
    amount: number;
    status: string;
    method?: string | null;
    destination?: string | null;
    utr?: string | null;
    paidAt?: string | null;
    receiptAvailable?: boolean;
    failureReason?: string | null;
    createdAt: string;
  }>;
  transactions: Array<{
    id: string;
    type: string;
    amount: number;
    description: string | null;
    createdAt: string;
  }>;
};

type WalletTransaction = {
  id: string;
  type: string;
  amount: number;
  description: string | null;
  createdAt: string;
};

type WalletCursor = { before: string; beforeId: string };

type WalletData = {
  balance: number;
  transactions: WalletTransaction[];
  /** The wallet endpoint returns one page; these say whether older rows exist. */
  hasMore?: boolean;
  nextCursor?: WalletCursor | null;
};

type TeacherInvoiceItem = {
  id: string;
  invoiceNumber: string;
  totalAmount: number;
  status: string;
  emailStatus: string;
  description: string;
  createdAt: string;
};

// Earnings, commission and payouts are stored in coins (1 coin = ₹1), not paise.
const formatCurrency = formatCoinRupees;

/** The same figure in the teacher's currency, as an estimate. Payouts are made in INR. */
const Converted = ({ coins, className }: { coins: number; className?: string }) => <Estimate inrPaise={coins * 100} className={className} />;

const PAYOUT_STATUS: Record<string, { label: string; icon: typeof Clock; tone: "pending" | "info" | "success" | "danger"; box: string }> = {
  PENDING: { label: "Pending", icon: Clock, tone: "pending", box: "bg-[var(--status-pending-bg)] text-[var(--status-pending-fg)]" },
  PROCESSING: { label: "Processing", icon: Clock, tone: "info", box: "bg-[var(--status-info-bg)] text-[var(--status-info-fg)]" },
  PAID: { label: "Paid", icon: CheckCircle2, tone: "success", box: "bg-[var(--status-success-bg)] text-[var(--status-success-fg)]" },
  FAILED: { label: "Failed", icon: XCircle, tone: "danger", box: "bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]" },
  CANCELLED: { label: "Cancelled", icon: XCircle, tone: "danger", box: "bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]" },
};

/** Long lists open with this many rows; the rest are one click away. */
const LIST_PREVIEW = 5;

function ShowAll({ open, total, noun, onToggle }: { open: boolean; total: number; noun: string; onToggle: () => void }) {
  return (
    <div className="pt-3 text-center">
      <Button variant="ghost" size="sm" aria-expanded={open} onClick={onToggle}>
        {open ? "Show fewer" : `Show all ${total} ${noun}`}
      </Button>
    </div>
  );
}

export default function TeacherEarnings() {
  const [allPayouts, setAllPayouts] = React.useState(false);
  const [allInvoices, setAllInvoices] = React.useState(false);
  const [activeTab, setActiveTab] = useStickyState<"earnings" | "wallet" | "payment">(
    "teacher/earnings:tab",
    "earnings"
  );

  // Two independent keys rather than one combined fetch: the wallet can fail
  // or refresh on its own without taking the earnings panels down with it.
  // Minutes east of UTC, so today / this week / this month begin at the teacher's midnight.
  const tz = React.useMemo(() => zoneOffsetMinutes(viewerTimeZone()), []);
  const earningsResource = useJsonResource<EarningsData>(`/api/teachers/earnings?tz=${tz}`, { staleMs: 30_000 });
  // The wallet and invoices are shown only on the Coin Wallet tab, and the
  // database answers one query at a time, so requesting them on mount made the
  // default tab wait behind two responses it never displays. They load when the
  // tab opens (and stay cached after that).
  const walletTab = activeTab === "wallet";
  const walletResource = useJsonResource<WalletData>("/api/teachers/wallet", { staleMs: 30_000, enabled: walletTab });
  const invoicesResource = useJsonResource<{ invoices: TeacherInvoiceItem[] }>("/api/invoices", { staleMs: 30_000, enabled: walletTab });
  const earnings = earningsResource.data;
  const wallet = walletResource.data;
  const invoices = invoicesResource.data?.invoices ?? [];

  // Older pages of the ledger, loaded on request. They belong to the page of
  // wallet data they were loaded after: when that refetches, the newest page
  // can shift across the boundary, so they start over rather than leave a gap
  // or a duplicate.
  const [olderState, setOlderState] = React.useState<{
    forData: WalletData | undefined;
    items: WalletTransaction[];
    next: WalletCursor | null;
  } | null>(null);
  const [olderLoading, setOlderLoading] = React.useState(false);
  const [olderError, setOlderError] = React.useState(false);
  const olderPages = olderState && olderState.forData === wallet ? olderState : null;
  const nextCursor = olderPages ? olderPages.next : (wallet?.nextCursor ?? null);
  const transactions = wallet ? [...wallet.transactions, ...(olderPages?.items ?? [])] : [];

  async function loadOlderTransactions() {
    if (!wallet || !nextCursor || olderLoading) return;
    setOlderLoading(true);
    setOlderError(false);
    try {
      const qs = new URLSearchParams({ before: nextCursor.before, beforeId: nextCursor.beforeId });
      const res = await fetchWithRefresh(`/api/teachers/wallet?${qs}`, { credentials: "include" });
      if (!res.ok) throw new Error(`wallet page ${res.status}`);
      const data = (await res.json()) as WalletData;
      setOlderState((prev) => {
        const kept = prev && prev.forData === wallet ? prev.items : [];
        const seen = new Set([...wallet.transactions, ...kept].map((t) => t.id));
        return {
          forData: wallet,
          items: [...kept, ...data.transactions.filter((t) => !seen.has(t.id))],
          next: data.nextCursor ?? null,
        };
      });
    } catch {
      setOlderError(true);
    } finally {
      setOlderLoading(false);
    }
  }

  const [downloadingInvoiceId, setDownloadingInvoiceId] = React.useState<string | null>(null);
  const [invoiceDownloadError, setInvoiceDownloadError] = React.useState<string | null>(null);
  const isStale = earningsResource.isStale || (walletTab && walletResource.isStale);
  const retry = () => {
    void earningsResource.refetch();
    void walletResource.refetch();
    void invoicesResource.refetch();
  };

  const [downloadingReceiptId, setDownloadingReceiptId] = React.useState<string | null>(null);
  const [receiptError, setReceiptError] = React.useState<string | null>(null);

  async function handleDownloadReceipt(payoutId: string, reference: string | null | undefined) {
    setDownloadingReceiptId(payoutId);
    setReceiptError(null);
    try {
      const res = await fetchWithRefresh(`/api/teachers/payouts/${encodeURIComponent(payoutId)}/receipt`);
      if (!res.ok) {
        setReceiptError("Could not download the receipt right now. Please try again.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `payout-receipt-${(reference ?? payoutId).replaceAll("/", "-")}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5_000);
    } catch {
      setReceiptError("Could not download the receipt right now. Please try again.");
    } finally {
      setDownloadingReceiptId(null);
    }
  }

  async function handleDownloadInvoice(inv: TeacherInvoiceItem) {
    setDownloadingInvoiceId(inv.id);
    setInvoiceDownloadError(null);
    try {
      const res = await fetchWithRefresh(`/api/invoices/${encodeURIComponent(inv.id)}/download`);
      if (!res.ok) {
        setInvoiceDownloadError("Could not download invoice PDF right now.");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `invoice-${inv.invoiceNumber.replaceAll("/", "-")}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5_000);
    } catch {
      setInvoiceDownloadError("Could not download invoice PDF right now.");
    } finally {
      setDownloadingInvoiceId(null);
    }
  }

  // A skeleton only on a first visit with nothing cached.
  if (earningsResource.isLoading) {
    return (
      <div className="flex flex-col gap-6 pb-16" aria-busy="true" aria-label="Loading earnings">
        <div>
          <Skeleton className="h-8 w-56" />
          <Skeleton className="mt-3 h-5 w-72" />
        </div>
        <Skeleton className="h-11 w-72" />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <SkeletonCard className="h-[210px] md:col-span-2" />
          <SkeletonCard className="h-[210px]" />
        </div>
        <SkeletonCard className="h-[260px]" />
      </div>
    );
  }

  if (!earnings) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <Card className="w-full max-w-md">
          <CardContent className="p-8 text-center">
            <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl border border-[var(--status-danger-edge)] bg-[var(--status-danger-bg)]">
              <AlertCircle className="h-7 w-7 text-alert" aria-hidden="true" />
            </div>
            <h2 className="mb-2 text-[20px] font-bold leading-tight text-text">Unable to load earnings</h2>
            <p className="text-[14px] text-text-muted">Check your connection and try again.</p>
            <Button variant="primary" className="mt-5" onClick={retry}>Try again</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { summary, payouts, balances } = earnings;

  return (
    <div className="space-y-6 pb-16 h-full flex flex-col">
      {isStale && <StaleDataNotice onRetry={retry} updatedAt={earningsResource.updatedAt} />}

      <PageHeader title="Earnings & Wallet" description="Track your income, payouts and payment details" />

      <div className="space-y-1">
        <CurrencySelect label="Also show amounts in" />
        <RatesNote settles="You earn and are paid in INR." />
      </div>

      <Tabs
        label="Earnings sections"
        idPrefix="earnings"
        variant="underline"
        value={activeTab}
        onChange={setActiveTab}
        items={[
          { value: "earnings", label: "Earnings", icon: Banknote },
          { value: "payment", label: "Payment details", icon: Landmark },
          { value: "wallet", label: "Coin Wallet", icon: Coins },
        ]}
      />

      {/* ── CONTENT ────────────────────────────────── */}
      {activeTab === "earnings" ? (
        <div className="space-y-6" role="tabpanel" id={tabPanelId("earnings", "earnings")} aria-labelledby={tabId("earnings", "earnings")}>
          {/* Earnings Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Total Earnings */}
            <Card className="border-gold/30 bg-navy text-cream shadow-level-2 md:col-span-2">
              <CardContent className="p-6">
                <div className="mb-3 flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.12em] text-cream/80">
                  <Banknote className="h-4 w-4 text-gold" aria-hidden="true" /> Lifetime earnings
                </div>
                <div className="lm-figure mb-1 text-[40px] font-bold leading-none sm:text-[48px]">
                  {formatCurrency(summary.totalEarnings)}
                </div>
                <Converted coins={summary.totalEarnings} className="mb-1 text-[16px] text-cream" />
                <div className="text-[13px] font-medium text-cream/80">
                  {summary.totalClasses} classes
                </div>
                <dl className="mt-6 grid grid-cols-3 gap-4 border-t border-cream/25 pt-5">
                  {[
                    { label: "Today", ...summary.today },
                    { label: "Week", ...summary.thisWeek },
                    { label: "Month", ...summary.thisMonth },
                  ].map((p) => (
                    <div key={p.label}>
                      <dd className="lm-figure text-[16px] font-bold">
                        {formatCurrency(p.earnings)}
                        <Converted coins={p.earnings} />
                      </dd>
                      <dt className="mt-0.5 text-[12px] font-semibold text-cream/75">
                        {p.label} ({p.classes})
                      </dt>
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>

            {/* What can actually be withdrawn: released earnings minus payouts */}
            <Card className="border-[var(--status-success-edge)] bg-[var(--status-success-bg)]">
              <CardContent className="flex h-full flex-col justify-center p-5 text-center">
                <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-surface text-[var(--status-success-fg)] ring-1 ring-[var(--status-success-edge)]">
                  <TrendingUp className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="mb-1 text-[12px] font-bold uppercase tracking-[0.1em] text-[var(--status-success-fg)]">Available for payout</div>
                <div className="lm-figure text-[28px] font-bold leading-tight text-text">{formatCurrency(balances?.available ?? 0)}</div>
                <Converted coins={balances?.available ?? 0} className="text-text-muted" />
                <div className="mx-auto mt-2 rounded-md border border-border bg-surface px-2 py-1 text-[12px] font-medium text-text-muted">
                  After the {PLATFORM_COMMISSION_PCT}% platform fee
                </div>
              </CardContent>
            </Card>
          </div>

          {/* What was received, what is on its way, and what the platform kept */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Card>
              <CardContent className="p-5">
                <div className="mb-1 flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.1em] text-text-muted">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Total amount received
                </div>
                <div className="lm-figure text-[24px] font-bold text-text">{formatCurrency(earnings.payoutTotals?.received ?? 0)}</div>
                <Converted coins={earnings.payoutTotals?.received ?? 0} className="text-text-muted" />
                <p className="text-[12px] text-text-muted mt-1">Paid to you and confirmed by our team.</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <div className="mb-1 flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.1em] text-text-muted">
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" /> Pending payout
                </div>
                <div className="lm-figure text-[24px] font-bold text-text">{formatCurrency(earnings.payoutTotals?.pending ?? 0)}</div>
                <Converted coins={earnings.payoutTotals?.pending ?? 0} className="text-text-muted" />
                <p className="text-[12px] text-text-muted mt-1">Set aside for a payout that is being sent.</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <div className="mb-1 flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.1em] text-text-muted">
                  <Percent className="h-3.5 w-3.5" aria-hidden="true" /> Total platform commission
                </div>
                <div className="lm-figure text-[24px] font-bold text-text">{formatCurrency(summary.totalCommission)}</div>
                <Converted coins={summary.totalCommission} className="text-text-muted" />
                <p className="text-[12px] text-text-muted mt-1">{PLATFORM_COMMISSION_PCT}% of {formatCurrency(summary.totalStudentPayments)} paid by students.</p>
              </CardContent>
            </Card>
          </div>

          {/* How the lifetime figure splits, plus what is still to come */}
          {balances && (
            <Disclosure
              title="Where your earnings are"
              meta="Paid out, on its way, available and still to be earned"
              icon={PieChart}
            >
              <dl className="grid grid-cols-1 gap-x-10 gap-y-2 text-[14px] sm:grid-cols-2">
                <div className="flex justify-between gap-3"><dt className="text-text-muted">Paid out</dt><dd className="lm-figure text-right font-semibold text-text">{formatCurrency(earnings.payoutTotals?.received ?? balances.paidOut)}<Converted coins={earnings.payoutTotals?.received ?? balances.paidOut} className="text-text-muted" /></dd></div>
                <div className="flex justify-between gap-3"><dt className="text-text-muted">On its way (pending payout)</dt><dd className="lm-figure text-right font-semibold text-text">{formatCurrency(earnings.payoutTotals?.pending ?? 0)}<Converted coins={earnings.payoutTotals?.pending ?? 0} className="text-text-muted" /></dd></div>
                <div className="flex justify-between gap-3"><dt className="text-text-muted">Available for payout</dt><dd className="lm-figure text-right font-semibold text-text">{formatCurrency(balances.available)}<Converted coins={balances.available} className="text-text-muted" /></dd></div>
                <div className="flex justify-between gap-3"><dt className="text-text-muted">Pending earnings</dt><dd className="lm-figure text-right font-semibold text-text">{formatCurrency(balances.pending)}<Converted coins={balances.pending} className="text-text-muted" /></dd></div>
              </dl>
              <div className="mt-4 border-t border-border pt-3">
                <div className="text-[12px] font-bold uppercase tracking-[0.1em] text-text-muted">Upcoming class earnings</div>
                <div className="lm-figure text-[20px] font-bold text-text">{formatCurrency(balances.upcoming.teacher)}</div>
                <Converted coins={balances.upcoming.teacher} className="text-text-muted" />
                <p className="mt-0.5 text-[12px] text-text-muted">
                  Expected from {balances.upcoming.classes} paid {balances.upcoming.classes === 1 ? "class" : "classes"}. Not earned until taught.
                </p>
              </div>
            </Disclosure>
          )}

          <EarningsHistoryPanel />

          {/* Payout History */}
          <Card>
            <CardHeader className="border-b border-border pb-4">
              <h2 className="flex items-center gap-2 text-[18px] font-bold leading-none text-text">
                <Calendar className="h-5 w-5 text-brand" aria-hidden="true" /> Payout history
              </h2>
            </CardHeader>
            <CardContent className="p-4">
              {payouts.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center text-center">
                  <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl border border-border bg-surface-inset">
                    <Banknote className="h-7 w-7 text-text-muted" aria-hidden="true" />
                  </div>
                  <h3 className="mb-2 text-[18px] font-bold text-text">No payouts yet</h3>
                  <p className="text-[14px] text-text-muted">Payouts are made by our team, usually at the end of the month. Add your bank or UPI details under Payment details so we can pay you.</p>
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {receiptError ? <p role="alert" className="rounded-md border border-[var(--status-danger-edge)] bg-[var(--status-danger-bg)] p-3 text-[13px] font-medium text-[var(--status-danger-fg)]">{receiptError}</p> : null}
                  {(allPayouts ? payouts : payouts.slice(0, LIST_PREVIEW)).map((payout) => {
                    const st = PAYOUT_STATUS[payout.status] || PAYOUT_STATUS.PENDING;
                    const when = payout.status === "PAID" && payout.paidAt ? payout.paidAt : payout.createdAt;
                    return (
                      <div key={payout.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3 first:pt-0 last:pb-0">
                        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${st.box}`}>
                          <st.icon className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1 basis-48">
                          <div className="lm-figure mb-0.5 truncate text-[16px] font-bold text-text">
                            {formatCurrency(payout.amount)}
                          </div>
                          <Converted coins={payout.amount} className="text-text-muted" />
                          <div className="text-[12px] text-text-muted font-medium">
                            {payout.reference ? <span className="lm-figure">{payout.reference}</span> : null}
                            {payout.reference && payout.method ? " · " : null}
                            {payout.method}
                            {payout.destination ? ` · ${payout.destination}` : ""}
                          </div>
                          {payout.utr ? <div className="text-[12px] text-text-muted">Reference (UTR): <span className="lm-figure font-medium text-text">{payout.utr}</span></div> : null}
                          {payout.failureReason ? <div className="text-[12px] text-[var(--status-danger-fg)]">{payout.failureReason}</div> : null}
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <span className="lm-status" data-tone={st.tone}>
                            {st.label}
                          </span>
                          <div className="text-[12px] font-medium text-text-muted">
                            {formatInZone(when, { day: "numeric", month: "short", year: "numeric" }, "en-IN")}
                          </div>
                        </div>
                        {payout.receiptAvailable ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => void handleDownloadReceipt(payout.id, payout.reference)}
                            disabled={downloadingReceiptId === payout.id}
                            aria-label={`Download receipt for payout of ${formatCurrency(payout.amount)}`}
                          >
                            <Download className="mr-1.5 h-4 w-4" aria-hidden="true" />
                            {downloadingReceiptId === payout.id ? "Preparing…" : "Receipt"}
                          </Button>
                        ) : null}
                      </div>
                    );
                  })}
                  {payouts.length > LIST_PREVIEW && (
                    <ShowAll open={allPayouts} total={payouts.length} noun="payouts" onToggle={() => setAllPayouts((v) => !v)} />
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      ) : activeTab === "payment" ? (
        <div role="tabpanel" id={tabPanelId("earnings", "payment")} aria-labelledby={tabId("earnings", "payment")}>
          <PaymentDetailsPanel />
        </div>
      ) : (
        <div className="space-y-6" role="tabpanel" id={tabPanelId("earnings", "wallet")} aria-labelledby={tabId("earnings", "wallet")}>
          {/* Coin Wallet */}
          {!wallet && walletResource.isLoading && (
            <div className="space-y-6" aria-busy="true" aria-label="Loading wallet">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <SkeletonCard className="h-[150px]" />
                <SkeletonCard className="h-[150px] md:col-span-2" />
              </div>
              <SkeletonCard className="h-[220px]" />
            </div>
          )}
          {!wallet && !walletResource.isLoading && (
            <Card>
              <CardContent className="flex flex-col items-center py-12 text-center">
                <AlertCircle className="mb-3 h-8 w-8 text-alert" aria-hidden="true" />
                <p className="text-[15px] font-semibold text-text">We couldn&apos;t load your wallet</p>
                <p className="mb-5 mt-1 text-[13px] text-text-muted">Check your connection and try again.</p>
                <Button variant="outline" onClick={() => void walletResource.refetch()}>Try again</Button>
              </CardContent>
            </Card>
          )}
          {wallet && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Balance */}
                <Card className="border-gold/30 bg-navy text-cream shadow-level-2">
                  <CardContent className="p-6">
                    <div className="mb-3 flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.12em] text-cream/80">
                      <Coins className="h-4 w-4 text-gold" aria-hidden="true" /> Coin balance
                    </div>
                    <div className="mb-2 flex items-baseline gap-2">
                      <span className="lm-figure text-[40px] font-bold leading-none sm:text-[48px]">
                        {formatCoins(wallet.balance)}
                      </span>
                      <Coins className="h-5 w-5 text-gold" aria-hidden="true" />
                    </div>
                    <div className="text-[13px] font-medium text-cream/80">Available coins for demos</div>
                    <div className="mt-1 text-[13px] text-cream/80">Worth ₹{formatCoins(wallet.balance)}</div>
                    <Converted coins={wallet.balance} className="text-cream" />
                  </CardContent>
                </Card>

                {/* How Coins Work */}
                <Disclosure title="How coins work" meta="What coins are for, and how class payments reach you" icon={AlertCircle} className="self-start md:col-span-2">
                  <div className="space-y-3 text-[13px] text-text-muted">
                    <p className="font-medium text-text">Coins are used on the platform for:</p>
                    <ul className="space-y-2">
                      <li className="flex items-start gap-2">
                        <div className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-gold-strong" aria-hidden="true" />
                        <span><strong className="text-text">Demo Classes</strong> — Students use coins to book trial slots with you.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <div className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-gold-strong" aria-hidden="true" />
                        <span><strong className="text-text">Student Outreach</strong> — You can use coins to message prospective students.</span>
                      </li>
                    </ul>
                    <p className="rounded-lg border border-border bg-surface-inset px-3 py-2 text-[12px] font-medium">
                      Standard class payments are processed in fiat currency via bank transfer.
                    </p>
                  </div>
                </Disclosure>
              </div>

              {/* Transactions */}
              <Card>
                <CardHeader className="border-b border-border pb-4">
                  <h2 className="flex items-center gap-2 text-[18px] font-bold leading-none text-text">
                    <Clock className="h-5 w-5 text-brand" aria-hidden="true" /> Coin transactions
                  </h2>
                </CardHeader>
                <CardContent className="p-4">
                  {transactions.length === 0 ? (
                    <div className="py-16 flex flex-col items-center justify-center text-center">
                      <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-xl border border-border bg-surface-inset">
                        <Coins className="h-7 w-7 text-text-muted" aria-hidden="true" />
                      </div>
                      <h3 className="text-[18px] font-bold text-text mb-2">No transactions yet</h3>
                      <p className="text-[14px] text-text-muted">Coin activity will appear here.</p>
                    </div>
                  ) : (
                    <div className="divide-y divide-border">
                      {transactions.map((tx) => {
                        const isPositive = tx.amount > 0;
                        return (
                          <div key={tx.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                            <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${isPositive ? "bg-[var(--status-success-bg)] text-[var(--status-success-fg)]" : "bg-surface text-text-muted ring-1 ring-border"}`}>
                              {isPositive ? <ArrowDownRight className="h-5 w-5" aria-hidden="true" /> : <ArrowUpRight className="h-5 w-5" aria-hidden="true" />}
                            </div>
                            
                            <div className="flex-1 min-w-0">
                              <div className="font-bold text-[14px] text-text mb-0.5 truncate">
                                {tx.description || tx.type}
                              </div>
                              <div className="text-[12px] text-text-muted font-medium">
                                {formatInZone(tx.createdAt, { month: "short", day: "numeric", year: "numeric" }, "en-IN")} at{" "}
                                {formatInZone(tx.createdAt, { hour: "2-digit", minute: "2-digit" }, "en-IN")}
                              </div>
                            </div>
                            
                            <div className="text-right">
                              <div className={`lm-figure flex items-center justify-end gap-1 text-[16px] font-bold ${isPositive ? "text-[var(--status-success-fg)]" : "text-text"}`}>
                                {formatCoins(tx.amount, { signed: true })}
                                <Coins className="h-3.5 w-3.5" aria-hidden="true" />
                              </div>
                              <div className="text-[12px] text-text-muted">₹{formatCoins(Math.abs(tx.amount))}</div>
                              <Converted coins={Math.abs(tx.amount)} className="text-text-muted" />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {nextCursor && (
                    <div className="pt-4 text-center">
                      {olderError && (
                        <p className="mb-2 text-[13px] font-medium text-[var(--status-danger-fg)]" role="alert">
                          Could not load older transactions. Please try again.
                        </p>
                      )}
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={olderLoading}
                        onClick={() => void loadOlderTransactions()}
                      >
                        {olderLoading ? "Loading…" : "Show older transactions"}
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Invoices & Receipts */}
              <Card>
                <CardHeader className="border-b border-border pb-4">
                  <h2 className="flex items-center gap-2 text-[18px] font-bold leading-none text-text">
                    <FileText className="h-5 w-5 text-brand" aria-hidden="true" /> Invoices &amp; receipts
                  </h2>
                </CardHeader>
                <CardContent className="p-4">
                  {invoiceDownloadError && (
                    <div className="mb-3 rounded-lg border border-[var(--status-danger-edge)] bg-[var(--status-danger-bg)] px-3 py-2 text-[13px] font-medium text-[var(--status-danger-fg)]" role="alert">
                      {invoiceDownloadError}
                    </div>
                  )}
                  {invoices.length === 0 ? (
                    <p className="py-8 text-center text-[13px] text-text-muted">
                      No invoices yet. Invoices are automatically emailed and listed here when you complete a payment.
                    </p>
                  ) : (
                    <div className="divide-y divide-border">
                      {(allInvoices ? invoices : invoices.slice(0, LIST_PREVIEW)).map((inv) => (
                        <div key={inv.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-[14px] text-text truncate">
                              {inv.invoiceNumber} · {inv.description}
                            </div>
                            <div className="text-[12px] text-text-muted font-medium">
                              {new Date(inv.createdAt).toLocaleDateString("en-IN", { month: "short", day: "numeric", year: "numeric" })} · {formatRupeesExact(inv.totalAmount)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="lm-status" data-tone={inv.emailStatus === "SENT" ? "success" : "info"}>
                              {inv.emailStatus === "SENT" ? "Emailed" : inv.status}
                            </span>
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={downloadingInvoiceId === inv.id}
                              onClick={() => void handleDownloadInvoice(inv)}
                            >
                              <Download className="w-3.5 h-3.5 mr-1.5" />
                              {downloadingInvoiceId === inv.id ? "Preparing..." : "PDF"}
                            </Button>
                          </div>
                        </div>
                      ))}
                      {invoices.length > LIST_PREVIEW && (
                        <ShowAll open={allInvoices} total={invoices.length} noun="invoices" onToggle={() => setAllInvoices((v) => !v)} />
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </div>
      )}
    </div>
  );
}
