/** The shape the preferences API and the browser agree on, and the rule for auto-detection. */
import { isValidTimeZone, sameTimeZone } from "./time-zone";

export type ViewerRole = "STUDENT" | "TEACHER";

export interface DisplayPreferences {
  role: ViewerRole;
  /** Saved IANA zone, or null if none has been saved yet. */
  timeZone: string | null;
  /** The person picked the zone themselves, so detection never changes it. */
  timeZoneIsManual: boolean;
  /** Saved display currency (may be the column default; see currencyIsChosen). */
  currency: string | null;
  currencyIsChosen: boolean;
  /**
   * A teacher's zone decides which instants their weekly hours mean. When this
   * is true, changing it moves their open slots, so it is never changed for
   * them.
   */
  zoneAffectsAvailability: boolean;
}

export type ZoneSync =
  /** Nothing to do. */
  | "none"
  /** Save the detected zone quietly. */
  | "save"
  /** Tell the person and let them decide. */
  | "suggest";

export function decideZoneSync(prefs: DisplayPreferences, detected: string | null): ZoneSync {
  if (!detected || !isValidTimeZone(detected) || prefs.timeZoneIsManual) return "none";
  if (prefs.timeZone && sameTimeZone(prefs.timeZone, detected)) return "none";
  return prefs.zoneAffectsAvailability ? "suggest" : "save";
}
