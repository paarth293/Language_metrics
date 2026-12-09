import { Star } from "lucide-react";
import { db } from "@repo/database";
import { requireAdmin } from "@/lib/guards";
import { hasPermission } from "@/lib/rbac";
import { removeReviewAction } from "./actions";

export const dynamic = 'force-dynamic';

export default async function ReviewsPage() {
  const admin = await requireAdmin();
  const canModerate = hasPermission(admin, "reviews:manage");
  const reviews = await db.review.findMany({
    include: { teacher: true, student: true },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  const cardStyle = { background: "var(--lm-surface)", border: "1px solid var(--lm-border2)" };

  return (
    <div className="p-7 space-y-6 pb-10">
      <div className="flex justify-between items-center">
        <div>
          <h1 style={{ color: "var(--lm-text)" }} className="text-2xl font-bold tracking-tight">Reviews & Ratings</h1>
          <p style={{ color: "var(--lm-text-muted)" }} className="text-[13px] mt-1">Remove abusive or off-topic reviews. Ratings are never edited, and every removal is audit-logged with its reason.</p>
        </div>
      </div>

      <div style={cardStyle} className="rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr style={{ background: "var(--lm-bg)", borderBottom: "1px solid var(--lm-border2)" }}>
                {["Teacher", "Student", "Rating", "Comment", "Action"].map((h) => (
                  <th key={h} style={{ color: "var(--lm-text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {reviews.map((r) => (
                <tr key={r.id} style={{ borderBottom: "1px solid var(--lm-border)" }} className="hover:bg-gray-800/40 transition-colors">
                  <td style={{ color: "var(--lm-text)" }} className="py-3.5 px-5 text-[13px] font-medium">{r.teacher.name}</td>
                  <td style={{ color: "var(--lm-text-muted)" }} className="py-3.5 px-5 text-[13px]">{r.student.name}</td>
                  <td className="py-3.5 px-5">
                    <span className="inline-flex gap-0.5" aria-label={`${r.rating} out of 5`}>
                      {Array.from({ length: 5 }, (_, i) => (
                        <Star
                          key={i}
                          className="h-3.5 w-3.5"
                          style={i < r.rating ? { color: "var(--warning)", fill: "var(--warning)" } : { color: "var(--lm-text-subtle)" }}
                        />
                      ))}
                    </span>
                  </td>
                  <td style={{ color: "var(--lm-text-muted)" }} className="py-3.5 px-5 text-[13px] max-w-[300px] truncate">{r.comment ?? "—"}</td>
                  <td className="py-3.5 px-5">
                    {canModerate ? (
                      <form action={removeReviewAction} className="flex items-center gap-2">
                        <input type="hidden" name="reviewId" value={r.id} />
                        <input
                          name="reason"
                          required
                          minLength={5}
                          maxLength={500}
                          placeholder="Reason for removal"
                          aria-label={`Reason for removing the review of ${r.teacher.name}`}
                          className="lm-input w-44 px-2 text-[12px]"
                        />
                        <button type="submit" style={{ border: "1px solid var(--lm-border2)", color: "var(--lm-text-muted)" }} className="px-3 py-1 rounded text-[12px] font-medium hover:bg-gray-700 hover:text-white transition-colors">Remove</button>
                      </form>
                    ) : (
                      <span className="text-[12px]" style={{ color: "var(--lm-text-subtle)" }}>View only</span>
                    )}
                  </td>
                </tr>
              ))}
              {reviews.length === 0 && (
                <tr><td colSpan={5} className="py-14 text-center"><p style={{ color: "var(--lm-text-muted)" }} className="text-[13px]">No reviews yet.</p></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
