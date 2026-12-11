"use client";

import React from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Star, Globe, Award, Calendar, BookOpen } from "lucide-react";
import { formatMoney } from "@repo/currency";
import { useJsonResource } from "@repo/ui/useResource";
import { StaleDataNotice } from "@repo/ui/StaleDataNotice";
import { CurrencySelect, Price, RatesNote, WeeklyHours } from "@repo/ui/locale";
import { zoneTitle } from "@repo/localization";
import { Panel } from "@repo/student-portal";
import { Button } from "@/components/ui/Button";

interface TeacherData {
  id: string;
  name: string;
  avatarUrl: string | null;
  bio: string | null;
  experienceLevel: string;
  language: string | null;
  languages: string[];
  demoVideoUrl: string | null;
  timeZone?: string;
}

interface Rate {
  id: string;
  type: string;
  amount: number;
  currency: string;
  displayAmount: number;
  displayCurrency: string;
  /** The price in INR paise: what booking charges. Null if it cannot be converted right now. */
  inrPaise?: number | null;
}

interface Review {
  id: string;
  rating: number;
  comment: string | null;
  studentName: string;
  createdAt: string;
}

interface Availability {
  id: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}

interface TeacherProfile {
  teacher: TeacherData;
  rates: Rate[];
  reviews: Review[];
  availability: Availability[];
  stats: { totalReviews: number; averageRating: number };
}

/** INR with the viewer's estimate; the teacher's own price if INR is unknown. */
function RatePrice({ rate, stacked }: { rate: Rate; stacked?: boolean }) {
  if (typeof rate.inrPaise === "number") return <Price inrPaise={rate.inrPaise} stacked={stacked} />;
  return <>{formatMoney(rate.amount, rate.currency)}</>;
}

export default function TeacherProfilePage() {
  const params = useParams();
  const id = params.id as string;
  // A teacher's public profile barely changes, so it is cached for two
  // minutes: bouncing between discovery and a profile is free, and the
  // booking page next door reads the same key.
  const { data, error, isLoading, isStale, updatedAt, refetch } =
    useJsonResource<TeacherProfile>(`/api/students/teacher/${id}`, { staleMs: 120_000 });

  // A spinner only when this teacher has never been loaded.
  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]" role="status" aria-label="Loading">
        <div className="w-12 h-12 rounded-full border-[3px] border-brand/20 border-t-brand animate-spin" />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="text-center">
          <h1 className="mb-1 text-[17px] font-bold text-text">
            {error ? "Couldn’t load this teacher" : "Teacher not found"}
          </h1>
          <p className="mb-4 text-[13px] text-text-muted">Go back to the list and pick another teacher.</p>
          <Button asChild variant="outline">
            <Link href="/discover">Back to Discover</Link>
          </Button>
        </div>
      </div>
    );
  }

  const { teacher, rates, reviews, availability, stats } = data;

  return (
    <div className="space-y-5">
      {isStale && <StaleDataNotice onRetry={() => void refetch()} updatedAt={updatedAt} />}

      {/* Back */}
      <Link
        href="/discover"
        className="inline-flex min-h-8 items-center gap-2 rounded-md text-[13px] font-medium text-text-muted transition-colors hover:text-text focus-ring"
      >
        <ArrowLeft className="h-4 w-4" /> Back to Discover
      </Link>

      {/* Profile header — same navy surface as the dashboard hero */}
      <section className="rounded-xl bg-navy p-6 text-cream shadow-level-2 md:p-8 dark:border dark:border-gold/15">
        <div className="flex flex-col items-start gap-5 md:flex-row md:gap-6">
          <div
            className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-cream/12 text-3xl font-bold text-gold-soft"
            aria-hidden
          >
            {teacher.name[0]}
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="mb-1.5 text-[26px] font-bold leading-tight tracking-[-0.02em]">{teacher.name}</h1>
            <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-cream/80">
              <span className="flex items-center gap-1.5">
                <Star className="h-4 w-4 fill-gold text-gold" aria-hidden /> {stats.averageRating || "No"} rating
                {stats.totalReviews > 0 && ` (${stats.totalReviews} reviews)`}
              </span>
              <span className="flex items-center gap-1.5">
                <Globe className="h-4 w-4" aria-hidden /> {teacher.languages.join(", ") || teacher.language || "Multiple"}
              </span>
              <span className="flex items-center gap-1.5">
                <Award className="h-4 w-4" aria-hidden /> {teacher.experienceLevel}
              </span>
              {teacher.timeZone && <span>Teacher&apos;s time zone: {zoneTitle(teacher.timeZone)}</span>}
            </div>
            {teacher.bio && <p className="max-w-2xl text-[14px] leading-relaxed text-cream/85">{teacher.bio}</p>}
          </div>
          {rates.length > 0 && (
            <div className="md:text-right">
              <div className="text-[26px] font-bold leading-tight text-gold-soft">
                <RatePrice rate={rates[0]!} stacked />
              </div>
              <div className="text-[12px] text-cream/75">per {rates[0].type.toLowerCase()} class</div>
            </div>
          )}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Left Column — Rates & Availability */}
        <div className="space-y-5">
          {/* Rates */}
          {rates.length > 0 && (
            <Panel className="p-5">
              <h2 className="mb-4 flex items-center gap-2 text-[14px] font-bold tracking-[-0.01em] text-text">
                <BookOpen className="h-4 w-4 text-brand" aria-hidden /> Class rates
              </h2>
              <div className="space-y-2.5">
                {rates.map((rate) => (
                  <div
                    key={rate.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface-inset p-3"
                  >
                    <span className="text-[13px] capitalize text-text">{rate.type.toLowerCase()} rate</span>
                    <span className="text-[14px] font-bold tabular-nums text-brand">
                      <RatePrice rate={rate} />
                    </span>
                  </div>
                ))}
              </div>
              <CurrencySelect className="mt-3" />
              <RatesNote className="mt-2" settles="Classes are paid for in coins (1 coin = ₹1)." />
            </Panel>
          )}

          {/* Availability */}
          <Panel className="p-5">
            <h2 className="mb-4 flex items-center gap-2 text-[14px] font-bold tracking-[-0.01em] text-text">
              <Calendar className="h-4 w-4 text-brand" aria-hidden /> Availability
            </h2>
            <WeeklyHours windows={availability} teacherTimeZone={teacher.timeZone} />
          </Panel>

          {/* Book Button */}
          <Button asChild variant="gold" size="lg" className="w-full">
            <Link href={`/teacher/${id}/book`}>Book a class</Link>
          </Button>
        </div>

        {/* Right Column — Reviews */}
        <div className="lg:col-span-2">
          <Panel className="p-5">
            <h2 className="mb-4 flex items-center gap-2 text-[14px] font-bold tracking-[-0.01em] text-text">
              <Star className="h-4 w-4 text-gold-strong" aria-hidden /> Reviews ({stats.totalReviews})
            </h2>
            {reviews.length > 0 ? (
              <div className="space-y-3">
                {reviews.map((review) => (
                  <div key={review.id} className="rounded-lg border border-border bg-surface-inset p-4">
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand/12 text-[12px] font-bold text-brand">
                          {review.studentName[0]}
                        </div>
                        <span className="truncate text-[13px] font-semibold text-text">{review.studentName}</span>
                      </div>
                      <div className="flex items-center gap-0.5" role="img" aria-label={`Rated ${review.rating} out of 5`}>
                        {[1, 2, 3, 4, 5].map((s) => (
                          <Star
                            key={s}
                            aria-hidden
                            className={`h-3.5 w-3.5 ${
                              s <= review.rating ? "fill-gold-strong text-gold-strong" : "text-text-subtle"
                            }`}
                          />
                        ))}
                      </div>
                    </div>
                    {review.comment && <p className="text-[13px] leading-relaxed text-text-muted">{review.comment}</p>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-text-muted">No reviews yet</p>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
