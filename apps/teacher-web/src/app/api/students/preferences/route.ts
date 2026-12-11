/**
 * GET/PATCH /api/students/preferences
 * The student's display time zone and currency, with the exchange rates used
 * to estimate prices. Display only: payments stay in INR.
 */
import { NextResponse } from "next/server";
import { bookingErrorResponse, getDisplayPreferences, updateDisplayPreferences, type PreferenceChange } from "@repo/live-classes";
import { requireAuth } from "@/lib/auth";
import { invalidateMe } from "@/lib/auth-cache";
import { displayRates } from "@/lib/display-rates";
import { exceedsMaxBodySize, rateLimitRedis } from "@/lib/rate-limit";
import { invalidateStudentCurrency } from "@/lib/student-currency";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const auth = await requireAuth(request, "STUDENT");
  if (auth.error) return auth.error;

  try {
    const [preferences, rates] = await Promise.all([getDisplayPreferences(auth.user.sub, "STUDENT"), displayRates.snapshot()]);
    return NextResponse.json({ preferences, rates });
  } catch (error) {
    console.error("GET /api/students/preferences error:", error);
    return NextResponse.json({ error: "Couldn't load your preferences." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const auth = await requireAuth(request, "STUDENT");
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
    const preferences = await updateDisplayPreferences(auth.user.sub, "STUDENT", body as PreferenceChange);
    if ((body as PreferenceChange).currency !== undefined) {
      await Promise.all([invalidateStudentCurrency(auth.user.sub), invalidateMe(auth.user.sub)]);
    }
    return NextResponse.json({ preferences, rates: await displayRates.snapshot() });
  } catch (error) {
    const known = bookingErrorResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    console.error("PATCH /api/students/preferences error:", error);
    return NextResponse.json({ error: "Couldn't save your preferences." }, { status: 500 });
  }
}
