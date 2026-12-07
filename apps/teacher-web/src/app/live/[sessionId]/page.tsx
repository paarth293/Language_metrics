/**
 * Live class page for teacher-web.
 *
 * One route for both roles: the server derives TEACHER or STUDENT from the
 * booking rather than from the URL, so a student who lands here gets student
 * grants and a teacher gets moderator grants. That removes the class of bug
 * where a role is inferred from which page someone opened.
 *
 * The role is also what picks where "leave class" goes, so a student who
 * arrives on this shared URL returns to their classes, not a teacher page.
 */
import LiveClassroom from "@/components/live/LiveClassroom";
import { classListPathFor } from "@/lib/auth-routes";
import { getServerViewer } from "@/lib/server-viewer";

export const dynamic = "force-dynamic";

export default async function LivePage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const { sessionId } = await params;
  const viewer = await getServerViewer();
  return (
    <LiveClassroom
      classSessionId={sessionId}
      exitHref={classListPathFor(viewer?.role ?? "TEACHER")}
      embedded={false}
    />
  );
}
