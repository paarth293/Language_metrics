/**
 * Legacy /session/[bookingId] route.
 *
 * Kept because links to it exist in emails and notifications already sent.
 * A booking can hold several sessions, so this resolves the one that is live
 * or next and forwards to the classroom page for the caller's role.
 *
 * Only the booking's own student and teacher (or an admin) are forwarded; for
 * anyone else the answer is the same as for a booking that does not exist, so
 * the route cannot be used to look up class ids by guessing booking ids.
 */
import { notFound, redirect } from "next/navigation";
import { isUuid } from "@repo/live-classes";
import { db } from "@/lib/db";
import { classListPathFor, classroomPathFor } from "@/lib/auth-routes";
import { getServerViewer } from "@/lib/server-viewer";

export const dynamic = "force-dynamic";

export default async function LegacySessionPage({
  params,
}: {
  params: Promise<{ bookingId: string }>;
}) {
  const { bookingId } = await params;
  if (!isUuid(bookingId)) notFound();

  const viewer = await getServerViewer();
  if (!viewer) redirect("/login");

  const ownedBy =
    viewer.role === "ADMIN" ? {} : { booking: { OR: [{ studentId: viewer.userId }, { teacherId: viewer.userId }] } };

  const session =
    (await db.classSession.findFirst({
      where: { bookingId, status: "ONGOING", ...ownedBy },
      orderBy: { scheduledStart: "asc" },
      select: { id: true },
    })) ??
    (await db.classSession.findFirst({
      where: { bookingId, status: "SCHEDULED", ...ownedBy },
      orderBy: { scheduledStart: "asc" },
      select: { id: true },
    }));

  if (!session) redirect(classListPathFor(viewer.role));
  redirect(classroomPathFor(viewer.role, session.id));
}
