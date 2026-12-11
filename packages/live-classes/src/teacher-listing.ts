/**
 * What the discovery list and the teacher profile need to show a teacher to a
 * student anywhere: the price in INR (what booking will actually charge), the
 * teacher's zone, and the next opening as an instant the browser can format.
 */
import { isSupportedCurrency } from "@repo/currency";
import { nextAvailableStart, rateInInrPaise, type WeeklySlot } from "./booking";
import { DEMO_CLASS_MINUTES } from "./demo";
import { resolveTeacherTimeZone } from "./time-zone";

/**
 * The currency a budget filter is entered and compared in. A student may view
 * estimates in a currency the booking rate source cannot convert (AED); their
 * filter then works in INR.
 */
export function filterCurrency(preferred: string | null | undefined): string {
  return preferred && isSupportedCurrency(preferred) ? preferred : "INR";
}

/** A rate in INR paise, by the same conversion booking uses. Null if it cannot be converted now. */
export async function listedInrPaise(rate: { amount: number; currency: string } | null | undefined): Promise<number | null> {
  if (!rate) return null;
  try {
    return await rateInInrPaise(rate);
  } catch {
    return null;
  }
}

export async function teacherListingExtras(
  teacher: {
    timeZone?: string | null;
    rates: { type: string; amount: number; currency: string }[];
    availability: WeeklySlot[];
  },
  now: Date = new Date()
): Promise<{ timeZone: string; hourlyRateInrPaise: number | null; nextAvailableAt: string | null }> {
  const timeZone = resolveTeacherTimeZone(teacher.timeZone);
  // The weekly hours are wall-clock time in the teacher's zone, not the server's.
  const next = nextAvailableStart(teacher.availability, timeZone, DEMO_CLASS_MINUTES, now);
  return {
    timeZone,
    hourlyRateInrPaise: await listedInrPaise(teacher.rates.find((r) => r.type === "HOURLY")),
    nextAvailableAt: next?.toISOString() ?? null,
  };
}
