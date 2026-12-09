import { db } from "@repo/database";
import { requirePagePermission } from "@/lib/page-guards";
import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, CheckCircle, RefreshCw } from "lucide-react";
import { updateComplaintStatus } from "./actions";
import { formatDateTime } from "@/lib/format";

export const dynamic = 'force-dynamic';

export default async function ComplaintDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePagePermission("complaints:manage");
  const { id } = await params;

  const complaintData = await db.complaint.findUnique({
    where: { id }
  });

  if (!complaintData) {
    return notFound();
  }

  const student = complaintData.studentId ? await db.studentProfile.findUnique({ where: { userId: complaintData.studentId } }) : null;
  const teacher = complaintData.teacherId ? await db.teacherProfile.findUnique({ where: { userId: complaintData.teacherId } }) : null;
  const booking = complaintData.bookingId ? await db.booking.findUnique({ where: { id: complaintData.bookingId } }) : null;

  const complaint = {
    ...complaintData,
    student: student || { name: 'Unknown' },
    teacher: teacher || { name: 'Unknown' },
    booking: booking || null,
  };

  const cardStyle = {
    background: "var(--lm-surface)",
    border: "1px solid var(--border-strong)",
  };

  return (
    <div className="p-7 space-y-6 pb-10">
      <div className="flex items-center gap-4">
        <Link href="/complaints" className="p-2 hover:bg-[var(--surface-inset)] rounded transition-colors text-[var(--text-muted)] hover:text-[var(--text)]">
          <ArrowLeft size={18} />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-[var(--text)] mb-1">Ticket #{complaint.id.split('-')[0].toUpperCase()}</h1>
          <div className="flex items-center gap-2 text-[13px]">
            <span style={{ color: "var(--text-muted)" }}>Complaints</span>
            <span style={{ color: "var(--text-subtle)" }}>/</span>
            <span style={{ color: "var(--text-muted)" }}>{complaint.id.split('-')[0].toUpperCase()}</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-2 space-y-6">
          <div style={cardStyle} className="rounded-lg p-6">
            <div className="flex justify-between items-start mb-6">
              <div>
                <h2 className="text-xl font-semibold text-[var(--text)]">{complaint.subject || "No Subject Provided"}</h2>
                <p className="text-sm text-[var(--text-muted)] mt-1">Submitted on {formatDateTime(complaint.createdAt)}</p>
              </div>
              <span className={`px-2 py-1 rounded text-xs font-bold uppercase ${
                complaint.status === 'RESOLVED' || complaint.status === 'CLOSED' ? 'lm-tone-success border border-green-900/50' :
                complaint.status === 'ACTION_REQUIRED' ? 'lm-tone-danger border border-red-900/50' :
                'lm-tone-warning border border-yellow-900/50'
              }`}>
                {complaint.status.replace('_', ' ')}
              </span>
            </div>
            
            <div className="bg-[var(--surface-2)] border border-[var(--border-strong)] rounded p-4 text-sm text-[var(--text-muted)] whitespace-pre-wrap">
              {complaint.description || "No description provided."}
            </div>
            
            <div className="grid grid-cols-2 gap-4 mt-3 text-sm">
              <div className="border border-[var(--border-strong)] rounded p-3">
                <p className="text-[var(--text-subtle)] mb-1 text-xs uppercase font-semibold tracking-wider">Submitted By (Student)</p>
                <p className="text-[var(--text)]">{complaint.student.name}</p>
                <Link href={`/students/${complaint.studentId}`} className="text-[var(--brand-gold-text)] hover:underline text-xs mt-1 inline-block">View Profile</Link>
              </div>
              <div className="border border-[var(--border-strong)] rounded p-3">
                <p className="text-[var(--text-subtle)] mb-1 text-xs uppercase font-semibold tracking-wider">Against (Teacher)</p>
                <p className="text-[var(--text)]">{complaint.teacher.name}</p>
                <Link href={`/teachers/${complaint.teacherId}`} className="text-[var(--brand-gold-text)] hover:underline text-xs mt-1 inline-block">View Profile</Link>
              </div>
            </div>
            
            {complaint.bookingId && (
              <div className="mt-4 border border-[var(--border-strong)] rounded p-3 text-sm">
                <p className="text-[var(--text-subtle)] mb-1 text-xs uppercase font-semibold tracking-wider">Related Booking</p>
                <Link href={`/classes/${complaint.bookingId}`} className="text-[var(--brand-gold-text)] hover:underline">
                  View Booking #{complaint.bookingId.split('-')[0].toUpperCase()}
                </Link>
              </div>
            )}
          </div>
        </div>

        <div className="space-y-6">
          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-lg font-semibold text-[var(--text)] mb-4">Ticket Actions</h2>
            <div className="space-y-3">
              <form action={async () => {
                "use server";
                await updateComplaintStatus(complaint.id, "INVESTIGATING");
              }}>
                <button type="submit" disabled={complaint.status === 'INVESTIGATING'} className="lm-button-warning w-full disabled:cursor-not-allowed">
                  <RefreshCw size={16} /> Mark Investigating
                </button>
              </form>
              
              <form action={async () => {
                "use server";
                await updateComplaintStatus(complaint.id, "RESOLVED");
              }}>
                <button type="submit" disabled={complaint.status === 'RESOLVED' || complaint.status === 'CLOSED'} className="lm-button-success w-full disabled:cursor-not-allowed">
                  <CheckCircle size={16} /> Resolve Ticket
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
