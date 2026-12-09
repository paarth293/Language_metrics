import { db } from "@repo/database";
import { requirePagePermission } from "@/lib/page-guards";
import Link from "next/link";

export const dynamic = 'force-dynamic';

export default async function ClassesPage(props: {
  searchParams: Promise<{ filter?: string }>;
}) {
  await requirePagePermission("classes:manage");
  const searchParams = await props.searchParams;
  const filter = searchParams.filter || "upcoming";

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let statusFilter: any = "CONFIRMED"; // "upcoming"
  if (filter === "ongoing") statusFilter = "CONFIRMED"; // Bookings don't have ONGOING, map to CONFIRMED
  else if (filter === "completed") statusFilter = "COMPLETED";
  else if (filter === "cancelled") statusFilter = "CANCELLED";

  const bookings = await db.booking.findMany({
    where: filter === "all" ? {} : { status: statusFilter },
    include: {
      student: true,
      teacher: true,
      sessions: true
    },
    orderBy: { createdAt: 'desc' }
  });

  const cardStyle = {
    background: "var(--lm-surface)",
    border: "1px solid var(--border-strong)",
  };

  const activeTabStyle = "border-b-2 border-[var(--brand-gold)] text-[var(--brand-gold-text)] font-medium";
  const inactiveTabStyle = "text-[var(--text-muted)] hover:text-[var(--text-muted)] transition-colors";

  return (
    <div className="p-7 space-y-6 pb-10">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text)] mb-1">Class / Booking Management</h1>
          <div className="flex items-center gap-2 text-[13px]">
            <span style={{ color: "var(--text)" }} className="font-semibold">Dashboard</span>
            <span style={{ color: "var(--text-subtle)" }}>/</span>
            <span style={{ color: "var(--text-muted)" }}>Classes</span>
          </div>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b" style={{ borderColor: "var(--border-strong)" }}>
        <div className="flex gap-6 text-sm overflow-x-auto">
          <Link href="/classes?filter=all" className={`pb-3 px-1 whitespace-nowrap ${filter === 'all' ? activeTabStyle : inactiveTabStyle}`}>All Bookings</Link>
          <Link href="/classes?filter=upcoming" className={`pb-3 px-1 whitespace-nowrap ${filter === 'upcoming' ? activeTabStyle : inactiveTabStyle}`}>Upcoming</Link>
          <Link href="/classes?filter=ongoing" className={`pb-3 px-1 whitespace-nowrap ${filter === 'ongoing' ? activeTabStyle : inactiveTabStyle}`}>Ongoing</Link>
          <Link href="/classes?filter=completed" className={`pb-3 px-1 whitespace-nowrap ${filter === 'completed' ? activeTabStyle : inactiveTabStyle}`}>Completed</Link>
          <Link href="/classes?filter=cancelled" className={`pb-3 px-1 whitespace-nowrap ${filter === 'cancelled' ? activeTabStyle : inactiveTabStyle}`}>Cancelled</Link>
        </div>
      </div>

      <div style={cardStyle} className="rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr style={{ background: "var(--surface-inset)", borderBottom: "1px solid var(--border-strong)" }}>
                <th style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Booking ID</th>
                <th style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Teacher</th>
                <th style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Student</th>
                <th style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Type</th>
                <th style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Status</th>
                <th style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {bookings.map((booking) => (
                <tr key={booking.id} style={{ borderBottom: "1px solid var(--border)" }} className="hover:bg-[var(--surface-inset)] transition-colors">
                  <td className="py-3.5 px-5 text-[13px] text-[var(--text-muted)] font-mono">
                    {booking.id.split('-')[0].toUpperCase()}
                  </td>
                  <td className="py-3.5 px-5 text-[13px] text-[var(--text)]">{booking.teacher.name}</td>
                  <td className="py-3.5 px-5 text-[13px] text-[var(--text)]">{booking.student.name}</td>
                  <td className="py-3.5 px-5">
                    <span className="bg-[var(--surface-2)] text-[var(--text-muted)] border border-[var(--border-strong)] px-2 py-0.5 rounded text-[11px] uppercase font-medium">
                      {booking.type}
                    </span>
                  </td>
                  <td className="py-3.5 px-5">
                    <span className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                      booking.status === 'COMPLETED' ? 'lm-tone-success' :
                      booking.status === 'CANCELLED' ? 'lm-tone-danger' :
                      'lm-tone-info'
                    }`}>
                      {booking.status}
                    </span>
                  </td>
                  <td className="py-3.5 px-5 text-right">
                    <Link
                      href={`/classes/${booking.id}`}
                      prefetch={false}
                      style={{ border: "1px solid var(--border-strong)", color: "var(--text-muted)" }}
                      className="inline-block px-3 py-1 rounded text-[12px] font-medium hover:bg-[var(--surface-inset)] hover:text-[var(--text)] transition-colors">
                      View Details
                    </Link>
                  </td>
                </tr>
              ))}
              {bookings.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-14 text-center text-[var(--text-subtle)] text-sm">No classes found matching this filter.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
