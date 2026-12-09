import { db } from "@repo/database";
import { requirePagePermission } from "@/lib/page-guards";
import { notFound } from "next/navigation";
import { CoinWalletCard } from "@/components/coins/CoinWalletCard";
import { TeacherFinancialProfile } from "@/components/payouts/TeacherFinancialProfile";
import Link from "next/link";
import { ArrowLeft, CheckCircle, XCircle, Clock, GraduationCap, IdCard, Briefcase, ScrollText } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { updateTeacherStatus } from "./actions";
import { resolveStoredFileUrls } from "@repo/live-classes";
import { log } from "@repo/logger";

export const dynamic = 'force-dynamic';

const DOC_TYPES = new Map<string, { label: string; icon: LucideIcon }>([
  ["EDUCATION", { label: "Qualification Certificate", icon: GraduationCap }],
  ["ID_PROOF", { label: "ID Proof", icon: IdCard }],
  ["EXPERIENCE_LETTER", { label: "Experience Document", icon: Briefcase }],
  ["LANGUAGE_CERTIFICATE", { label: "Language Certificate", icon: ScrollText }],
]);

function DocLabel({ type }: { type: string }) {
  const meta = DOC_TYPES.get(type);
  if (!meta) return <>{type}</>;
  return (
    <span className="inline-flex items-center gap-2">
      <meta.icon className="h-4 w-4 text-[var(--text-muted)]" aria-hidden />
      {meta.label}
    </span>
  );
}

export default async function TeacherProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requirePagePermission("teachers:view");
  const { id } = await params;

  const teacher = await db.teacherProfile.findUnique({
    where: { userId: id },
    include: {
      user: true,
      documents: true,
    },
  });

  if (!teacher) {
    return notFound();
  }

  // Verification documents may live in private storage: each view gets
  // short-lived signed links, never the stored reference.
  const documents = await resolveStoredFileUrls(teacher.documents, "url", (error) =>
    log.error("admin: teacher document URL could not be signed", { teacherId: id, error })
  );

  const cardStyle = {
    background: "var(--lm-surface)",
    border: "1px solid var(--border-strong)",
  };

  return (
    <div className="p-7 space-y-6 pb-10">
      <div className="flex items-center gap-4">
        <Link href="/teachers" aria-label="Back to teachers" className="p-2 hover:bg-[var(--surface-inset)] rounded transition-colors text-[var(--text-muted)] hover:text-[var(--text)]">
          <ArrowLeft size={18} />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-[var(--text)] mb-1">{teacher.name}&apos;s Profile</h1>
          <div className="flex items-center gap-2 text-[13px]">
            <span style={{ color: "var(--text-muted)" }}>Teacher Management</span>
            <span style={{ color: "var(--text-subtle)" }}>/</span>
            <span style={{ color: "var(--text-muted)" }}>{teacher.name}</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-2 space-y-6">
          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-lg font-semibold text-[var(--text)] mb-4">Basic Information</h2>
            <div className="grid grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-[var(--text-subtle)] mb-1">Email</p>
                <p className="text-[var(--text)]">{teacher.user.email}</p>
              </div>
              <div>
                <p className="text-[var(--text-subtle)] mb-1">Gender</p>
                <p className="text-[var(--text)]">{teacher.gender || "Not specified"}</p>
              </div>
              <div>
                <p className="text-[var(--text-subtle)] mb-1">Experience Level</p>
                <p className="text-[var(--text)] capitalize">{teacher.experienceLevel.toLowerCase()}</p>
              </div>
              <div>
                <p className="text-[var(--text-subtle)] mb-1">Primary Language</p>
                <p className="text-[var(--text)] capitalize">{teacher.language?.replace(/_/g, " ") || "Not specified"}</p>
              </div>
            </div>
            {(teacher.languages && teacher.languages.length > 0) && (
              <div className="mt-3">
                <p className="text-[var(--text-subtle)] mb-1 text-sm">All Languages</p>
                <div className="flex flex-wrap gap-1.5">
                  {teacher.languages.map((lang: string) => (
                    <span key={lang} className="px-2 py-0.5 rounded-full text-xs font-medium lm-tone-info border">
                      {lang.replace(/_/g, " ")}
                    </span>
                  ))}
                </div>
              </div>
            )}
            
            <div className="mt-3">
              <p className="text-[var(--text-subtle)] mb-1 text-sm">Bio</p>
              <p className="text-[var(--text)] text-sm bg-[var(--surface-2)] p-3 rounded">{teacher.bio || "No bio provided."}</p>
            </div>
          </div>

          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-lg font-semibold text-[var(--text)] mb-4">Verification Documents</h2>
            {documents.length === 0 ? (
              <p className="text-sm text-[var(--text-muted)]">No documents uploaded.</p>
            ) : (
              <ul className="space-y-3">
                {documents.map((doc) => (
                  <li key={doc.id} className="flex items-center justify-between p-3 bg-[var(--surface-2)] rounded border border-[var(--border-strong)]">
                    <div>
                      <p className="text-sm font-medium text-[var(--text)]">
                        <DocLabel type={doc.type} />
                      </p>
                      {doc.url ? (
                        <a
                          href={doc.url.startsWith('http') ? doc.url : `${process.env.NEXT_PUBLIC_APP_URL || ''}${doc.url}`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-[var(--brand-gold-text)] hover:underline"
                        >
                          View Document
                        </a>
                      ) : (
                        <span className="text-xs lm-tone-danger">Link unavailable. Reload to try again.</span>
                      )}
                    </div>
                    <div>
                      <span className={`text-xs font-semibold px-2 py-1 rounded ${
                        doc.status === 'APPROVED' ? 'lm-tone-success' :
                        doc.status === 'REJECTED' ? 'lm-tone-danger' :
                        'lm-tone-warning'
                      }`}>
                        {doc.status}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="space-y-6">
          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-lg font-semibold text-[var(--text)] mb-4">Admin Actions</h2>
            <div className="mb-6 pb-6 border-b border-[var(--border-strong)]">
              <p className="text-sm text-[var(--text-muted)] mb-2">Current Status:</p>
              <span className={`text-sm font-bold px-3 py-1.5 rounded-full ${
                  teacher.status === 'APPROVED' ? 'lm-tone-success border' :
                  teacher.status === 'REJECTED' ? 'lm-tone-danger border' :
                  'lm-tone-warning border'
                }`}>
                  {teacher.status}
              </span>
            </div>

            <div className="space-y-3">
              <form action={async () => {
                "use server";
                await updateTeacherStatus(teacher.userId, "APPROVED");
              }}>
                <button type="submit" disabled={teacher.status === 'APPROVED'} className="lm-button-success w-full disabled:cursor-not-allowed">
                  <CheckCircle size={16} /> Approve Teacher
                </button>
              </form>
              
              <form action={async () => {
                "use server";
                await updateTeacherStatus(teacher.userId, "REJECTED");
              }}>
                <button type="submit" disabled={teacher.status === 'REJECTED'} className="lm-button-danger w-full disabled:cursor-not-allowed">
                  <XCircle size={16} /> Reject / Suspend
                </button>
              </form>
              
              <form action={async () => {
                "use server";
                await updateTeacherStatus(teacher.userId, "INTERVIEW_SCHEDULED");
              }}>
                <button type="submit" disabled={teacher.status === 'INTERVIEW_SCHEDULED'} className="lm-button-primary w-full disabled:cursor-not-allowed">
                  <Clock size={16} /> Schedule Interview
                </button>
              </form>
            </div>
          </div>

          <CoinWalletCard userId={teacher.userId} admin={admin} />
        </div>
      </div>

      {/* Masked bank/UPI details, per-class earnings and payout history are finance data:
          a teachers:view-only admin (e.g. Teacher Admin) must not receive them in the
          server-rendered payload. Same rule as the money columns on the teachers list. */}
      {admin.isSuperAdmin || admin.permissions.includes("payments:view") || admin.permissions.includes("payouts:manage") ? (
        <TeacherFinancialProfile teacherId={teacher.userId} canManage={admin.isSuperAdmin || admin.permissions.includes("payouts:manage")} />
      ) : null}
    </div>
  );
}
