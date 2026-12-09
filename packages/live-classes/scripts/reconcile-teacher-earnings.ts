/**
 * Reconcile historical class earnings with the teacher ledger.
 *
 *   npx tsx packages/live-classes/scripts/reconcile-teacher-earnings.ts            # dry run (default)
 *   npx tsx packages/live-classes/scripts/reconcile-teacher-earnings.ts --json     # machine-readable
 *   npx tsx packages/live-classes/scripts/reconcile-teacher-earnings.ts --apply    # write the plan
 *
 * Flags:
 *   --teacher=<uuid>                   limit to one teacher
 *   --adjust-mismatches                with --apply, also correct classes whose ledger disagrees with what they charged
 *   --restate-unsettled-commission     with --apply, restate UPCOMING bookings still carrying an old commission to the platform rate
 *
 * A dry run only reads. `--apply` only appends ledger rows (plus the explicit
 * restate flag), is safe to run twice, and refuses a non-local database
 * unless CONFIRM_DB_HOST names it.
 */
import { findOverpaidTeachers, reconcileTeacherEarnings, type ReconciliationReport } from "../src/earnings-reconciliation";
// @ts-expect-error plain .mjs helper shared with the other database scripts
import { assertSafeTarget } from "../../database/scripts/guard-target-db.mjs";

const args = new Set(process.argv.slice(2));
const flag = (name: string) => process.argv.slice(2).find((a) => a.startsWith(`--${name}=`))?.split("=")[1];

function summarise(r: ReconciliationReport) {
  const byCode = r.anomalies.reduce<Record<string, number>>((m, a) => ((m[a.code] = (m[a.code] ?? 0) + 1), m), {});
  return {
    mode: r.mode,
    ledgerTableMissing: r.ledgerTableMissing,
    scanned: r.scanned,
    wouldCreateEarnings: r.earningsToCreate.length,
    wouldAdjust: r.adjustments.length,
    wouldRecordPayouts: r.payoutsToRecord.length,
    wouldRestateUpcomingCommission: r.unsettledCommissionRestates.length,
    totalsToCreate: r.totals,
    upcoming: r.upcoming,
    anomaliesByCode: byCode,
    applied: r.applied,
  };
}

async function main() {
  const apply = args.has("--apply");
  if (apply) assertSafeTarget("reconcile-teacher-earnings");

  const report = await reconcileTeacherEarnings({
    apply,
    teacherId: flag("teacher"),
    adjustMismatches: args.has("--adjust-mismatches"),
    restateUnsettledCommission: args.has("--restate-unsettled-commission"),
  });
  const overpaid = report.ledgerTableMissing ? [] : await findOverpaidTeachers();
  report.anomalies.push(...overpaid);

  if (args.has("--json")) {
    console.log(JSON.stringify({ summary: summarise(report), ...report }, null, 2));
    return;
  }
  console.log(`\nTeacher earnings reconciliation (${report.mode})\n`);
  console.log(JSON.stringify(summarise(report), null, 2));
  const show = <T,>(title: string, rows: T[]) => {
    if (rows.length === 0) return;
    console.log(`\n${title} (${rows.length}):`);
    for (const row of rows.slice(0, 50)) console.log("  " + JSON.stringify(row));
    if (rows.length > 50) console.log(`  … and ${rows.length - 50} more (use --json for all)`);
  };
  show("Earnings that would be recorded", report.earningsToCreate);
  show("Ledger rows that would be adjusted", report.adjustments);
  show("Payouts that would be recorded", report.payoutsToRecord);
  show("Upcoming bookings on a non-platform commission", report.unsettledCommissionRestates);
  show("Anomalies (left untouched)", report.anomalies);
  if (!apply) console.log("\nDry run: nothing was written. Re-run with --apply to record the plan above.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
