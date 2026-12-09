import { db } from "@repo/database";
import { requirePagePermission } from "@/lib/page-guards";
import { Plus, Power, PowerOff } from "lucide-react";
import { addLanguage, toggleLanguageStatus } from "./actions";

export const dynamic = 'force-dynamic';

export default async function LanguagesPage() {
  await requirePagePermission("languages:manage");
  const languages = await db.language.findMany({
    include: { _count: { select: { courses: true } } },
    orderBy: { createdAt: 'desc' }
  });

  const cardStyle = {
    background: "var(--lm-surface)",
    border: "1px solid var(--border-strong)",
  };

  return (
    <div className="p-7 space-y-6 pb-10">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text)] mb-1">Language Management</h1>
          <div className="flex items-center gap-2 text-[13px]">
            <span style={{ color: "var(--text)" }} className="font-semibold">Dashboard</span>
            <span style={{ color: "var(--text-subtle)" }}>/</span>
            <span style={{ color: "var(--text-muted)" }}>Languages</span>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <div style={cardStyle} className="rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr style={{ background: "var(--surface-inset)", borderBottom: "1px solid var(--border-strong)" }}>
                    <th scope="col" style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase">Language</th>
                    <th scope="col" style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase text-center">Levels</th>
                    <th scope="col" style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase text-center">Courses</th>
                    <th scope="col" style={{ color: "var(--text-subtle)" }} className="py-3 px-5 text-[11px] font-semibold uppercase text-right">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {languages.map((lang) => (
                    <tr key={lang.id} style={{ borderBottom: "1px solid var(--border)" }} className="hover:bg-[var(--surface-inset)] transition-colors">
                      <td className="py-3.5 px-5">
                        <div className="flex items-center gap-2">
                          <span className="text-xl">{lang.flagEmoji}</span>
                          <div>
                            <p className="text-[13px] font-medium text-[var(--text)]">{lang.name}</p>
                            <p className="text-[11px] text-[var(--text-subtle)] uppercase">{lang.code}</p>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-5 text-center text-[var(--text-muted)] text-sm">{lang.levels}</td>
                      <td className="py-3.5 px-5 text-center text-[var(--text-muted)] text-sm">{lang._count.courses}</td>
                      <td className="py-3.5 px-5 text-right">
                        <form action={async () => {
                          "use server";
                          await toggleLanguageStatus(lang.id, lang.status);
                        }}>
                          <button type="submit" className={`inline-flex items-center gap-1 px-3 py-1 rounded text-[11px] font-medium transition-colors ${
                            lang.status === 'ACTIVE' ? 'lm-tone-success border hover:brightness-95' : 'lm-tone-danger border hover:brightness-95'
                          }`}>
                            {lang.status === 'ACTIVE' ? <Power size={12} /> : <PowerOff size={12} />}
                            {lang.status === 'ACTIVE' ? 'Active' : 'Disabled'}
                          </button>
                        </form>
                      </td>
                    </tr>
                  ))}
                  {languages.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-14 text-center text-[var(--text-subtle)] text-sm">No languages defined yet.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div>
          <div style={cardStyle} className="rounded-lg p-6">
            <h2 className="text-lg font-semibold text-[var(--text)] mb-4">Add New Language</h2>
            <form action={addLanguage} className="space-y-4">
              <div>
                <label htmlFor="language-name" className="block text-xs text-[var(--text-muted)] mb-1">Language Name</label>
                <input required type="text" id="language-name" name="name" placeholder="e.g. French" className="lm-input w-full px-3 text-sm" />
              </div>
              <div>
                <label htmlFor="language-code" className="block text-xs text-[var(--text-muted)] mb-1">Language Code</label>
                <input required type="text" id="language-code" name="code" placeholder="e.g. fr" className="lm-input w-full px-3 text-sm" />
              </div>
              <div>
                <label htmlFor="language-levels" className="block text-xs text-[var(--text-muted)] mb-1">Number of Levels</label>
                <input required type="number" id="language-levels" name="levels" defaultValue={6} className="lm-input w-full px-3 text-sm" />
              </div>
              <button type="submit" className="lm-button-primary w-full mt-1">
                <Plus size={16} /> Add Language
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
