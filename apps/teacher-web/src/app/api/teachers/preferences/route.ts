/**
 * GET/PATCH /api/teachers/preferences
 * The teacher's time zone and the currency estimates are shown in. Changing the
 * zone moves their open hours, so it goes through the schedule-conflict check
 * (409 SCHEDULE_CONFLICT until acknowledged). The currency never changes their
 * rates or payouts.
 */
import { NextResponse } from "next/server";
import { bookingErrorResponse, getDisplayPreferences, updateDisplayPreferences, type PreferenceChange } from "@repo/live-classes";
import { requireAuth } from "@/lib/auth";
import { invalidateCache } from "@/lib/api-cache";
import { displayRates } from "@/lib/display-rates";
import { exceedsMaxBodySize, rateLimitRedis } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;

  try {
    const [preferences, rates] = await Promise.all([getDisplayPreferences(auth.user.sub, "TEACHER"), displayRates.snapshot()]);
    return NextResponse.json({ preferences, rates });
  } catch (error) {
    console.error("GET /api/teachers/preferences error:", error);
    return NextResponse.json({ error: "Couldn't load your preferences." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;
  if (exceedsMaxBodySize(request)) return NextResponse.json({ error: "Request body too large." }, { status: 413 });
  if (await rateLimitRedis(auth.user.sub, "preferences-update", { windowMs: 60_000, max: 30 })) {
    return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
  }

  const body: unknown = await request.json().catch(() => null);
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  try {
    const preferences = await updateDisplayPreferences(auth.user.sub, "TEACHER", body as PreferenceChange);
    if ((body as PreferenceChange).timeZone !== undefined) {
      void invalidateCache(`availability:${auth.user.sub}`);
      void invalidateCache("discover:");
    }
    return NextResponse.json({ preferences, rates: await displayRates.snapshot() });
  } catch (error) {
    const known = bookingErrorResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    console.error("PATCH /api/teachers/preferences error:", error);
    return NextResponse.json({ error: "Couldn't save your preferences." }, { status: 500 });
  }
}
