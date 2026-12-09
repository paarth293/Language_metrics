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
} from "lucide-react";
import { PLATFORM_COMMISSION_PCT } from "@repo/api-contracts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { DashboardSkeleton } from "@/components/dashboard/DashboardSkeleton";
import { useJsonResource } from "@repo/ui/useResource";
import { useStickyState } from "@repo/ui/useStickyState";
import { StaleDataNotice } from "@repo/ui/StaleDataNotice";
import { fetchWithRefresh } from "@/lib/fetch-with-refresh";
import { formatCoinRupees, formatCoins, formatRupeesExact } from "@/lib/format";
import { EarningsHistoryPanel } from "@/components/earnings/EarningsHistoryPanel";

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
  payouts: Array<{
    id: string;
    amount: number;
    status: string;
    periodStart: string;
    periodEnd: string;
    transactionRef: string | null;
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

const PAYOUT_STATUS: Record<string, { label: string; icon: typeof Clock; color: string; badge: "warning" | "info" | "success" | "danger" }> = {
  PENDING: { label: "Pending", icon: Clock, color: "text-warning", badge: "warning" },
  PROCESSING: { label: "Processing", icon: Clock, color: "text-brand", badge: "info" },
  PAID: { label: "Paid", icon: CheckCircle2, color: "text-trust", badge: "success" },
  FAILED: { label: "Failed", icon: XCircle, color: "text-danger", badge: "danger" },
};

export default function TeacherEarnings() {
  const [activeTab, setActiveTab] = useStickyState<"earnings" | "wallet">(
    "teacher/earnings:tab",
    "earnings"
  );

  // Two independent keys rather than one combined fetch: the wallet can fail
  // or refresh on its own without taking the earnings panels down with it.
  // Minutes east of UTC, so today / this week / this month begin at the teacher's midnight.
  const tz = React.useMemo(() => -new Date().getTimezoneOffset(), []);
  const earningsResource = useJsonResource<EarningsData>(`/api/teachers/earnings?tz=${tz}`, { staleMs: 30_000 });
  const walletResource = useJsonResource<WalletData>("/api/teachers/wallet", { staleMs: 30_000 });
  const invoicesResource = useJsonResource<{ invoices: TeacherInvoiceItem[] }>("/api/invoices", { staleMs: 30_000 });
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
  const isStale = earningsResource.isStale || walletResource.isStale;
  const retry = () => {
    void earningsResource.refetch();
    void walletResource.refetch();
    void invoicesResource.refetch();
  };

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
      <div className="py-8">
        <DashboardSkeleton />
      </div>
    );
  }

  if (!earnings) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <Card className="max-w-md w-full border border-border/50 shadow-sm bg-surface">
          <CardContent className="p-8 text-center">
            <div className="w-16 h-16 rounded-2xl bg-alert/10 flex items-center justify-center mx-auto mb-4 border border-alert/20">
              <AlertCircle className="w-8 h-8 text-alert" />
            </div>
            <h2 className="text-[20px] font-display font-bold text-text mb-2 leading-tight">Unable to load earnings</h2>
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

      {/* ── HEADER ─────────────────────────────────── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="lm-page-title">
            Earnings & Wallet
          </h1>
          <p className="text-base text-text-muted mt-1">
            Track your income and manage your coins
          </p>
        </div>
      </div>

      {/* ── TABS ───────────────────────────────────── */}
      <div className="flex overflow-x-auto hide-scrollbar border-b border-border">
        <button
          onClick={() => setActiveTab("earnings")}
          className={`px-5 py-3.5 font-semibold text-[14px] transition-all relative flex items-center gap-2 ${
            activeTab === "earnings" ? "text-brand" : "text-text-muted hover:text-text"
          }`}
        >
          <Banknote className="w-4 h-4" /> Earnings
          {activeTab === "earnings" && <span className="absolute bottom-0 left-0 w-full h-[3px] rounded-t-full bg-brand" />}
        </button>
        <button
          onClick={() => setActiveTab("wallet")}
          className={`px-5 py-3.5 font-semibold text-[14px] transition-all relative flex items-center gap-2 ${
            activeTab === "wallet" ? "text-brand" : "text-text-muted hover:text-text"
          }`}
        >
          <Coins className="w-4 h-4" /> Coin Wallet
          {activeTab === "wallet" && <span className="absolute bottom-0 left-0 w-full h-[3px] rounded-t-full bg-brand" />}
        </button>
      </div>

      {/* ── CONTENT ────────────────────────────────── */}
      {activeTab === "earnings" ? (
        <div className="space-y-6">
          {/* Earnings Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Total Earnings */}
            <Card className="md:col-span-2 bg-gradient-to-br from-[#231d5e] to-[#5046c8] text-white border-none shadow-level-2 overflow-hidden relative">
              <div className="absolute top-[-20%] right-[-10%] w-[60%] h-[60%] rounded-full bg-white/10 blur-[60px] pointer-events-none" />
              <CardContent className="p-6">
                <div className="flex items-center gap-2 text-white/80 text-[12px] font-bold uppercase tracking-widest mb-3">
                  <Banknote className="w-4 h-4" /> Total Earnings
                </div>
                <div className="text-[48px] font-display font-bold tabular-nums tracking-tight leading-none mb-1">
                  {formatCurrency(summary.totalEarnings)}
                </div>
                <div className="text-[13px] text-white/80 font-medium">
                  {summary.totalClasses} classes
                </div>
                <div className="mt-6 pt-5 border-t border-white/20 grid grid-cols-3 gap-4">
                  <div>
                    <div className="text-[16px] font-bold">{formatCurrency(summary.today.earnings)}</div>
                    <div className="text-[11px] text-white/60 font-semibold uppercase mt-0.5">Today ({summary.today.classes})</div>
                  </div>
                  <div>
                    <div className="text-[16px] font-bold">{formatCurrency(summary.thisWeek.earnings)}</div>
                    <div className="text-[11px] text-white/60 font-semibold uppercase mt-0.5">Week ({summary.thisWeek.classes})</div>
                  </div>
                  <div>
                    <div className="text-[16px] font-bold">{formatCurrency(summary.thisMonth.earnings)}</div>
                    <div className="text-[11px] text-white/60 font-semibold uppercase mt-0.5">Month ({summary.thisMonth.classes})</div>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* What can actually be withdrawn */}
            <Card className="border border-border/50 shadow-sm bg-trust/5 hover:border-trust/30 transition-colors">
              <CardContent className="p-5 flex flex-col justify-center h-full text-center">
                <div className="w-10 h-10 rounded-full bg-trust/10 flex items-center justify-center mx-auto mb-3">
                  <TrendingUp className="w-5 h-5 text-trust" />
                </div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-trust/80 mb-1">Available to withdraw</div>
                <div className="text-[28px] font-display font-bold text-text leading-tight">{formatCurrency(balances?.available ?? 0)}</div>
                <div className="text-[12px] text-text-muted mt-2 font-medium bg-surface px-2 py-1 rounded-md mx-auto border border-border/50">
                  After the {PLATFORM_COMMISSION_PCT}% platform fee
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Where the rest of the money is: held, expected, or already paid */}
          {balances && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Card className="border border-border/50 shadow-sm">
                <CardContent className="p-5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-text-subtle mb-1">Pending earnings</div>
                  <div className="text-[24px] font-display font-bold text-text">{formatCurrency(balances.pending)}</div>
                  <p className="text-[12px] text-text-muted mt-1">Earned from taught classes; released after a short hold.</p>
                </CardContent>
              </Card>
              <Card className="border border-border/50 shadow-sm">
                <CardContent className="p-5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-text-subtle mb-1">Upcoming class earnings</div>
                  <div className="text-[24px] font-display font-bold text-text">{formatCurrency(balances.upcoming.teacher)}</div>
                  <p className="text-[12px] text-text-muted mt-1">
                    Expected from {balances.upcoming.classes} paid {balances.upcoming.classes === 1 ? "class" : "classes"}. Not earned until taught.
                  </p>
                </CardContent>
              </Card>
              <Card className="border border-border/50 shadow-sm">
                <CardContent className="p-5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-text-subtle mb-1">Paid out</div>
                  <div className="text-[24px] font-display font-bold text-text">{formatCurrency(balances.paidOut)}</div>
                  <p className="text-[12px] text-text-muted mt-1">Total sent to you so far.</p>
                </CardContent>
              </Card>
            </div>
          )}

          <EarningsHistoryPanel />

          {/* Payout History */}
          <Card className="border border-border/50 shadow-sm">
            <CardHeader className="pb-4 border-b border-border/40">
              <CardTitle className="text-[18px] font-display font-bold text-text flex items-center gap-2">
                <Calendar className="w-5 h-5 text-brand opacity-80" /> Payout History
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4">
              {payouts.length === 0 ? (
                <div className="py-16 flex flex-col items-center justify-center text-center">
                  <div className="w-16 h-16 rounded-2xl bg-surface-inset flex items-center justify-center mx-auto mb-4 border border-border/40">
                    <Banknote className="w-8 h-8 text-text-subtle" />
                  </div>
                  <h3 className="text-[18px] font-bold text-text mb-2">No payouts yet</h3>
                  <p className="text-[14px] text-text-muted">Payouts are processed automatically bi-weekly.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {payouts.map((payout) => {
                    const st = PAYOUT_STATUS[payout.status] || PAYOUT_STATUS.PENDING;
                    return (
                      <div key={payout.id} className="flex items-center gap-4 p-3.5 rounded-xl bg-surface-inset/50 hover:bg-surface-inset border border-border/40 transition-colors">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-sm bg-surface ${st.color}`}>
                          <st.icon className="w-5 h-5" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="font-bold text-[16px] text-text mb-0.5 truncate font-display">
                            {formatCurrency(payout.amount)}
                          </div>
                          <div className="text-[12px] text-text-muted font-medium">
                            {new Date(payout.periodStart).toLocaleDateString("en-IN", { month: "short", day: "numeric" })} –{" "}
                            {new Date(payout.periodEnd).toLocaleDateString("en-IN", { month: "short", day: "numeric", year: "numeric" })}
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <Badge variant={st.badge} className="text-[10px] uppercase font-bold tracking-wider py-0.5 px-2">
                            {st.label}
                          </Badge>
                          <div className="text-[11px] text-text-subtle font-medium">
                            {new Date(payout.createdAt).toLocaleDateString("en-IN")}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Coin Wallet */}
          {wallet && (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Balance */}
                <Card className="bg-gradient-to-br from-gold to-gold-soft text-white border-none shadow-level-2">
                  <CardContent className="p-6">
                    <div className="flex items-center gap-2 text-white/80 text-[12px] font-bold uppercase tracking-widest mb-3">
                      <Coins className="w-4 h-4" /> Coin Balance
                    </div>
                    <div className="flex items-baseline gap-2 mb-2">
                      <span className="font-display text-[48px] font-bold tabular-nums tracking-tight leading-none drop-shadow-sm">
                        {formatCoins(wallet.balance)}
                      </span>
                      <Coins className="h-5 w-5 opacity-80" aria-hidden="true" />
                    </div>
                    <div className="text-[13px] text-white/80 font-medium">Available coins for demos</div>
                  </CardContent>
                </Card>

                {/* How Coins Work */}
                <Card className="md:col-span-2 border border-border/50 shadow-sm bg-surface">
                  <CardHeader className="pb-2 border-b border-border/40">
                    <CardTitle className="text-[16px] font-bold text-text">How Coins Work</CardTitle>
                  </CardHeader>
                  <CardContent className="pt-4 text-[13px] text-text-muted space-y-3">
                    <p className="font-medium text-text">Coins are used on the platform for:</p>
                    <ul className="space-y-2">
                      <li className="flex items-start gap-2">
                        <div className="w-1.5 h-1.5 rounded-full bg-gold mt-1.5 shrink-0" />
                        <span><strong className="text-text">Demo Classes</strong> — Students use coins to book trial slots with you.</span>
                      </li>
                      <li className="flex items-start gap-2">
                        <div className="w-1.5 h-1.5 rounded-full bg-gold mt-1.5 shrink-0" />
                        <span><strong className="text-text">Student Outreach</strong> — You can use coins to message prospective students.</span>
                      </li>
                    </ul>
                    <div className="bg-surface-inset px-3 py-2 rounded-lg mt-4 border border-border/40 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 text-brand" />
                      <span className="text-[12px] font-medium">Standard class payments are processed in fiat currency via bank transfer.</span>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Transactions */}
              <Card className="border border-border/50 shadow-sm">
                <CardHeader className="pb-4 border-b border-border/40">
                  <CardTitle className="text-[18px] font-display font-bold text-text flex items-center gap-2">
                    <Clock className="w-5 h-5 text-brand opacity-80" /> Coin Transactions
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-4">
                  {transactions.length === 0 ? (
                    <div className="py-16 flex flex-col items-center justify-center text-center">
                      <div className="w-16 h-16 rounded-2xl bg-surface-inset flex items-center justify-center mx-auto mb-4 border border-border/40">
                        <Coins className="w-8 h-8 text-text-subtle" />
                      </div>
                      <h3 className="text-[18px] font-bold text-text mb-2">No transactions yet</h3>
                      <p className="text-[14px] text-text-muted">Coin activity will appear here.</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {transactions.map((tx) => {
                        const isPositive = tx.amount > 0;
                        return (
                          <div key={tx.id} className="flex items-center gap-4 p-3.5 rounded-xl bg-surface-inset/50 hover:bg-surface-inset border border-border/40 transition-colors">
                            <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-sm ${isPositive ? "bg-trust/10 text-trust" : "bg-text/5 text-text-muted"}`}>
                              {isPositive ? <ArrowDownRight className="w-5 h-5" /> : <ArrowUpRight className="w-5 h-5" />}
                            </div>
                            
                            <div className="flex-1 min-w-0">
                              <div className="font-bold text-[14px] text-text mb-0.5 truncate">
                                {tx.description || tx.type}
                              </div>
                              <div className="text-[12px] text-text-muted font-medium">
                                {new Date(tx.createdAt).toLocaleDateString("en-IN", { month: "short", day: "numeric", year: "numeric" })} at{" "}
                                {new Date(tx.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                              </div>
                            </div>
                            
                            <div className={`text-[16px] font-bold flex items-center gap-1 font-display tracking-tight ${isPositive ? "text-trust" : "text-text"}`}>
                              {formatCoins(tx.amount, { signed: true })}
                              <Coins className="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  {nextCursor && (
                    <div className="pt-4 text-center">
                      {olderError && (
                        <p className="mb-2 text-[12px] font-medium text-danger" role="alert">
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
              <Card className="border border-border/50 shadow-sm">
                <CardHeader className="pb-4 border-b border-border/40">
                  <CardTitle className="text-[18px] font-display font-bold text-text flex items-center gap-2">
                    <FileText className="w-5 h-5 text-brand opacity-80" /> Invoices &amp; Receipts
                  </CardTitle>
                </CardHeader>
                <CardContent className="p-4">
                  {invoiceDownloadError && (
                    <div className="mb-3 rounded-lg bg-danger/10 px-3 py-2 text-[12px] font-medium text-danger" role="alert">
                      {invoiceDownloadError}
                    </div>
                  )}
                  {invoices.length === 0 ? (
                    <p className="py-8 text-center text-[13px] text-text-muted">
                      No invoices yet. Invoices are automatically emailed and listed here when you complete a payment.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {invoices.map((inv) => (
                        <div key={inv.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-surface-inset/50 border border-border/40">
                          <div className="min-w-0 flex-1">
                            <div className="font-bold text-[14px] text-text truncate">
                              {inv.invoiceNumber} · {inv.description}
                            </div>
                            <div className="text-[12px] text-text-muted font-medium">
                              {new Date(inv.createdAt).toLocaleDateString("en-IN", { month: "short", day: "numeric", year: "numeric" })} · {formatRupeesExact(inv.totalAmount)}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge variant={inv.emailStatus === "SENT" ? "success" : "info"}>
                              {inv.emailStatus === "SENT" ? "Emailed" : inv.status}
                            </Badge>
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
