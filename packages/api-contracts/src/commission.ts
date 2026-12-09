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
