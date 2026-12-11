/**
 * Time-zone arithmetic lives in @repo/localization so the browser and the
 * server share one implementation. What stays here is the booking system's own
 * rule for a teacher who has not saved a zone.
 */
import { isValidTimeZone } from "@repo/localization/time-zone";

export * from "@repo/localization/time-zone";

/**
 * Zone assumed for teachers who have not saved one yet. Their weekly hours were
 * written against it, so changing this would move their open slots.
 */
export const DEFAULT_TEACHER_TIME_ZONE = process.env.DEFAULT_TEACHER_TIME_ZONE || "Asia/Kolkata";

export function resolveTeacherTimeZone(timeZone: string | null | undefined): string {
  return timeZone && isValidTimeZone(timeZone) ? timeZone : DEFAULT_TEACHER_TIME_ZONE;
}
