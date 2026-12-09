import { getPlatformFinancials } from "@repo/live-classes";
import { requirePermission } from "@/lib/guards";
import { formatInr, formatInteger } from "@/lib/format";

export const dynamic = "force-dynamic";

/** Class money is stored in coins (1 coin = ₹1); formatInr takes paise. */
const coinsInr = (coins: number) => formatInr(coins * 100);

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="lm-panel px-5 py-4">
      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[var(--lm-subtle)]">{label}</p>
      <p className="mt-1.5 text-[22px] font-bold tabular-nums text-[var(--lm-ink-strong)]">{value}</p>
      {hint && <p className="mt-1 text-[11px] text-[var(--lm-muted)]">{hint}</p>}
    </div>
  );
}

function Check({ label, detail, difference }: { label: string; detail: string; difference: number }) {
  const ok = difference === 0;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
      <div>
        <p className="text-[13px] font-semibold text-[var(--lm-ink)]">{label}</p>
        <p className="text-[11px] text-[var(--lm-muted)]">{detail}</p>
      </div>
      <span className={ok ? "lm-status lm-status--teal" : "lm-status lm-status--red"}>
        {ok ? "Reconciled" : `Off by ${formatInteger(Math.abs(difference))}`}
      </span>
    </li>
  );
}

export default async function FinancePage() {
  await requirePermission("payments:view");
  const f = await getPlatformFinancials();
  const { cash, classMoney: c, payouts, checks } = f;

  return (
    <div className="mx-auto max-w-[1230px] px-6 pb-8 pt-2 max-[640px]:px-4">
      <h1 className="lm-page-title">Earnings &amp; commission</h1>
      <p className="lm-body-copy mt-1">
        Student payments, the platform&rsquo;s commission and teacher earnings, from the same ledger teachers see.
        Cash is what students paid for coins; class money is what those coins were charged for taught classes.
      </p>

      <h2 className="mt-8 text-[14px] font-bold text-[var(--lm-ink-strong)]">Cash received</h2>
      <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Student payments" value={formatInr(cash.studentPaymentsPaise)} hint="Successful coin and fee payments" />
        <Stat label="Refunded" value={formatInr(cash.refundedPaise)} />
        <Stat label="Failed payments" value={formatInteger(cash.failedCount)} hint={formatInr(cash.failedPaise)} />
        <Stat label="Payouts in queue" value={coinsInr(payouts.pending + payouts.processing)} hint={`${coinsInr(payouts.failed)} failed`} />
      </div>

      <h2 className="mt-8 text-[14px] font-bold text-[var(--lm-ink-strong)]">Taught-class money</h2>
      <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Class revenue" value={coinsInr(c.gross)} hint="Charged for taught classes, net of reversals" />
        <Stat label="Platform commission" value={coinsInr(c.commission)} hint="30% of class revenue" />
        <Stat label="Teacher earnings" value={coinsInr(c.teacherEarned)} hint={`${formatInteger(c.teachersWithEarnings)} teachers`} />
        <Stat label="Reversed" value={coinsInr(c.reversedGross)} hint="Refunds and cancellations after settlement" />
        <Stat label="Pending (in hold)" value={coinsInr(c.pending)} hint="Earned, not yet withdrawable" />
        <Stat label="Available to teachers" value={coinsInr(c.available)} hint="Released and unpaid" />
        <Stat label="Paid out" value={coinsInr(c.paidOut)} />
        <Stat label="Overpaid" value={coinsInr(c.overpaid)} hint={c.overpaid > 0 ? "Paid beyond what was available: review" : "None"} />
      </div>

      <h2 className="mt-8 text-[14px] font-bold text-[var(--lm-ink-strong)]">Reconciliation</h2>
      <ul className="lm-panel mt-3 divide-y divide-[var(--lm-line)]">
        <Check label="Commission + teacher share = class revenue" detail="Every ledger row must split exactly." difference={checks.splitDrift} />
        <Check label="Class charges match the ledger" detail="Coins billed for settled classes vs ledger revenue (reversals added back)." difference={checks.classChargeVsLedger} />
        <Check label="Payouts match the ledger" detail="Payout records (pending, processing, paid) vs the ledger's paid-out total." difference={checks.payoutsVsLedger} />
        <Check
          label="Every charged class has a teacher earning"
          detail={checks.unreconciledClasses > 0 ? `${formatInteger(checks.unreconciledClasses)} classes (${coinsInr(checks.unreconciledCoins)}) charged but not on the ledger. Run the reconciliation script (dry run first).` : "No charged class is missing from the ledger."}
          difference={checks.unreconciledClasses}
        />
      </ul>
    </div>
  );
}
