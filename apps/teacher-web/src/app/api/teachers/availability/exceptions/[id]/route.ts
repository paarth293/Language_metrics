/**
 * DELETE /api/teachers/availability/exceptions/[id][?acknowledgeConflicts=1]
 *
 * Removes one of the signed-in teacher's own date changes (anyone else's id is
 * a 404). Lifting a block is always safe; removing extra hours that a booked
 * class sits in needs acknowledgement.
 */
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth";
import { invalidateCache } from "@/lib/api-cache";
import { requestLogger } from "@repo/logger";
import { bookingErrorResponse, removeAvailabilityException } from "@repo/live-classes";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth(request, "TEACHER");
  if (auth.error) return auth.error;

  try {
    const { id } = await params;
    const removed = await removeAvailabilityException({
      teacherId: auth.user.sub,
      id,
      acknowledgeConflicts: request.nextUrl.searchParams.get("acknowledgeConflicts") === "1",
    });
    if (!removed) return NextResponse.json({ error: "Date change not found." }, { status: 404 });
    void invalidateCache(`availability:${auth.user.sub}`);
    return NextResponse.json({ removed: true });
  } catch (error) {
    const known = bookingErrorResponse(error);
    if (known) return NextResponse.json(known.body, { status: known.status });
    requestLogger(request).error("Error removing availability exception", { error });
    return NextResponse.json({ error: "Failed to remove date change" }, { status: 500 });
  }
}
