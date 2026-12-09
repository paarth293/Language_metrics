import { PAYOUT_METHODS, PAYOUT_STATUSES, type PayoutReportFilters } from "@repo/live-classes";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const IST_OFFSET_MS = 330 * 60_000;

/** `2026-12-09` read as midnight India time, the zone the finance team works in. */
function istMidnight(day: string): Date | null {
  if (!DAY.test(day)) return null;
  const d = new Date(`${day}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== day) return null;
  return new Date(d.getTime() - IST_OFFSET_MS);
}

export interface ParsedPayoutFilters {
  filters: PayoutReportFilters;
  /** The raw values, for putting back into the form. */
  form: { status: string; method: string; teacherId: string; from: string; to: string };
  /** Anything the user typed that was ignored, so the page can say so instead of silently showing everything. */
  errors: string[];
}

/** Filters from a query string. Unknown or malformed values are dropped and reported, never passed to the database. */
export function parsePayoutFilters(params: Record<string, string | string[] | undefined>): ParsedPayoutFilters {
  const one = (k: string) => {
    const v = new Map(Object.entries(params)).get(k);
    return (Array.isArray(v) ? v[0] : v)?.trim() ?? "";
  };
  const errors: string[] = [];
  const filters: PayoutReportFilters = {};
  const form = { status: one("status"), method: one("method"), teacherId: one("teacher"), from: one("from"), to: one("to") };

  if (form.status) {
    if ((PAYOUT_STATUSES as readonly string[]).includes(form.status)) filters.status = form.status as PayoutReportFilters["status"];
    else {
      errors.push("Unknown status filter ignored.");
      form.status = "";
    }
  }
  if (form.method) {
    if ((PAYOUT_METHODS as readonly string[]).includes(form.method)) filters.method = form.method as PayoutReportFilters["method"];
    else {
      errors.push("Unknown method filter ignored.");
      form.method = "";
    }
  }
  if (form.teacherId) {
    if (UUID.test(form.teacherId)) filters.teacherId = form.teacherId;
    else {
      errors.push("Teacher filter ignored: not a valid id.");
      form.teacherId = "";
    }
  }
  if (form.from) {
    const d = istMidnight(form.from);
    if (d) filters.from = d;
    else {
      errors.push("From date ignored.");
      form.from = "";
    }
  }
  if (form.to) {
    const d = istMidnight(form.to);
    // Inclusive of the whole "to" day.
    if (d) filters.to = new Date(d.getTime() + 86_400_000);
    else {
      errors.push("To date ignored.");
      form.to = "";
    }
  }
  if (filters.from && filters.to && filters.from >= filters.to) {
    errors.push("The date range is backwards, so the dates were ignored.");
    delete filters.from;
    delete filters.to;
    form.from = "";
    form.to = "";
  }
  return { filters, form, errors };
}
