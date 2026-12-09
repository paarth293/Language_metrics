import { db } from "@repo/database";
import { requirePagePermission } from "@/lib/page-guards";
import { notFound } from "next/navigation";
import { CoinWalletCard } from "@/components/coins/CoinWalletCard";
import Link from "next/link";
import { ArrowLeft, Ban, PlayCircle, AlertOctagon } from "lucide-react";
import { updateStudentStatus } from "./actions";
import { formatInr } from "@/lib/format";

export const dynamic = 'force-dynamic';

export default async function StudentProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePagePermission("students:view");
  const { id } = await params;

  const student = await db.studentProfile.findUnique({
    where: { userId: id },
    include: {
      user: {
        include: {
          payments: { orderBy: { createdAt: 'desc' }, take: 5 }
        }
      },
      bookings: {
        include: { teacher: true, sessions: true },
        orderBy: { createdAt: 'desc' },
        take: 5
      }
    }
  });

  if (!student) {
    return notFound();
  }

  const cardStyle = {
    background: "var(--lm-surface)",
    border: "1px solid var(--border-strong)",
  };

  return (
    <div className="p-7 space-y-6 pb-10">
      <div className="flex items-center gap-4">
        <Link href="/students" aria-label="Back to students" className="p-2 hover:bg-[var(--surface-inset)] rounded transition-colors text-[var(--text-muted)] hover:text-[var(--text)]">
          <ArrowLeft size={18} />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-[var(--text)] mb-1">{student.name}&apos;s Profile</h1>
          <div className="flex items-center gap-2 text-[13px]">
            <span style={{ color: "var(--text-muted)" }}>Student Management</span>
            <span style={{ color: "var(--text-subtle)" }}>/</span>
            <span style={{ color: "var(--text-muted)" }}>{student.name}</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-2 space-y-6">
          {/* Basic Info */}
          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-lg font-semibold text-[var(--text)] mb-4">Basic Information</h2>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-[var(--text-subtle)] mb-1">Email</p>
                <p className="text-[var(--text)]">{student.user.email}</p>
              </div>
              <div>
                <p className="text-[var(--text-subtle)] mb-1">Joined On</p>
                <p className="text-[var(--text)]">{student.user.createdAt.toLocaleDateString()}</p>
              </div>
              <div>
                <p className="text-[var(--text-subtle)] mb-1">Target Language</p>
                <p className="text-[var(--text)]">{student.languageToLearn}</p>
              </div>
              <div>
                <p className="text-[var(--text-subtle)] mb-1">Proficiency Level</p>
                <p className="text-[var(--text)] capitalize">{student.proficiencyLevel.toLowerCase()}</p>
              </div>
            </div>
          </div>

          {/* Recent Bookings */}
          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-lg font-semibold text-[var(--text)] mb-4">Recent Bookings / Classes</h2>
            {student.bookings.length === 0 ? (
              <p className="text-sm text-[var(--text-muted)]">No bookings yet.</p>
            ) : (
              <div className="space-y-4">
                {student.bookings.map((booking) => (
                  <div key={booking.id} className="flex flex-col sm:flex-row sm:items-center justify-between p-4 bg-[var(--surface-2)] rounded border border-[var(--border-strong)] gap-3">
                    <div>
                      <p className="text-sm font-medium text-[var(--text)] capitalize">{booking.type.toLowerCase()} Class</p>
                      <p className="text-xs text-[var(--text-muted)] mt-1">Teacher: {booking.teacher.name}</p>
                    </div>
                    <div className="text-right">
                      <span className={`text-xs font-semibold px-2 py-1 rounded ${
                        booking.status === 'COMPLETED' ? 'lm-tone-success' :
                        booking.status === 'CANCELLED' ? 'lm-tone-danger' :
                        'lm-tone-info'
                      }`}>
                        {booking.status}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-6">
          {/* Admin Actions */}
          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-lg font-semibold text-[var(--text)] mb-4">Admin Actions</h2>
            <div className="mb-6 pb-6 border-b border-[var(--border-strong)]">
              <p className="text-sm text-[var(--text-muted)] mb-2">Account Status:</p>
              <span className={`text-sm font-bold px-3 py-1.5 rounded-full ${
                  student.status === 'ACTIVE' ? 'lm-tone-success border' :
                  student.status === 'SUSPENDED' ? 'lm-tone-warning border' :
                  'lm-tone-danger border'
                }`}>
                  {student.status}
              </span>
            </div>

            <div className="space-y-3">
              <form action={async () => {
                "use server";
                await updateStudentStatus(student.userId, "ACTIVE");
              }}>
                <button type="submit" disabled={student.status === 'ACTIVE'} className="lm-button-success w-full disabled:cursor-not-allowed">
                  <PlayCircle size={16} /> Reactivate Account
                </button>
              </form>
              
              <form action={async () => {
                "use server";
                await updateStudentStatus(student.userId, "SUSPENDED");
              }}>
                <button type="submit" disabled={student.status === 'SUSPENDED'} className="lm-button-warning w-full disabled:cursor-not-allowed">
                  <AlertOctagon size={16} /> Suspend Student
                </button>
              </form>
              
              <form action={async () => {
                "use server";
                await updateStudentStatus(student.userId, "BLOCKED");
              }}>
                <button type="submit" disabled={student.status === 'BLOCKED'} className="lm-button-danger w-full disabled:cursor-not-allowed">
                  <Ban size={16} /> Block Student
                </button>
              </form>
            </div>
          </div>
          
          <CoinWalletCard userId={student.userId} admin={admin} />

          {/* Payment History Preview */}
          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-md font-semibold text-[var(--text)] mb-4">Recent Payments</h2>
            {student.user.payments.length === 0 ? (
               <p className="text-sm text-[var(--text-muted)]">No payments yet.</p>
            ) : (
              <ul className="space-y-3">
                {student.user.payments.map(payment => (
                  <li key={payment.id} className="text-sm border-b border-[var(--border-strong)] pb-2 last:border-0 last:pb-0">
                    <div className="flex justify-between text-[var(--text)]">
                      <span>{formatInr(payment.amount)}</span>
                      <span className="text-[var(--text-muted)]">{payment.status}</span>
                    </div>
                    <div className="text-xs text-[var(--text-subtle)] mt-1 capitalize">{payment.type.toLowerCase().replace('_', ' ')}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
