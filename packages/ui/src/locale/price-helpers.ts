import { formatInZone, viewerTimeZone, zoneOffsetLabel } from "@repo/localization";

export { DISPLAY_CURRENCIES, formatEstimate, formatInrPaise } from "@repo/localization";

/** "10 Dec 2026, 05:32 (GMT+5:30)" in the viewer's zone. */
export function formatInDeviceLocale(iso: string): string {
  const when = formatInZone(iso, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  return `${when} (${zoneOffsetLabel(viewerTimeZone(), iso)})`;
}
