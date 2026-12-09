import { db } from "@repo/database";
import { requirePagePermission } from "@/lib/page-guards";
import { Plus, CheckCircle, XCircle } from "lucide-react";
import { addCourse, toggleCourseStatus } from "./actions";
import { formatInr } from "@/lib/format";

export const dynamic = 'force-dynamic';

export default async function CoursesPage() {
  await requirePagePermission("courses:manage");
  
  const [courses, languages] = await Promise.all([
    db.course.findMany({
      include: { language: true },
      orderBy: { createdAt: 'desc' }
    }),
    db.language.findMany({
      where: { status: "ACTIVE" },
      orderBy: { name: 'asc' }
    }),
  ]);
  const cardStyle = {
    background: "var(--lm-surface)",
    border: "1px solid var(--border-strong)",
  };

  return (
    <div className="p-7 space-y-6 pb-10">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text)] mb-1">Course Management</h1>
          <div className="flex items-center gap-2 text-[13px]">
            <span style={{ color: "var(--text)" }} className="font-semibold">Dashboard</span>
            <span style={{ color: "var(--text-subtle)" }}>/</span>
            <span style={{ color: "var(--text-muted)" }}>Courses</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 space-y-6">
          <div style={cardStyle} className="rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr style={{ background: "var(--surface-inset)", borderBottom: "1px solid var(--border-strong)" }}>
                    <th scope="col" style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Course Name</th>
                    <th scope="col" style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Language</th>
                    <th scope="col" style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Level</th>
                    <th scope="col" style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Price</th>
                    <th scope="col" style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {courses.map((course) => (
                    <tr key={course.id} style={{ borderBottom: "1px solid var(--border)" }} className="hover:bg-[var(--surface-inset)] transition-colors">
                      <td className="py-3.5 px-5">
                        <p className="text-[13px] font-medium text-[var(--text)]">{course.name}</p>
                        <p className="text-[11px] text-[var(--text-subtle)]">{course.classCount} classes · {course.durationWeeks} weeks</p>
                      </td>
                      <td className="py-3.5 px-5 text-[13px] text-[var(--text-muted)]">{course.language.name}</td>
                      <td className="py-3.5 px-5">
                        <span style={{ background: "var(--surface-2)", border: "1px solid var(--border-strong)", color: "var(--text)" }} className="px-2 py-0.5 rounded text-[11px] font-medium uppercase">
                          {course.level}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-[13px] text-[var(--text)]">{formatInr(course.price)}</td>
                      <td className="py-3.5 px-5 text-right">
                        <form action={async () => {
                          "use server";
                          await toggleCourseStatus(course.id, course.published);
                        }}>
                          <button type="submit" className={`inline-flex items-center gap-1 px-3 py-1 rounded text-[11px] font-medium transition-colors ${
                            course.published ? 'lm-tone-success border hover:brightness-95' : 'lm-tone-warning border hover:brightness-95'
                          }`}>
                            {course.published ? <CheckCircle size={12} /> : <XCircle size={12} />}
                            {course.published ? 'Published' : 'Draft'}
                          </button>
                        </form>
                      </td>
                    </tr>
                  ))}
                  {courses.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-14 text-center text-[var(--text-subtle)] text-sm">No courses defined yet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div>
          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-lg font-semibold text-[var(--text)] mb-4">Create Course</h2>
            <form action={addCourse} className="space-y-4">
              <div>
                <label htmlFor="course-name" className="block text-xs text-[var(--text-muted)] mb-1">Course Name</label>
                <input required type="text" id="course-name" name="name" placeholder="e.g. Intensive French A1" className="lm-input w-full px-3 text-sm" />
              </div>
              <div>
                <label htmlFor="course-language" className="block text-xs text-[var(--text-muted)] mb-1">Language</label>
                <select required id="course-language" name="languageId" className="lm-input w-full px-3 text-sm">
                  <option value="">Select a language</option>
                  {languages.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="course-level" className="block text-xs text-[var(--text-muted)] mb-1">Level</label>
                  <input required type="text" id="course-level" name="level" placeholder="A1" className="lm-input w-full px-3 text-sm" />
                </div>
                <div>
                  <label htmlFor="course-price" className="block text-xs text-[var(--text-muted)] mb-1">Price (paise)</label>
                  <input required type="number" id="course-price" name="price" placeholder="150000" min="0" step="1" aria-describedby="course-price-hint" className="lm-input w-full px-3 text-sm" />
                  <p id="course-price-hint" className="mt-1 text-[11px] text-[var(--text-subtle)]">In paise: 150000 = ₹1,500.00</p>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div>
                  <label htmlFor="course-weeks" className="block text-xs text-[var(--text-muted)] mb-1">Duration (wks)</label>
                  <input required type="number" id="course-weeks" name="durationWeeks" defaultValue={4} className="lm-input w-full px-3 text-sm" />
                </div>
                <div>
                  <label htmlFor="course-classes" className="block text-xs text-[var(--text-muted)] mb-1">Classes</label>
                  <input required type="number" id="course-classes" name="classCount" defaultValue={8} className="lm-input w-full px-3 text-sm" />
                </div>
                <div>
                  <label htmlFor="course-minutes" className="block text-xs text-[var(--text-muted)] mb-1">Mins/Class</label>
                  <input required type="number" id="course-minutes" name="classDurationMin" defaultValue={60} className="lm-input w-full px-3 text-sm" />
                </div>
              </div>
              <button type="submit" className="lm-button-primary w-full mt-2">
                <Plus size={16} /> Create Course
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
