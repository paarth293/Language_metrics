import { db } from "@repo/database";
import { requirePagePermission } from "@/lib/page-guards";
import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Video, CheckCircle, XCircle } from "lucide-react";
import { updateSessionStatus } from "./actions";
import { formatDateTime, formatInr } from "@/lib/format";

export const dynamic = 'force-dynamic';

export default async function ClassDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePagePermission("classes:manage");
  const { id } = await params;

  const booking = await db.booking.findUnique({
    where: { id },
    include: {
      student: true,
      teacher: true,
      sessions: { orderBy: { scheduledStart: 'asc' } }
    }
  });

  if (!booking) {
    return notFound();
  }

  const cardStyle = {
    background: "var(--lm-surface)",
    border: "1px solid var(--border-strong)",
  };

  return (
    <div className="p-7 space-y-6 pb-10">
      <div className="flex items-center gap-4">
        <Link href="/classes" aria-label="Back to classes" className="p-2 hover:bg-[var(--surface-inset)] rounded transition-colors text-[var(--text-muted)] hover:text-[var(--text)]">
          <ArrowLeft size={18} />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-[var(--text)] mb-1">Booking #{booking.id.split('-')[0].toUpperCase()}</h1>
          <div className="flex items-center gap-2 text-[13px]">
            <span style={{ color: "var(--text-muted)" }}>Classes</span>
            <span style={{ color: "var(--text-subtle)" }}>/</span>
            <span style={{ color: "var(--text-muted)" }}>{booking.id.split('-')[0].toUpperCase()}</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-2 space-y-6">
          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-lg font-semibold text-[var(--text)] mb-4">Booking Information</h2>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-[var(--text-subtle)] mb-1">Teacher</p>
                <p className="text-[var(--text)] font-medium">{booking.teacher.name}</p>
              </div>
              <div>
                <p className="text-[var(--text-subtle)] mb-1">Student</p>
                <p className="text-[var(--text)] font-medium">{booking.student.name}</p>
              </div>
              <div>
                <p className="text-[var(--text-subtle)] mb-1">Type</p>
                <p className="text-[var(--text)] uppercase">{booking.type}</p>
              </div>
              <div>
                <p className="text-[var(--text-subtle)] mb-1">Status</p>
                <p className={`font-semibold ${
                  booking.status === 'COMPLETED' ? 'text-[var(--success)]' :
                  booking.status === 'CANCELLED' ? 'text-[var(--danger)]' : 'text-[var(--brand-gold-text)]'
                }`}>{booking.status}</p>
              </div>
            </div>
          </div>

          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-lg font-semibold text-[var(--text)] mb-4">Class Sessions</h2>
            {booking.sessions.length === 0 ? (
              <p className="text-sm text-[var(--text-muted)]">No sessions scheduled.</p>
            ) : (
              <ul className="space-y-4">
                {booking.sessions.map((session, index) => (
                  <li key={session.id} className="p-4 bg-[var(--surface-2)] rounded border border-[var(--border-strong)]">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <p className="text-sm font-medium text-[var(--text)] mb-1">Session {index + 1}</p>
                        <p className="text-xs text-[var(--text-muted)]">
                          Scheduled: {formatDateTime(session.scheduledStart)} – {formatDateTime(session.scheduledEnd)}
                        </p>
                        {session.recordingUrl && (
                          <a href={session.recordingUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-[var(--brand-gold-text)] mt-1 hover:underline">
                            <Video size={14} /> View Recording
                          </a>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`text-xs font-semibold px-2 py-1 rounded ${
                          session.status === 'COMPLETED' ? 'lm-tone-success' :
                          session.status === 'CANCELLED' ? 'lm-tone-danger' :
                          'lm-tone-warning'
                        }`}>
                          {session.status}
                        </span>
                        
                        {session.status !== 'COMPLETED' && session.status !== 'CANCELLED' && (
                          <div className="flex items-center gap-1 ml-4 border-l border-[var(--border-strong)] pl-4">
                            <form action={async () => {
                              "use server";
                              await updateSessionStatus(session.id, booking.id, "COMPLETED");
                            }}>
                              <button type="submit" className="p-2 bg-[var(--surface-inset)] hover:bg-[var(--success-solid)] text-[var(--text-muted)] hover:text-white rounded transition-colors" title="Mark Completed" aria-label="Mark session completed">
                                <CheckCircle size={14} />
                              </button>
                            </form>
                            <form action={async () => {
                              "use server";
                              await updateSessionStatus(session.id, booking.id, "CANCELLED");
                            }}>
                              <button type="submit" className="p-2 bg-[var(--surface-inset)] hover:bg-[var(--danger-solid)] text-[var(--text-muted)] hover:text-white rounded transition-colors" title="Cancel Session" aria-label="Cancel session">
                                <XCircle size={14} />
                              </button>
                            </form>
                          </div>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="space-y-6">
          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-lg font-semibold text-[var(--text)] mb-4">Financial Snapshots</h2>
            <div className="space-y-3 text-sm">
              <div className="flex justify-between border-b border-[var(--border-strong)] pb-2">
                <span className="text-[var(--text-muted)]">Total Paid</span>
                <span className="text-[var(--text)] font-medium">{formatInr(booking.amountPaid)}</span>
              </div>
              <div className="flex justify-between border-b border-[var(--border-strong)] pb-2">
                <span className="text-[var(--text-muted)]">LM Commission ({booking.commissionPct}%)</span>
                <span className="text-[var(--text)] font-medium">{formatInr(booking.commissionAmount)}</span>
              </div>
              <div className="flex justify-between pb-2">
                <span className="text-[var(--text-muted)]">Teacher Earnings</span>
                <span className="text-[var(--success)] font-medium">{formatInr(booking.teacherEarnings)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
