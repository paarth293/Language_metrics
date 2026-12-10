"use client";

import React, { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Users, Star, Calendar, AlertCircle, CheckCircle2, TrendingUp, ChevronDown } from "lucide-react";
import { Card, CardContent } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Avatar } from "@/components/ui/Avatar";
import { PageHeader } from "@/components/ui/PageHeader";
import { SearchField } from "@/components/ui/SearchField";
import { SelectMenu } from "@repo/ui/SelectMenu";
import { Skeleton, SkeletonCard } from "@/components/ui/Skeleton";
import { useJsonResource } from "@repo/ui/useResource";
import { useStickyState } from "@repo/ui/useStickyState";
import { StaleDataNotice } from "@repo/ui/StaleDataNotice";
import { formatCount, formatCoinRupees } from "@/lib/format";
import { MetricCard } from "@/components/dashboard/MetricCard";

type Student = {
  id: string;
  name: string;
  avatar: string | null;
  level: string;
  totalClasses: number;
  completedClasses: number;
  upcomingClasses: number;
  totalSpent: number;
  lastClassDate: string | null;
  nextClassDate: string | null;
  rating: number | null;
  reviewComment: string | null;
};

function getInitials(n: string) { return n.split(" ").filter(Boolean).map(w => w[0]).join("").slice(0,2).toUpperCase(); }

function timeAgo(dateStr: string): string {
  // Calendar days, so a class at 11 PM yesterday reads "yesterday" just after midnight.
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(new Date()) - startOfDay(new Date(dateStr))) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 30) return `${Math.floor(days / 7)} week${days < 14 ? "" : "s"} ago`;
  const months = Math.floor(days / 30);
  return `${months} month${months === 1 ? "" : "s"} ago`;
}

function formatNextClass(dateStr: string): string {
  const d = new Date(dateStr);
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `today, ${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `tomorrow, ${time}`;
  return `${d.toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short" })}, ${time}`;
}

type SortKey = "next" | "name" | "classes" | "earned";

const SORTS: Array<{ value: SortKey; label: string }> = [
  { value: "next", label: "Next class first" },
  { value: "name", label: "Name A–Z" },
  { value: "classes", label: "Most classes" },
  { value: "earned", label: "Highest earnings" },
];

export default function TeacherStudentsPage() {
  // useSearchParams needs a Suspense boundary so the page can still prerender.
  return (
    <Suspense>
      <TeacherStudents />
    </Suspense>
  );
}

function TeacherStudents() {
  // ?q= pre-fills the search (the header's quick search links here), and
  // a new ?q= while already on the page replaces it. This one stays local
  // state: it is owned by the URL, which already survives a navigation.
  const urlQuery = useSearchParams().get("q") ?? "";
  const [search, setSearch] = useState(urlQuery);
  const [appliedQuery, setAppliedQuery] = useState(urlQuery);
  if (urlQuery !== appliedQuery) {
    setAppliedQuery(urlQuery);
    setSearch(urlQuery);
  }
  // The level filter is not in the URL, so it needs the sticky store to
  // survive a trip to a student's page and back.
  const [levelFilter, setLevelFilter] = useStickyState<string>("teacher/students:level", "ALL");

  const { data, error, isLoading, isStale, updatedAt, refetch } =
    useJsonResource<{ students: Student[] }>("/api/teachers/students", { staleMs: 30_000 });
  const students = useMemo(() => data?.students ?? [], [data]);

  const [sort, setSort] = useStickyState<SortKey>("teacher/students:sort", "next");

  const filtered = useMemo(() => {
    const time = (iso: string | null, missing: number) => (iso ? Date.parse(iso) : missing);
    const compare: Record<SortKey, (a: Student, b: Student) => number> = {
      next: (a, b) => time(a.nextClassDate, Infinity) - time(b.nextClassDate, Infinity) || a.name.localeCompare(b.name),
      name: (a, b) => a.name.localeCompare(b.name),
      classes: (a, b) => b.completedClasses - a.completedClasses,
      earned: (a, b) => b.totalSpent - a.totalSpent,
    };
    return students
      .filter((s) => {
        const matchesSearch = s.name.toLowerCase().includes(search.toLowerCase());
        const matchesLevel = levelFilter === "ALL" || s.level === levelFilter;
        return matchesSearch && matchesLevel;
      })
      .sort(compare[sort]);
  }, [students, search, levelFilter, sort]);

  const levels = useMemo(() => {
    const set = new Set(students.map((s) => s.level));
    return Array.from(set).sort();
  }, [students]);

  const levelItems = [{ value: "ALL", label: "All levels" }, ...levels.map((l) => ({ value: l, label: l }))];

  return (
    <div className="flex flex-col gap-6 pb-16">
      {isStale && <StaleDataNotice onRetry={() => void refetch()} updatedAt={updatedAt} />}

      <PageHeader
        title="My Students"
        description={
          <>
            <span className="font-semibold text-text">{students.length}</span> active student{students.length !== 1 ? "s" : ""}
          </>
        }
      />

      {/* ── SUMMARY STATS ──────────────────────────── */}
      {students.length > 0 && (
        <section aria-label="Student summary" className="grid grid-cols-2 gap-3 sm:gap-5 xl:grid-cols-4">
          <MetricCard
            icon={Users}
            label="Students"
            value={formatCount(students.length)}
            accentColor="var(--color-brand)"
            accentBg="var(--color-brand-subtle)"
          />
          <MetricCard
            icon={CheckCircle2}
            label="Classes completed"
            value={formatCount(students.reduce((a, s) => a + s.completedClasses, 0))}
            accentColor="var(--color-trust)"
            accentBg="var(--color-trust-subtle)"
          />
          <MetricCard
            icon={Star}
            label="Rated 4 and above"
            value={formatCount(students.filter((s) => s.rating && s.rating >= 4).length)}
            accentColor="var(--brand-gold-strong)"
            accentBg="var(--color-action-subtle)"
          />
          <MetricCard
            icon={TrendingUp}
            label="Total earned"
            value={formatCoinRupees(students.reduce((a, s) => a + s.totalSpent, 0))}
            accentColor="var(--color-brand)"
            accentBg="var(--color-brand-subtle)"
          />
        </section>
      )}

      {/* ── SEARCH, FILTER, SORT ───────────────────── */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <SearchField label="Search students by name" placeholder="Search students by name…" value={search} onChange={setSearch} className="flex-1" />
        <div className="grid grid-cols-2 gap-3 sm:flex">
          {levels.length > 0 && <SelectMenu label="Filter by level" options={levelItems} value={levelFilter} onChange={setLevelFilter} className="sm:w-40" />}
          <SelectMenu label="Sort students" options={SORTS} value={sort} onChange={setSort} className="sm:w-48" />
        </div>
      </div>

      {/* ── STUDENTS LIST ──────────────────────────── */}
      <div>
        {isLoading ? (
          // Same footprint as the loaded page (stat row, toolbar, card grid), so nothing jumps when data lands.
          <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading students">
            <div className="grid grid-cols-2 gap-3 sm:gap-5 xl:grid-cols-4">
              {Array.from({ length: 4 }, (_, i) => (
                <SkeletonCard key={i} className="h-[112px] sm:h-[132px]" />
              ))}
            </div>
            <Skeleton className="h-11 w-full" />
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 3 }, (_, i) => (
                <SkeletonCard key={i} className="h-[170px]" />
              ))}
            </div>
          </div>
        ) : error && !data ? (
          <Card>
            <CardContent className="flex flex-col items-center py-16 text-center">
              <AlertCircle className="mb-4 h-10 w-10 text-alert" aria-hidden="true" />
              <p className="mb-1 text-[16px] font-semibold text-text">We couldn&apos;t load your students</p>
              <p className="text-[14px] text-text-muted">Check your connection and try again.</p>
              {/* Refetch rather than reload the document: a reload tore down the
                  app shell and every other cached page along with it. */}
              <Button variant="outline" className="mt-6" onClick={() => void refetch()}>Try again</Button>
            </CardContent>
          </Card>
        ) : filtered.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center py-16 text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-xl border border-border bg-surface-inset">
                <Users className="h-7 w-7 text-brand" aria-hidden="true" />
              </div>
              <h2 className="mb-2 text-[18px] font-bold text-text">
                {students.length === 0 ? "No students yet" : "No matches found"}
              </h2>
              <p className="mb-6 max-w-[300px] text-[14px] text-text-muted">
                {students.length === 0
                  ? "When students book classes with you, they will appear here."
                  : "Try adjusting your search terms or filters to see more results."}
              </p>
              {students.length > 0 && (
                <Button variant="outline" onClick={() => { setSearch(""); setLevelFilter("ALL"); }}>
                  Clear filters
                </Button>
              )}
            </CardContent>
          </Card>
        ) : (
          <ul aria-label="Students" className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
            {filtered.map((student) => {
              const initials = getInitials(student.name);

              return (
                <li key={student.id} className="min-w-0">
                  <Card className="flex h-full flex-col overflow-hidden transition-shadow hover:shadow-level-2">
                    <div className="flex items-center gap-3 p-4">
                      <Avatar src={student.avatar || undefined} alt={student.name} initials={initials} size="md" className="shrink-0" />
                      <div className="min-w-0 flex-1">
                        <h2 className="truncate text-[15px] font-bold leading-5 text-text">{student.name}</h2>
                        <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-text-muted">
                          <Calendar className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">
                            {student.nextClassDate
                              ? `Next class ${formatNextClass(student.nextClassDate)}`
                              : student.lastClassDate
                                ? `Last class ${timeAgo(student.lastClassDate)}`
                                : "No classes yet"}
                          </span>
                        </p>
                      </div>
                      <span className="lm-status shrink-0 self-start" data-tone="info">{student.level}</span>
                    </div>

                    {/* Four equal columns, so figures line up from card to card */}
                    <dl className="grid grid-cols-4 divide-x divide-border border-t border-border text-center">
                      {[
                        { label: "Completed", value: student.completedClasses },
                        { label: "Upcoming", value: student.upcomingClasses },
                        { label: "Rating", value: student.rating ? `★ ${student.rating.toFixed(1)}` : "–" },
                        { label: "Earned", value: formatCoinRupees(student.totalSpent) },
                      ].map((stat) => (
                        <div key={stat.label} className="flex min-w-0 flex-col px-1 py-3">
                          <dt className="order-2 mt-0.5 text-[11px] font-semibold text-text-muted">{stat.label}</dt>
                          <dd className="order-1 truncate text-[15px] font-bold leading-tight text-text lm-figure">{stat.value}</dd>
                        </div>
                      ))}
                    </dl>

                    {student.reviewComment && (
                      <details className="group/review mt-auto border-t border-border">
                        <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between gap-2 px-4 text-[12px] font-semibold text-text-muted transition-colors hover:text-text focus-ring [&::-webkit-details-marker]:hidden">
                          Their review
                          <ChevronDown className="h-4 w-4 transition-transform group-open/review:rotate-180" aria-hidden="true" />
                        </summary>
                        <blockquote className="bg-action-subtle px-4 py-3 text-[13px] italic leading-snug text-text-muted">
                          &ldquo;{student.reviewComment}&rdquo;
                        </blockquote>
                      </details>
                    )}
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
