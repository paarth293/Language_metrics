/**
 * POST /api/admin/live/rooms/[sessionId]/end — force-end a class.
 *
 * Stops recording, closes the room, settles the student's coins for the
 * minutes they actually received, and writes an audit log entry. Used for
 * runaway rooms and for abuse reports.
 */
import { NextResponse } from "next/server";
import { requireApiAdmin } from "@/lib/api-auth";
import { db } from "@repo/database";
import { forceEndClass } from "@repo/live-classes";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> }
) {
  const auth = await requireApiAdmin(request, "classes:manage");
  if (!auth.ok) return auth.response;

  const { sessionId } = await params;
  // Checked before anything is stopped or settled: an id that is not a class is
  // a client error, not a server fault, and must not reach LiveKit or billing.
  if (!UUID.test(sessionId)) {
    return NextResponse.json({ message: "Invalid class id." }, { status: 400 });
  }
  const session = await db.classSession.findUnique({ where: { id: sessionId }, select: { id: true } });
  if (!session) {
    return NextResponse.json({ message: "Class not found." }, { status: 404 });
  }

  let reason = "Ended by admin";
  try {
    const body = (await request.json()) as { reason?: string };
    if (typeof body?.reason === "string" && body.reason.trim()) reason = body.reason.trim();
  } catch {
    // reason is optional
  }

  try {
    await forceEndClass(sessionId, auth.admin.id, reason);
    return NextResponse.json({ ended: true, sessionId, reason }, { status: 200 });
  } catch (err) {
    console.error("[admin/live/end]", err);
    return NextResponse.json({ message: "Failed to end the class." }, { status: 500 });
  }
}
