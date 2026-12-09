/**
 * The platform's cut of every class, as a whole percentage.
 *
 * One definition for everything that shows or applies it: the booking that
 * snapshots `Booking.commissionPct`, and the teacher's "you earn" preview.
 * They had drifted — billing applied 20% while the admin settings and seed
 * data say 30%. Admin's `COMMISSION_PCT` platform setting should be kept equal
 * to this until bookings read it from the database.
 */
export const PLATFORM_COMMISSION_PCT = 30;

/**
 * When a settled class's earnings count as available for an admin to pay out.
 * The moment it settles: there is no automatic hold. Payment itself is a
 * manual, admin-controlled action (usually done at month end), so timing is a
 * decision a person makes, not a clock the system runs. The time is stored on
 * each ledger row, so a hold can be reintroduced later (a future `availableAt`
 * keeps a row PENDING) without rewriting history.
 */
export function teacherEarningReleaseAt(settledAt: Date): Date {
  return new Date(settledAt.getTime());
}

export interface RevenueSplit {
  /** What the student was charged for the class, in minor units. */
  gross: number;
  /** Whole-number percentage the platform keeps. */
  commissionPct: number;
  /** Platform share. */
  commission: number;
  /** Teacher share. Always `gross - commission`, so the two never drift. */
  teacher: number;
}

/**
 * THE commission calculation. Every place that splits a class payment between
 * the platform and the teacher must call this, so rounding is decided once.
 *
 * Integer minor-unit arithmetic only (coins here, 1 coin = ₹1): no floats, so
 * 30% of 1,000 is exactly 300 and of 333 is 100 (99.9 rounds half up). The
 * teacher share is derived by subtraction, never by a second percentage, so
 * `commission + teacher === gross` for every input and nothing is lost or
 * created by rounding.
 *
 * Eligible revenue is the amount the student was actually charged for the
 * class. GST is not part of it: tax is collected on the coin purchase invoice
 * and the class spends already-taxed coins. Gateway fees are a cost of the
 * platform's coin sale, not of the class, so they do not reduce the teacher
 * share. Discounts and promotional credits that reduce what is charged
 * reduce `gross` before this is called; refunds reverse the split through
 * `proportionalSplit`.
 */
export function splitRevenue(gross: number, commissionPct: number = PLATFORM_COMMISSION_PCT): RevenueSplit {
  if (!Number.isSafeInteger(gross) || gross < 0) {
    throw new RangeError(`gross must be a non-negative integer number of minor units, got ${gross}`);
  }
  if (!Number.isInteger(commissionPct) || commissionPct < 0 || commissionPct > 100) {
    throw new RangeError(`commissionPct must be a whole number from 0 to 100, got ${commissionPct}`);
  }
  // Half up, in integers: floor((gross * pct + 50) / 100).
  const commission = Math.floor((gross * commissionPct + 50) / 100);
  return { gross, commissionPct, commission, teacher: gross - commission };
}

/**
 * The split of a partial amount (a partial refund or a pro-rated class),
 * measured against the original split so the parts of a class always add back
 * up to its whole. The commission of `part` is the original commission scaled
 * by `part / original.gross`, rounded half up; the teacher gets the rest.
 */
export function proportionalSplit(original: RevenueSplit, part: number): RevenueSplit {
  if (!Number.isSafeInteger(part) || part < 0 || part > original.gross) {
    throw new RangeError(`part must be an integer between 0 and ${original.gross}, got ${part}`);
  }
  if (original.gross === 0) return { ...original, gross: 0, commission: 0, teacher: 0 };
  const commission = Math.floor((original.commission * part * 2 + original.gross) / (original.gross * 2));
  return { gross: part, commissionPct: original.commissionPct, commission, teacher: part - commission };
}
