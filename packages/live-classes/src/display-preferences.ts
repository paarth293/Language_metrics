/**
 * A signed-in person's display preferences: the zone class times are shown in
 * and the currency prices are estimated in. Both apps' preference routes call
 * these, so validation and the "never overwrite a chosen zone" rule exist once.
 *
 * Nothing here affects what is charged, held or paid out.
 */
import { db } from "@repo/database";
import { isDisplayCurrency, sameTimeZone, type DisplayPreferences, type ViewerRole } from "@repo/localization";
import { validateTimeZone } from "./schedule-validation";
import { ScheduleValidationError, saveTeacherTimeZone } from "./teacher-schedule";
import { DEFAULT_TEACHER_TIME_ZONE } from "./time-zone";

export async function getDisplayPreferences(userId: string, role: ViewerRole): Promise<DisplayPreferences> {
  if (role === "STUDENT") {
    const p = await db.studentProfile.findUnique({
      where: { userId },
      select: { timeZone: true, timeZoneIsManual: true, preferredCurrency: true, currencyIsChosen: true },
    });
    return {
      role,
      timeZone: p?.timeZone ?? null,
      timeZoneIsManual: p?.timeZoneIsManual ?? false,
      currency: p?.preferredCurrency ?? null,
      currencyIsChosen: p?.currencyIsChosen ?? false,
      zoneAffectsAvailability: false,
    };
  }
  const p = await db.teacherProfile.findUnique({
    where: { userId },
    select: { timeZone: true, timeZoneIsManual: true, displayCurrency: true, availability: { select: { id: true }, take: 1 } },
  });
  const hasHours = Boolean(p?.availability?.length);
  return {
    role,
    // Hours saved before zones existed are already read against the platform
    // default, so that is the zone this teacher is in until they say otherwise.
    timeZone: p?.timeZone ?? (hasHours ? DEFAULT_TEACHER_TIME_ZONE : null),
    timeZoneIsManual: p?.timeZoneIsManual ?? false,
    currency: p?.displayCurrency ?? null,
    currencyIsChosen: Boolean(p?.displayCurrency),
    zoneAffectsAvailability: hasHours,
  };
}

export interface PreferenceChange {
  currency?: unknown;
  timeZone?: unknown;
  /**
   * "manual": picked from the list. "automatic": the person asked to follow
   * their device again. "detected": the app noticed the device's zone.
   */
  timeZoneSource?: unknown;
  acknowledgeConflicts?: unknown;
}

export async function updateDisplayPreferences(userId: string, role: ViewerRole, change: PreferenceChange): Promise<DisplayPreferences> {
  const { currency, timeZone } = change;
  const source = change.timeZoneSource ?? "manual";

  // Validate everything before writing anything.
  if (currency !== undefined && !isDisplayCurrency(currency)) {
    throw new ScheduleValidationError(["currency must be one of the supported currency codes."]);
  }
  let zone: string | undefined;
  if (timeZone !== undefined) {
    const parsed = validateTimeZone(timeZone);
    if (!parsed.ok) throw new ScheduleValidationError(parsed.errors);
    zone = parsed.data;
    if (source !== "manual" && source !== "automatic" && source !== "detected") {
      throw new ScheduleValidationError(["timeZoneSource must be manual, automatic or detected."]);
    }
  }
  if (currency === undefined && zone === undefined) {
    throw new ScheduleValidationError(["Nothing to change."]);
  }

  if (zone !== undefined) {
    const current = await getDisplayPreferences(userId, role);
    // Detection may fill in or follow the device, but never overrides a choice
    // and never moves a teacher's open hours.
    const ignored =
      source === "detected" &&
      (current.timeZoneIsManual || current.zoneAffectsAvailability || (current.timeZone !== null && sameTimeZone(current.timeZone, zone)));
    if (!ignored) {
      const manual = source === "manual";
      if (role === "STUDENT") {
        await db.studentProfile.update({ where: { userId }, data: { timeZone: zone, timeZoneIsManual: manual } });
      } else {
        await saveTeacherTimeZone({ teacherId: userId, timeZone: zone, manual, acknowledgeConflicts: change.acknowledgeConflicts === true });
      }
    }
  }

  if (currency !== undefined) {
    if (role === "STUDENT") {
      await db.studentProfile.update({ where: { userId }, data: { preferredCurrency: currency as string, currencyIsChosen: true } });
    } else {
      await db.teacherProfile.update({ where: { userId }, data: { displayCurrency: currency as string } });
    }
  }

  return getDisplayPreferences(userId, role);
}
