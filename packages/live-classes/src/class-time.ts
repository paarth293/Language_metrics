/**
 * Class times in notifications, written in the RECIPIENT's time zone and
 * always naming it. A notification is read later, possibly on a device in
 * another zone, so a bare "7:30 pm" would be a guess.
 */
import { db } from "@repo/database";
import { FALLBACK_TIME_ZONE, formatDateTimeWithZone, isValidTimeZone } from "@repo/localization";
import { resolveTeacherTimeZone } from "./time-zone";

export interface ParticipantZones {
  student: string;
  teacher: string;
}

/** The first valid zone, else UTC. A student is never assumed to be in India. */
export function studentZone(...candidates: (string | null | undefined)[]): string {
  return candidates.find((z): z is string => typeof z === "string" && isValidTimeZone(z)) ?? FALLBACK_TIME_ZONE;
}

/** Looked up outside any transaction: a notification's wording must never fail a booking. */
export async function participantZones(studentId: string, teacherId: string, studentHint?: string | null): Promise<ParticipantZones> {
  const read = async (query: () => Promise<{ timeZone: string | null } | null>) => {
    try {
      return (await query())?.timeZone ?? null;
    } catch {
      return null;
    }
  };
  const [student, teacher] = await Promise.all([
    read(() => db.studentProfile.findUnique({ where: { userId: studentId }, select: { timeZone: true } })),
    read(() => db.teacherProfile.findUnique({ where: { userId: teacherId }, select: { timeZone: true } })),
  ]);
  return { student: studentZone(student, studentHint), teacher: resolveTeacherTimeZone(teacher) };
}

/** "Mon, 14 Dec 2026, 7:30 pm, Asia/Kolkata (GMT+5:30)", or null for a missing instant. */
export function describeClassTime(start: Date | null | undefined, timeZone: string): string | null {
  if (!start || Number.isNaN(start.getTime())) return null;
  return formatDateTimeWithZone(start, timeZone);
}
